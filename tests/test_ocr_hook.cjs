// Hook state/request tests with mocked HTTP; no browser, OCR engine, or database.
// Run with: node --test tests/test_ocr_hook.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');
const axios = frontendRequire('axios');

function load(relativePath, mocks = {}, globals = {}) {
    const filename = path.join(frontend, 'src', relativePath);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    const module = { exports: {} };
    vm.runInNewContext(outputText, {
        module, exports: module.exports, process, console,
        AbortController, AbortSignal, DOMException, FormData, Blob, URL, setTimeout, clearTimeout, ...globals,
        require: name => Object.hasOwn(mocks, name) ? mocks[name] :
            name.startsWith('@/types/') ? load(name.slice(2) + '.ts', mocks) : frontendRequire(name),
    }, { filename });
    return module.exports;
}

const { getApiConnectionMessage } = load('lib/apiClient.ts');

function hook(post, { deferFunctionalUpdates = false, get, pollImmediately = false } = {}) {
    const slots = [];
    const stateUpdates = [];
    let cursor = 0;
    let pendingEffects = [];
    const changed = (previous, deps) => !previous || !deps ||
        deps.length !== previous.deps?.length || deps.some((value, i) => !Object.is(value, previous.deps[i]));
    const react = {
        useState(initial) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
            return [slots[i].value, next => {
                if (deferFunctionalUpdates && typeof next === 'function') {
                    stateUpdates.push(() => { slots[i].value = next(slots[i].value); });
                    return;
                }
                slots[i].value = typeof next === 'function' ? next(slots[i].value) : next;
            }];
        },
        useRef(initial) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = { current: initial };
            return slots[i];
        },
        useCallback(callback, deps) {
            const i = cursor++;
            if (changed(slots[i], deps)) slots[i] = { value: callback, deps };
            return slots[i].value;
        },
        useEffect(effect, deps) {
            const i = cursor++;
            if (changed(slots[i], deps)) pendingEffects.push(() => {
                slots[i]?.cleanup?.();
                slots[i] = { deps, cleanup: effect() };
            });
        },
    };
    const { useDetection } = load('hooks/useDetection.ts', {
        react, '@/lib/apiClient': { apiClient: { post, get }, getApiConnectionMessage },
    }, pollImmediately ? { setTimeout: callback => setTimeout(callback, 0) } : {});
    return {
        render(ownerId) {
            stateUpdates.splice(0).forEach(update => update());
            cursor = 0;
            pendingEffects = [];
            const state = useDetection(ownerId);
            pendingEffects.forEach(effect => effect());
            return state;
        },
        unmount() { slots.forEach(slot => slot?.cleanup?.()); },
    };
}

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

function file() {
    return Object.assign(new Blob(['synthetic image bytes'], { type: 'image/png' }), { name: 'berita.png' });
}

function ocr(text = 'KPU mengumumkan jadwal pemilu kepada seluruh warga Indonesia melalui pengumuman resmi.') {
    return { status: 'success', message: 'Teks berhasil diekstrak.', data: {
        extracted_text: text, dapat_dinilai: true, confidence: 0.97, character_count: text.length,
        image_url: 'https://images.example.test/berita.png', reason: null,
    } };
}

function verdict() {
    return { status: 'success', data: {
        id: 'existing-verdict', input_text: 'Naskah yang telah dianalisis.',
        process_status: 'dinilai', pattern_label: 'TIDAK BERPOLA HOAKS', is_political: true,
    } };
}

test('invalid claim responses leave the verdict empty and never enable LIME', async () => {
    for (const breakResponse of [
        response => { response.data = []; },
        response => { response.status = 'unknown'; },
        response => { response.data.process_status = 9; },
        response => { response.data.id = 9; },
        response => { response.data.pattern_label = 9; },
    ]) {
        const response = verdict();
        breakResponse(response);
        const requests = [];
        const runtime = hook(async url => { requests.push(url); return { data: response }; });
        assert.equal(await runtime.render().detectText('Naskah politik untuk uji kontrak deteksi.'), null);
        assert.equal(runtime.render().result, null);
        assert.match(runtime.render().error, /respons deteksi tidak valid/);
        await runtime.render().requestExplanation();
        assert.deepEqual(requests, ['/api/v1/detect/text']);
    }
});

test('out-of-domain claim responses keep their status without enabling LIME', async () => {
    const response = verdict();
    response.status = 'rejected';
    response.data.process_status = 'di_luar_domain';
    response.data.pattern_label = null;
    const requests = [];
    const runtime = hook(async url => { requests.push(url); return { data: response }; });
    assert.equal(await runtime.render().detectText('Naskah non-politik untuk uji kontrak deteksi.'), response);
    assert.equal(runtime.render().result.data.process_status, 'di_luar_domain');
    await runtime.render().requestExplanation();
    assert.deepEqual(requests, ['/api/v1/detect/text']);
});

test('OCR uses one multipart request with a cancel signal and keeps verdict/LIME state separate', async () => {
    const requests = [];
    const pending = deferred();
    const result = verdict();
    const runtime = hook(async (url, body, config) => {
        requests.push({ url, body, config });
        if (url === '/api/v1/detect/text') return { data: result };
        return pending.promise;
    });
    await runtime.render().detectText('Naskah analisis sebelumnya yang cukup panjang.');
    const submitted = runtime.render().extractTextFromImage(file());
    let state = runtime.render();
    assert.equal(state.ocrLoading, true);
    assert.equal(state.loading, false);
    assert.equal(state.limeLoading, false);
    assert.equal(state.result, result);
    assert.equal(state.error, null);
    assert.equal(requests.length, 2);
    const request = requests[1];
    assert.equal(request.url, '/api/v1/detect/image');
    assert.ok(request.body instanceof FormData);
    assert.ok(request.body.get('file'));
    assert.ok(request.config.signal instanceof AbortSignal);
    const headers = request.config.headers;
    const contentType = headers?.get?.('Content-Type') ?? headers?.['Content-Type'] ?? headers?.['content-type'];
    assert.notEqual(contentType, 'multipart/form-data', 'Browser must set the multipart boundary');
    assert.equal(request.config.timeout, 180000, 'OCR timeout must be separate from the global timeout');
    const extracted = ocr();
    pending.resolve({ data: extracted });
    assert.equal(await submitted, extracted);
    state = runtime.render();
    assert.equal(state.ocrLoading, false);
    assert.equal(state.ocrError, null);
    assert.equal(state.result, result);
});

test('detectText preserves edited image text/source/server URL and defaults ordinary text to TEXT', async () => {
    const requests = [];
    const runtime = hook(async (url, body) => {
        requests.push({ url, body });
        return { data: verdict() };
    });
    const edited = 'KPU mengoreksi jadwal pemilu dan meminta seluruh warga membaca pengumuman resmi terbaru.';
    const imageUrl = 'https://images.example.test/saved-image.png';
    await runtime.render().detectText(edited, 'IMAGE', imageUrl);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[0].body)), {
        text: edited, input_type: 'IMAGE', image_url: imageUrl,
    });
    await runtime.render().detectText('Naskah teks langsung yang dimasukkan oleh pengguna.');
    assert.equal(requests[1].body.input_type, 'TEXT');
    assert.ok(requests[1].body.image_url == null);
});

const documentText = 'Pemilu 🗳️ dimulai serentak.';
const documentSecondPage = ' KPU mengabarkan hasil. ';

function documentResult() {
    return {
        status: 'parsial', total_words: 7, analyzed_words: 7, missing_pages: [2], reason: 'Halaman belum dikonfirmasi.',
        segments: [
            { start_char: 0, end_char: Array.from(documentText).length, start_word: 1, end_word: 4,
                text: documentText, token_count: 13, status: 'dinilai', label: 'TIDAK BERPOLA HOAKS',
                votes_hoax: '0/3', reason: null, page_numbers: [1] },
            { start_char: Array.from(documentText).length + 3,
                end_char: Array.from(documentText + '\n\n' + documentSecondPage).length - 1,
                start_word: 5, end_word: 7, text: documentSecondPage.trim(), token_count: 8,
                status: 'ambigu', label: 'PERLU VERIFIKASI (SEED TIDAK SEPAKAT)', votes_hoax: '2/3',
                reason: null, page_numbers: [3] },
        ],
    };
}

function documentPayload() {
    return { pages: [{ page_number: 1, text: documentText }, { page_number: 2, text: null },
        { page_number: 3, text: documentSecondPage }] };
}

test('document mode preserves exact Unicode and page ranges with full supplied words but a missing page', async () => {
    const result = documentResult();
    const requests = [];
    const runtime = hook(async (...args) => { requests.push(args); return { data: result }; });
    const payload = documentPayload();
    assert.equal(await runtime.render('first-account').detectDocument(payload), result);
    const state = runtime.render('first-account');
    assert.equal(state.result, null);
    assert.equal(state.documentResult, result);
    assert.equal(state.analysisMode, 'document');
    await state.requestExplanation();
    assert.equal(requests.length, 1);
    const [[url, sent, config]] = requests;
    assert.equal(url, '/api/v1/detect/document');
    assert.equal(sent, payload);
    assert.equal(config.timeout, 15000);
    assert.equal(config.params.background, true);
    assert.equal(runtime.render('different-account').documentResult, null);
});

test('document response coverage must match the submitted page text and model limits', async () => {
    for (const change of [
        result => { result.status = 'lengkap'; result.reason = null; },
        result => { result.missing_pages = []; },
        result => { result.segments.pop(); },
        result => { result.segments[0].text = 'Pemilu pengganti.'; },
        result => { result.segments[0].token_count = 129; },
        result => { result.segments[1].end_char = result.segments[0].end_char; },
        result => { result.analyzed_words = 6; },
    ]) {
        const result = documentResult();
        change(result);
        const runtime = hook(async () => ({ data: result }));
        assert.equal(await runtime.render().detectDocument(documentPayload()), null);
        const state = runtime.render();
        assert.equal(state.documentResult, null);
        assert.match(state.error, /cakupan analisis tidak dapat dikonfirmasi/i);
    }
});

test('a newer short detection supersedes a document request even if its response arrives late', async () => {
    const old = deferred();
    const next = deferred();
    let documentSignal;
    const runtime = hook((url, _payload, config) => {
        if (url.endsWith('/document')) {
            documentSignal = config.signal;
            return old.promise;
        }
        return next.promise;
    });
    const started = runtime.render().detectDocument(documentPayload());
    const replacement = runtime.render().detectText('KPU menyiapkan kegiatan pemilu nasional.');
    assert.equal(documentSignal.aborted, true);
    old.resolve({ data: documentResult() });
    assert.equal(await started, null);
    assert.equal(runtime.render().loading, true);
    assert.equal(runtime.render().documentResult, null);
    const actual = verdict();
    next.resolve({ data: actual });
    assert.equal(await replacement, actual);
    assert.equal(runtime.render().result, actual);
    assert.equal(runtime.render().analysisMode, 'claim');
});

test('a document reset discards a late response and leaves no result or loading state', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((_url, _payload, config) => { signal = config.signal; return pending.promise; });
    const started = runtime.render('old').detectDocument(documentPayload());
    const switched = runtime.render('new');
    assert.equal(switched.loading, false);
    switched.reset();
    assert.equal(signal.aborted, true);
    pending.resolve({ data: documentResult() });
    assert.equal(await started, null);
    const current = runtime.render('new');
    assert.equal(current.documentResult, null);
    assert.equal(current.loading, false);
    assert.equal(current.error, null);
});

test('a page OCR failure reports to the matching page without changing the single image error', async () => {
    let detail = 'Gambar tunggal tidak terbaca.';
    const runtime = hook(async () => { throw { response: { status: 422, data: { detail } } }; });
    assert.equal(await runtime.render().extractTextFromImage(file()), null);
    assert.equal(runtime.render().ocrError, detail);
    detail = 'Foto halaman tidak terbaca.';
    const pageErrors = [];
    assert.equal(await runtime.render().extractTextFromImage(file(), undefined, message => pageErrors.push(message)), null);
    assert.deepEqual(pageErrors, [detail]);
    assert.equal(runtime.render().ocrError, 'Gambar tunggal tidak terbaca.');
});

test('OCR FormData survives the actual Axios JSON defaults without serializing image bytes as JSON', async () => {
    const { apiClient } = load('lib/apiClient.ts');
    const requests = [];
    apiClient.defaults.adapter = async config => {
        requests.push(config);
        return { status: 200, statusText: 'OK', headers: {}, config, data: ocr() };
    };
    const runtime = hook((...args) => apiClient.post(...args));
    assert.ok(await runtime.render().extractTextFromImage(file()));
    assert.equal(requests.length, 1);
    assert.ok(requests[0].data instanceof FormData, 'Axios transform must preserve the multipart body');
    assert.ok(requests[0].data.get('file'));
    assert.notEqual(requests[0].headers.get('Content-Type'), 'application/json');
    assert.notEqual(requests[0].headers.get('Content-Type'), 'multipart/form-data');
    assert.equal(requests[0].timeout, 180000);
    assert.equal(apiClient.defaults.timeout, 30000);
});

test('claim analysis uses its own Axios timeout and reports expiry without retrying', async () => {
    const { apiClient } = load('lib/apiClient.ts');
    const requests = [];
    apiClient.defaults.adapter = async config => {
        requests.push(config);
        throw new axios.AxiosError('timeout', 'ECONNABORTED', config, {});
    };

    const runtime = hook((...args) => apiClient.post(...args));
    const result = await runtime.render().detectText('KPU menyampaikan tahapan pemilu kepada masyarakat.');

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/v1/detect/text');
    assert.equal(requests[0].timeout, 180000);
    assert.equal(apiClient.defaults.timeout, 30000);
    assert.equal(result, null);
    assert.equal(runtime.render().result, null);
    assert.equal(runtime.render().loading, false);
    assert.equal(runtime.render().error, 'Waktu tunggu server habis. Silakan coba lagi.');
});

test('transient previews cannot become saved image URLs and TEXT input drops a previous image URL', async () => {
    const bodies = [];
    const runtime = hook(async (_url, body) => { bodies.push(body); return { data: verdict() }; });
    await runtime.render().detectText('Naskah berita yang diperiksa melalui gambar.', 'IMAGE', 'blob:temporary-preview');
    await runtime.render().detectText('Naskah berita yang diperiksa melalui gambar.', 'IMAGE', 'data:image/png;base64,test');
    await runtime.render().detectText('Naskah berita langsung yang diperiksa.', 'TEXT', 'https://images.example.test/old.png');
    assert.ok(bodies.every(body => body.image_url == null));
});

test('OCR accepts nullable confidence and counts Unicode code points consistently with the backend', async () => {
    const text = 'KPU menyampaikan pengumuman pemilu kepada seluruh warga Indonesia melalui kanal resmi. 😀';
    const response = ocr(text);
    response.data.confidence = null;
    response.data.character_count = Array.from(text).length;
    const runtime = hook(async () => ({ data: response }));
    assert.equal(await runtime.render().extractTextFromImage(file()), response);
    assert.equal(runtime.render().ocrError, null);
});

test('replacing an OCR request aborts the old upload and ignores its late success and finalizer', async () => {
    const first = deferred();
    const second = deferred();
    const requests = [];
    const runtime = hook((url, body, config) => {
        requests.push({ url, body, config });
        return requests.length === 1 ? first.promise : second.promise;
    });
    const old = runtime.render().extractTextFromImage(file());
    const current = runtime.render().extractTextFromImage(file());
    assert.equal(requests[0].config.signal.aborted, true);
    assert.equal(requests[1].config.signal.aborted, false);
    first.resolve({ data: ocr('Teks lama yang harus diabaikan oleh antarmuka.') });
    assert.equal(await old, null);
    assert.equal(runtime.render().ocrLoading, true, 'Old completion must not clear the replacement loading state');
    assert.equal(runtime.render().ocrError, null);
    const latest = ocr();
    second.resolve({ data: latest });
    assert.equal(await current, latest);
    assert.equal(runtime.render().ocrLoading, false);
});

test('a late failure from a replaced OCR request cannot overwrite the current error state', async () => {
    const first = deferred();
    const second = deferred();
    let count = 0;
    const runtime = hook(() => (++count === 1 ? first.promise : second.promise));
    const old = runtime.render().extractTextFromImage(file());
    const current = runtime.render().extractTextFromImage(file());
    first.reject({ response: { status: 503, data: { detail: 'Galat dari unggahan lama.' } } });
    assert.equal(await old, null);
    assert.equal(runtime.render().ocrError, null);
    assert.equal(runtime.render().ocrLoading, true);
    second.resolve({ data: ocr() });
    assert.ok(await current);
    assert.equal(runtime.render().ocrError, null);
});

test('reset cancels OCR and prevents a late success from crossing the account/session boundary', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((_url, _body, config) => { signal = config.signal; return pending.promise; });
    const submitted = runtime.render().extractTextFromImage(file());
    runtime.render().reset();
    assert.equal(signal.aborted, true);
    assert.equal(runtime.render().ocrLoading, false);
    assert.equal(runtime.render().ocrError, null);
    pending.resolve({ data: ocr() });
    assert.equal(await submitted, null);
    assert.equal(runtime.render().result, null);
    assert.equal(runtime.render().ocrError, null);
});

test('cancelImageExtraction aborts immediately and ignores a late transport error', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((_url, _body, config) => { signal = config.signal; return pending.promise; });
    const submitted = runtime.render().extractTextFromImage(file());
    runtime.render().cancelImageExtraction();
    assert.equal(signal.aborted, true);
    assert.equal(runtime.render().ocrLoading, false);
    pending.reject(new axios.AxiosError('Network Error', 'ERR_NETWORK', {}, {}));
    assert.equal(await submitted, null);
    assert.equal(runtime.render().ocrError, null);
});

test('external cancellation invalidates OCR even when the transport resolves successfully afterward', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((_url, _body, config) => { signal = config.signal; return pending.promise; });
    const caller = new AbortController();
    const submitted = runtime.render().extractTextFromImage(file(), caller.signal);
    caller.abort();
    assert.equal(signal.aborted, true);
    assert.equal(runtime.render().ocrLoading, false);
    pending.resolve({ data: ocr() });
    assert.equal(await submitted, null);
    assert.equal(runtime.render().ocrError, null);
});

test('an already cancelled external signal never starts an OCR request', async () => {
    let count = 0;
    const runtime = hook(async () => { count++; return { data: ocr() }; });
    const caller = new AbortController();
    caller.abort();
    assert.equal(await runtime.render().extractTextFromImage(file(), caller.signal), null);
    assert.equal(count, 0);
    assert.equal(runtime.render().ocrLoading, false);
    assert.equal(runtime.render().ocrError, null);
});

test('unmount aborts an active OCR upload', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((_url, _body, config) => { signal = config.signal; return pending.promise; });
    const submitted = runtime.render().extractTextFromImage(file());
    runtime.unmount();
    assert.equal(signal.aborted, true);
    pending.resolve({ data: ocr() });
    assert.equal(await submitted, null);
});

const invalidResponses = [
    ['missing response', null],
    ['error envelope', { ...ocr(), status: 'error', message: 'Pembacaan belum berhasil.' }],
    ['missing data', { status: 'success', message: 'OK' }],
    ['missing eligibility', { ...ocr(), data: { ...ocr().data, dapat_dinilai: undefined } }],
    ['quality rejection', { ...ocr(), data: { ...ocr().data, dapat_dinilai: false, reason: 'Kepercayaan OCR rendah.' } }],
    ['missing text', { ...ocr(), data: { ...ocr().data, extracted_text: undefined } }],
    ['empty text', { ...ocr(), data: { ...ocr().data, extracted_text: '   ' } }],
    ['nonfinite confidence', { ...ocr(), data: { ...ocr().data, confidence: NaN } }],
    ['confidence outside bounds', { ...ocr(), data: { ...ocr().data, confidence: 2 } }],
    ['invalid character count', { ...ocr(), data: { ...ocr().data, character_count: 'not-a-number' } }],
    ['mismatching character count', { ...ocr(), data: { ...ocr().data, character_count: 1 } }],
];
for (const [name, invalid] of invalidResponses) {
    test('OCR rejects invalid runtime success contracts: ' + name, async () => {
        const runtime = hook(async () => ({ data: invalid }));
        const result = await runtime.render().extractTextFromImage(file());
        assert.equal(result, null);
        assert.equal(runtime.render().ocrLoading, false);
        assert.equal(typeof runtime.render().ocrError, 'string');
        assert.ok(runtime.render().ocrError.length > 0);
        assert.equal(runtime.render().result, null);
        assert.equal(runtime.render().error, null, 'OCR failure must not become a model error');
    });
}

const httpErrors = [
    [400, 'Format gambar tidak didukung.'],
    [413, 'Ukuran berkas melebihi 10 MB.'],
    [422, 'Teks yang terbaca terlalu pendek untuk diverifikasi.'],
    [503, 'Mesin OCR mengalami kegagalan. Coba lagi nanti.'],
    [401, 'Sesi login kedaluwarsa atau tidak valid. Silakan login kembali.',
        'Sesi login berakhir. Silakan masuk kembali sebelum mengunggah gambar.'],
];
for (const [status, detail, expected = detail] of httpErrors) {
    test('OCR presents backend HTTP ' + status + ' rejection as its own readable error', async () => {
        const runtime = hook(async () => { throw { response: { status, data: { detail } } }; });
        assert.equal(await runtime.render().extractTextFromImage(file()), null);
        assert.equal(runtime.render().ocrError, expected);
        assert.equal(runtime.render().ocrLoading, false);
        assert.equal(runtime.render().error, null);
    });
}

test('OCR array validation details render as a readable message rather than an object', async () => {
    const runtime = hook(async () => { throw { response: { status: 422, data: {
        detail: [{ msg: 'Berkas harus berupa gambar.' }, { msg: 'Ukuran berkas tidak valid.' }],
    } } }; });
    assert.equal(await runtime.render().extractTextFromImage(file()), null);
    const message = runtime.render().ocrError;
    assert.equal(typeof message, 'string');
    assert.ok(message.includes('Berkas harus berupa gambar.'));
    assert.ok(message.includes('Ukuran berkas tidak valid.'));
    assert.equal(message.includes('[object Object]'), false);
});

for (const [code, expected] of [
    ['ERR_NETWORK', 'Tidak dapat terhubung ke server. Periksa koneksi dan pastikan backend aktif.'],
    ['ECONNABORTED', 'Waktu tunggu server habis. Silakan coba lagi.'],
    ['ETIMEDOUT', 'Waktu tunggu server habis. Silakan coba lagi.'],
]) {
    test('OCR identifies connection/timeout failure: ' + code, async () => {
        const runtime = hook(async () => { throw new axios.AxiosError('private diagnostic', code, {}, {}); });
        assert.equal(await runtime.render().extractTextFromImage(file()), null);
        assert.equal(runtime.render().ocrError, expected);
        assert.equal(runtime.render().ocrLoading, false);
        assert.equal(runtime.render().error, null);
    });
}

test('a new OCR request clears an earlier OCR error without resetting the model verdict', async () => {
    let attempts = 0;
    const second = deferred();
    const runtime = hook((url) => {
        if (url === '/api/v1/detect/text') return Promise.resolve({ data: verdict() });
        if (++attempts === 1) return Promise.reject({ response: { status: 422, data: { detail: 'Gambar pertama buram.' } } });
        return second.promise;
    });
    await runtime.render().detectText('Naskah yang sebelumnya sudah dianalisis.');
    const saved = runtime.render().result;
    await runtime.render().extractTextFromImage(file());
    assert.equal(runtime.render().ocrError, 'Gambar pertama buram.');
    const next = runtime.render().extractTextFromImage(file());
    assert.equal(runtime.render().ocrError, null);
    assert.equal(runtime.render().result, saved);
    second.resolve({ data: ocr() });
    assert.ok(await next);
    assert.equal(runtime.render().ocrError, null);
});

function limeResponse(word = 'klaim') {
    return { status: 'success', message: 'Penjelasan tersedia.', explanation: {
        explanation_available: true,
        tokens: [{ word, weight: 0.2, influence: 'KE_HOAKS' }],
        teks_dijelaskan: 'Naskah yang telah dianalisis.',
    } };
}

test('document analysis polls through a gateway interruption without starting another job', async () => {
    const jobId = '9fa6e920-53e3-45b8-b869-acf7baa518bb';
    const result = documentResult();
    const posts = [];
    const states = ['queued', 'gateway-timeout', 'processing', 'completed'];
    const gets = [];
    const runtime = hook(async (url, body, config) => {
        posts.push({ url, body, config });
        return { status: 202, data: { job_id: jobId } };
    }, {
        pollImmediately: true,
        get: async (url, config) => {
            gets.push({ url, config });
            const status = states.shift();
            if (status === 'gateway-timeout') throw { response: { status: 504 } };
            return { data: { job_id: jobId, status, result: status === 'completed' ? result : null } };
        },
    });
    assert.equal(await runtime.render('owner').detectDocument(documentPayload()), result);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].config.params.background, true);
    assert.equal(gets.length, 4);
    assert.ok(gets.every(({ url, config }) => url === `/api/v1/detect/jobs/${jobId}` &&
        config.timeout === 15000 && config.signal === posts[0].config.signal));
    assert.equal(runtime.render('owner').loading, false);
});

test('terminal LIME job failure keeps the classification available for retry', async () => {
    const jobId = '9fa6e920-53e3-45b8-b869-acf7baa518bb';
    const result = verdict();
    let polls = 0;
    const runtime = hook(async url => url.endsWith('/text') ? { data: result }
        : { status: 202, data: { job_id: jobId } }, {
        pollImmediately: true,
        get: async () => {
            polls++;
            return { data: { job_id: jobId, status: 'failed', error_status: 502, message: 'Penjelasan segmen gagal dibuat.' } };
        },
    });
    await runtime.render().detectText('Klaim politik yang sudah dinilai.');
    await runtime.render().requestExplanation();
    assert.equal(polls, 1);
    assert.equal(runtime.render().result, result);
    assert.equal(runtime.render().limeLoading, false);
    assert.equal(runtime.render().limeError, 'Penjelasan segmen gagal dibuat.');
});

test('a reset cancels polling and ignores a job result that arrives later', async () => {
    const jobId = '9fa6e920-53e3-45b8-b869-acf7baa518bb';
    const getStarted = deferred();
    const pending = deferred();
    const runtime = hook(async url => url.endsWith('/text') ? { data: verdict() }
        : { status: 202, data: { job_id: jobId } }, {
        pollImmediately: true,
        get: async (_url, config) => {
            getStarted.resolve(config.signal);
            return pending.promise;
        },
    });
    await runtime.render('owner').detectText('Klaim politik yang akan diberi penjelasan.');
    const request = runtime.render('owner').requestExplanation();
    const signal = await getStarted.promise;
    runtime.render('owner').reset();
    assert.equal(signal.aborted, true);
    pending.resolve({ data: { job_id: jobId, status: 'completed', result: limeResponse() } });
    await request;
    assert.equal(runtime.render('owner').result, null);
    assert.equal(runtime.render('owner').limeLoading, false);
    assert.equal(runtime.render('owner').limeError, null);
});

test('document LIME uses the selected segment and retains measured weights per segment', async () => {
    const requests = [];
    const pending = deferred();
    const result = documentResult();
    const segment = result.segments[1];
    segment.explanation_token = 'signed-for-second-segment';
    const explained = limeResponse('hasil');
    explained.explanation.teks_dijelaskan = segment.text;
    explained.explanation.tokens[0].weight = -0.019;
    const runtime = hook(async (url, body, config) => {
        requests.push({ url, body, config });
        return url.endsWith('/document') ? { data: result } : pending.promise;
    }, { deferFunctionalUpdates: true });
    await runtime.render('owner').detectDocument(documentPayload());
    const start = runtime.render('owner').requestDocumentExplanation;
    await start({ ...segment });
    await start(result.segments[0]);
    const request = start(segment);
    assert.equal(runtime.render('owner').documentExplanationLoadingFor, segment.start_char);
    await start(segment);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, '/api/v1/detect/document/explain');
    assert.equal(requests[1].config.timeout, 15000);
    assert.equal(requests[1].config.params.background, true);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[1].body)), {
        text: segment.text, explanation_token: 'signed-for-second-segment',
    });
    pending.resolve({ data: explained });
    await request;
    const finished = runtime.render('owner');
    assert.equal(finished.documentResult, result);
    assert.equal(finished.documentExplanationLoadingFor, null);
    assert.equal(finished.documentExplanations[segment.start_char], explained.explanation);
    assert.equal(finished.documentExplanations[0], undefined);
    assert.equal(runtime.render('different-owner').documentExplanations[segment.start_char], undefined);
});

test('document LIME rejects wrong text and invalid weights while keeping the verdict for retry', async () => {
    const result = documentResult();
    const segment = result.segments[0];
    segment.explanation_token = 'signed-for-first-segment';
    const explanation = limeResponse('pemilu');
    const runtime = hook(async (url) => ({ data: url.endsWith('/document') ? result : explanation }));
    await runtime.render().detectDocument(documentPayload());

    await runtime.render().requestDocumentExplanation(segment);
    assert.equal(runtime.render().documentExplanations[0], undefined);
    assert.match(runtime.render().documentExplanationError.message, /tidak sesuai/);

    explanation.explanation.teks_dijelaskan = segment.text;
    explanation.explanation.tokens[0].weight = NaN;
    await runtime.render().requestDocumentExplanation(segment);
    assert.equal(runtime.render().documentExplanations[0], undefined);
    assert.equal(runtime.render().documentResult, result);

    explanation.explanation.tokens[0].weight = 0;
    await runtime.render().requestDocumentExplanation(segment);
    assert.equal(runtime.render().documentExplanations[0].tokens[0].weight, 0);
    assert.equal(runtime.render().documentExplanationError, null);
});

test('a new analysis cancels document LIME and ignores its late reply and retained handler', async () => {
    const result = documentResult();
    const segment = result.segments[0];
    segment.explanation_token = 'signed-for-first-segment';
    const pending = deferred();
    const explained = limeResponse('pemilu');
    explained.explanation.teks_dijelaskan = segment.text;
    let signal;
    let limeCalls = 0;
    const runtime = hook(async (url, _payload, config) => {
        if (url.endsWith('/document')) return { data: result };
        if (url.endsWith('/text')) return { data: verdict() };
        signal = config.signal;
        limeCalls++;
        return pending.promise;
    });
    await runtime.render().detectDocument(documentPayload());
    const start = runtime.render().requestDocumentExplanation;
    const first = start(segment);
    await runtime.render().detectText('KPU membahas jadwal untuk pemilu yang akan datang.');
    assert.equal(signal.aborted, true);
    pending.resolve({ data: explained });
    await first;
    await start(segment);
    assert.equal(limeCalls, 1);
    const state = runtime.render();
    assert.equal(state.analysisMode, 'claim');
    assert.equal(state.documentExplanations[0], undefined);
    assert.equal(state.documentExplanationLoadingFor, null);
    assert.equal(state.result.data.explanation, undefined);
});

test('LIME attaches a confirmed explanation to its result without changing the classification', async () => {
    const requests = [];
    const classified = verdict();
    const explained = limeResponse();
    const runtime = hook(async (url, body, config) => {
        requests.push({ url, body, config });
        return { data: url === '/api/v1/detect/text' ? classified : explained };
    });
    await runtime.render().detectText(classified.data.input_text);
    await runtime.render().requestExplanation();
    const state = runtime.render();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, '/api/v1/detect/existing-verdict/explain');
    assert.equal(requests[1].body, null);
    assert.equal(requests[1].config.timeout, 15000);
    assert.equal(requests[1].config.params.background, true);
    assert.ok(requests[1].config.signal instanceof AbortSignal);
    assert.equal(state.result.data.explanation, explained.explanation);
    assert.equal(state.result.data.input_text, classified.data.input_text);
    assert.equal(state.result.data.pattern_label, classified.data.pattern_label);
    assert.equal(state.limeLoading, false);
    assert.equal(state.limeError, null);
    assert.equal(classified.data.explanation, undefined, 'The previous result object must not be mutated');
});

test('LIME applies a queued React result update after request cleanup without losing the explanation', async () => {
    const explained = limeResponse();
    const runtime = hook(async (url) => ({
        data: url === '/api/v1/detect/text' ? verdict() : explained,
    }), { deferFunctionalUpdates: true });
    await runtime.render().detectText('Naskah yang sudah dianalisis oleh model.');
    await runtime.render().requestExplanation();
    const state = runtime.render();
    assert.equal(state.result.data.explanation, explained.explanation);
    assert.equal(state.limeLoading, false);
    assert.equal(state.limeError, null);
});

test('a retained result callback cannot revive its explanation request after reset', async () => {
    const requests = [];
    const runtime = hook(async (url) => {
        requests.push(url);
        return { data: verdict() };
    });
    await runtime.render().detectText('Naskah yang sebelumnya sudah dinilai oleh model.');
    const oldRequest = runtime.render().requestExplanation;
    runtime.render().reset();
    await oldRequest();
    assert.deepEqual(requests, ['/api/v1/detect/text']);
    assert.equal(runtime.render().result, null);
    assert.equal(runtime.render().limeLoading, false);
    assert.equal(runtime.render().limeError, null);
});

test('LIME prevents duplicate requests while the current explanation is pending', async () => {
    const pending = deferred();
    let count = 0;
    const runtime = hook((url) => {
        if (url === '/api/v1/detect/text') return Promise.resolve({ data: verdict() });
        count++;
        return pending.promise;
    });
    await runtime.render().detectText('Naskah yang sudah dinilai oleh model.');
    const first = runtime.render().requestExplanation();
    await runtime.render().requestExplanation();
    assert.equal(count, 1);
    assert.equal(runtime.render().limeLoading, true);
    pending.resolve({ data: limeResponse() });
    await first;
    assert.equal(runtime.render().limeLoading, false);
});

for (const outcome of ['success', 'failure']) {
    test('LIME ignores an old ' + outcome + ' and finalizer after reset even when the record ID repeats', async () => {
        const old = deferred(), current = deferred();
        const signals = [];
        const runtime = hook((url, _body, config) => {
            if (url === '/api/v1/detect/text') return Promise.resolve({ data: verdict() });
            signals.push(config.signal);
            return signals.length === 1 ? old.promise : current.promise;
        });
        await runtime.render().detectText('Naskah akun pertama yang sebelumnya dinilai.');
        const first = runtime.render().requestExplanation();
        runtime.render().reset();
        assert.equal(signals[0].aborted, true);
        await runtime.render().detectText('Naskah konteks baru yang akan dinilai.');
        const second = runtime.render().requestExplanation();
        if (outcome === 'success') old.resolve({ data: limeResponse('lama') });
        else old.reject({ response: { status: 503, data: { detail: 'Galat penjelasan lama.' } } });
        await first;
        assert.equal(runtime.render().limeLoading, true);
        assert.equal(runtime.render().limeError, null);
        assert.equal(runtime.render().result.data.explanation, undefined);
        assert.equal(signals[1].aborted, false);
        await runtime.render().requestExplanation();
        assert.equal(signals.length, 2, 'The old finalizer must not release the new request guard');
        const latest = limeResponse('terbaru');
        current.resolve({ data: latest });
        await second;
        assert.equal(runtime.render().result.data.explanation, latest.explanation);
        assert.equal(runtime.render().limeLoading, false);
    });
}

test('starting a new classification aborts LIME and ignores its late response', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((url, _body, config) => {
        if (url === '/api/v1/detect/text') return Promise.resolve({ data: verdict() });
        signal = config.signal;
        return pending.promise;
    });
    await runtime.render().detectText('Naskah pertama yang sudah dianalisis.');
    const first = runtime.render().requestExplanation();
    await runtime.render().detectText('Naskah kedua yang baru dianalisis.');
    assert.equal(signal.aborted, true);
    pending.resolve({ data: limeResponse('lama') });
    await first;
    assert.equal(runtime.render().result.data.explanation, undefined);
    assert.equal(runtime.render().limeLoading, false);
    assert.equal(runtime.render().limeError, null);
});

test('unmount aborts LIME and ignores a late response', async () => {
    const pending = deferred();
    let signal;
    const runtime = hook((url, _body, config) => {
        if (url === '/api/v1/detect/text') return Promise.resolve({ data: verdict() });
        signal = config.signal;
        return pending.promise;
    });
    await runtime.render().detectText('Naskah yang sudah dianalisis oleh model.');
    const submitted = runtime.render().requestExplanation();
    const saved = runtime.render().result;
    runtime.unmount();
    assert.equal(signal.aborted, true);
    pending.resolve({ data: limeResponse() });
    await submitted;
    assert.equal(runtime.render().result, saved);
    assert.equal(runtime.render().limeError, null);
});

const invalidExplanations = [
    ['missing body', null],
    ['error envelope', { ...limeResponse(), status: 'error' }],
    ['missing acknowledgement', { explanation: limeResponse().explanation }],
    ['unavailable explanation', { ...limeResponse(), explanation: { explanation_available: false, tokens: [] } }],
    ['missing token array', { ...limeResponse(), explanation: { explanation_available: true } }],
    ['empty token array', { ...limeResponse(), explanation: { explanation_available: true, tokens: [] } }],
    ['no named tokens', { ...limeResponse(), explanation: { explanation_available: true, tokens: [null, {}, { word: ' ' }] } }],
    ['invalid explained text', { ...limeResponse(), explanation: { ...limeResponse().explanation, teks_dijelaskan: null } }],
];
for (const [name, invalid] of invalidExplanations) {
    test('LIME preserves the classification and reports an invalid response: ' + name, async () => {
        const classified = verdict();
        const runtime = hook(async (url) => ({ data: url === '/api/v1/detect/text' ? classified : invalid }));
        await runtime.render().detectText('Naskah yang sudah dianalisis oleh model.');
        await runtime.render().requestExplanation();
        assert.equal(runtime.render().result, classified);
        assert.equal(runtime.render().limeLoading, false);
        assert.equal(typeof runtime.render().limeError, 'string');
        assert.equal(runtime.render().error, null);
    });
}

test('a failed LIME request exposes its reason while preserving the model verdict', async () => {
    const classified = verdict();
    const runtime = hook(async (url) => {
        if (url === '/api/v1/detect/text') return { data: classified };
        throw { response: { status: 503, data: { detail: 'Penjelasan lain sedang diproses.' } } };
    });
    await runtime.render().detectText('Naskah yang sudah dianalisis oleh model.');
    await runtime.render().requestExplanation();
    assert.equal(runtime.render().result, classified);
    assert.equal(runtime.render().limeError, 'Penjelasan lain sedang diproses.');
    assert.equal(runtime.render().limeLoading, false);
});

test('LIME retains a named token with unavailable weight for explicit rendering of partial data', async () => {
    const explained = limeResponse();
    explained.explanation.tokens = [null, { word: 'tersedia', weight: null, influence: 'KE_HOAKS' }];
    const runtime = hook(async (url) => ({ data: url === '/api/v1/detect/text' ? verdict() : explained }));
    await runtime.render().detectText('Naskah yang sudah dianalisis oleh model.');
    await runtime.render().requestExplanation();
    assert.equal(runtime.render().result.data.explanation, explained.explanation);
    assert.equal(runtime.render().result.data.explanation.tokens[1].weight, null);
    assert.equal(runtime.render().limeError, null);
});
