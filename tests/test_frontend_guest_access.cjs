// Run with: node --test tests/test_frontend_guest_access.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');

function load(relativePath, mocks = {}, globals = {}) {
    const filename = path.join(frontend, 'src', relativePath);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    const module = { exports: {} };
    vm.runInNewContext(outputText, {
        module, exports: module.exports, process, console, AbortController, AbortSignal,
        Event, FormData, URL, Blob, DOMException,
        require: name => Object.hasOwn(mocks, name) ? mocks[name] :
            name.startsWith('@/types/') ? load(name.slice(2) + '.ts', mocks, globals) :
            name.startsWith('@/') && fs.existsSync(path.join(frontend, 'src', name.slice(2) + '.tsx')) ? load(name.slice(2) + '.tsx', mocks, globals) :
            name.startsWith('@/') && fs.existsSync(path.join(frontend, 'src', name.slice(2) + '.ts')) ? load(name.slice(2) + '.ts', mocks, globals) :
            frontendRequire(name),
        ...globals,
    }, { filename });
    return module.exports;
}

function reactHooks(initialValues = []) {
    let index = 0;
    const effects = [];
    const updates = [];
    return {
        effects, updates,
        useState: initial => {
            const slot = index++;
            return [slot in initialValues ? initialValues[slot] : initial,
                value => updates.push({ slot, value })];
        },
        useRef: current => ({ current }),
        useCallback: callback => callback,
        useEffect: callback => effects.push(callback),
    };
}

function authSession(client = {}, { token: initialToken = null, pathname = '/settings' } = {}) {
    const slots = [];
    const browser = new EventTarget();
    browser.location = { href: pathname };
    const document = { cookie: '' };
    let context;
    let cursor;
    let effects;
    let token = initialToken;
    const requests = [];
    const storage = {
        getItem: () => token,
        setItem: (_key, value) => { token = value; },
        removeItem: () => { token = null; },
    };
    const changed = (previous, deps) => !previous || deps.some((dep, index) => !Object.is(dep, previous.deps[index]));
    const react = {
        ...frontendRequire('react'),
        useContext: () => context,
        useState(initial) {
            const slot = cursor++;
            slots[slot] ??= { state: initial };
            return [slots[slot].state, next => {
                slots[slot].state = typeof next === 'function' ? next(slots[slot].state) : next;
            }];
        },
        useRef(initial) {
            return slots[cursor++] ??= { current: initial };
        },
        useCallback(callback, deps) {
            const slot = cursor++;
            if (changed(slots[slot], deps)) slots[slot] = { callback, deps };
            return slots[slot].callback;
        },
        useEffect(effect, deps) {
            const slot = cursor++;
            const previous = slots[slot];
            if (changed(previous, deps)) {
                effects.push(() => {
                    previous?.cleanup?.();
                    slots[slot] = { cleanup: effect(), deps };
                });
            }
        },
    };
    const { getApiConnectionMessage } = load('lib/apiClient.ts');
    const { AuthProvider, useAuth } = load('hooks/useAuth.ts', {
        react,
        'next/navigation': { usePathname: () => pathname },
        '@/lib/apiClient': {
            getApiConnectionMessage,
            apiClient: {
                ...client,
                get(url, options) {
                    requests.push({ url, options });
                    return client.get ? client.get(url, options) : Promise.resolve({ data: account('a') });
                },
            },
        },
    }, { window: browser, document, localStorage: storage });
    return {
        browser, document, requests,
        get token() { return token; },
        setExternalToken(value) {
            token = value;
            browser.dispatchEvent(Object.assign(new Event('storage'), { key: 'token', storageArea: storage }));
        },
        render(path = pathname) {
            pathname = path;
            cursor = 0;
            effects = [];
            const provider = AuthProvider({ children: 'page' });
            context = provider.props.value;
            const view = { ...useAuth(), revision: provider.props.children.key };
            for (const effect of effects) effect();
            return view;
        },
    };
}

const account = id => ({ id, email: `${id}@example.test`, name: `Akun ${id}`, role: 'USER', is_active: true });

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
}

function detectionHook(post) {
    const slots = [];
    let index = 0;
    const hooks = {
        useState: initial => {
            const slot = index++;
            if (!(slot in slots)) slots[slot] = { value: initial };
            return [slots[slot].value, next => {
                slots[slot].value = typeof next === 'function' ? next(slots[slot].value) : next;
            }];
        },
        useRef: initial => {
            const slot = index++;
            if (!(slot in slots)) slots[slot] = { current: initial };
            return slots[slot];
        },
        useCallback: callback => callback,
        useEffect: () => {},
    };
    const { getApiConnectionMessage } = load('lib/apiClient.ts');
    const { useDetection } = load('hooks/useDetection.ts', {
        react: hooks,
        '@/lib/apiClient': { apiClient: { post }, getApiConnectionMessage },
    });
    return () => { index = 0; return useDetection(); };
}

function* elements(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const child of node) yield* elements(child);
    } else if (node.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

function home(auth, detectionState = {}) {
    const hooks = reactHooks();
    const calls = { routes: [], history: [], detections: 0, detectionPayloads: [], extractions: [],
        documents: [], reloads: 0, explanations: 0, resets: 0, profileRefreshes: 0 };
    const extractImage = async (...args) => {
        calls.extractions.push(args);
        const extracted = 'KPU mengumumkan jadwal pemilu kepada seluruh warga Indonesia melalui pengumuman resmi.';
        return { status: 'success', message: 'Teks tersedia.', data: {
            extracted_text: extracted,
            dapat_dinilai: true, confidence: 0.98, character_count: extracted.length,
        } };
    };
    const mocks = {
        react: hooks,
        'next/navigation': { useRouter: () => ({ push: route => calls.routes.push(route) }) },
        '@/hooks/useAuth': { useAuth: () => ({
            ...auth,
            isGuest: auth.ready && !auth.user && !auth.sessionError,
            refreshUser: async () => { calls.profileRefreshes++; },
        }) },
        '@/hooks/useDetection': { useDetection: () => ({
            loading: false, result: null, error: null,
            ocrLoading: false, ocrError: null,
            detectText: async (...args) => {
                calls.detections++;
                calls.detectionPayloads.push(args);
                return { status: 'success' };
            },
            detectDocument: async payload => { calls.documents.push(payload); },
            extractTextFromImage: extractImage,
            cancelImageExtraction: () => {},
            requestExplanation: async () => { calls.explanations++; },
            limeLoading: false, limeError: null,
            reset: () => { calls.resets++; },
            ...detectionState,
        }) },
        '@/hooks/useHistory': { useHistory: enabled => {
            calls.history.push(enabled);
            return { reload: async () => { calls.reloads++; } };
        } },
    };
    for (const name of ['layout/UserShell', 'layout/HeaderStats', 'shared/GuestBanner',
        'detector/NewsInputForm', 'detector/VerdictCard', 'detector/DocumentResultCard']) {
        mocks['@/components/' + name] = { default: name };
    }
    const tree = load('app/page.tsx', mocks).default();
    const form = [...elements(tree)].find(node => node.type === 'detector/NewsInputForm');
    const card = [...elements(tree)].find(node => node.type === 'detector/VerdictCard');
    const documentCard = [...elements(tree)].find(node => node.type === 'detector/DocumentResultCard');
    for (const effect of hooks.effects) effect();
    return { tree, formElement: form, form: form.props, card: card?.props, documentCard: documentCard?.props, calls, extractImage };
}

test('public homepage stays visible and never enables history before verified login', async () => {
    for (const ready of [false, true]) {
        const { tree, form, card, calls } = home({ user: null, ready });
        assert.equal([...elements(tree)].some(node => node.type === 'shared/GuestBanner'), ready);
        assert.equal(form.blocked, !ready);
        assert.deepEqual(calls.history, [false]);
        assert.deepEqual(calls.routes, []);
        assert.equal(card.canAct, false);
        assert.equal(calls.resets, 1);
        await form.onAnalyze('Presiden memimpin rapat pemerintah tentang kebijakan publik.');
        assert.equal(calls.detections, 0);
        assert.deepEqual(calls.routes, ready ? ['/auth/login'] : []);
    }
});

test('a fresh visit resolves to guest and keeps that state when navigating without a token', () => {
    const fixture = authSession();
    const initial = fixture.render('/settings');
    assert.equal(initial.ready, false);
    assert.equal(initial.isGuest, false);
    const guest = fixture.render();
    assert.equal(guest.isGuest, true);
    assert.equal(guest.user, null);
    assert.equal(fixture.render('/history').isGuest, true);
    assert.equal(fixture.render('/help').revision, guest.revision);
    assert.equal(fixture.requests.length, 0);
});

test('navigation keeps the verified account visible while refreshing its profile', async () => {
    const profile = deferred();
    const fixture = authSession({ get: () => profile.promise }, { token: 'token-a' });
    assert.equal(fixture.render().isGuest, false);
    assert.equal(fixture.render().user, null);
    profile.resolve({ data: account('a') });
    await new Promise(setImmediate);
    const active = fixture.render();
    assert.equal(active.user.id, 'a');
    const nextPage = fixture.render('/profile');
    assert.equal(nextPage.user.id, 'a');
    assert.equal(nextPage.revision, active.revision);
    assert.deepEqual(fixture.requests.map(request => request.url), ['/api/v1/auth/me', '/api/v1/auth/me']);
});

test('switching accounts aborts the old verification and clears the old page scope', async () => {
    const oldRequest = deferred();
    const newRequest = deferred();
    const first = deferred();
    const pending = [first, oldRequest, newRequest];
    const fixture = authSession({ get: () => pending.shift().promise }, { token: 'token-a' });
    fixture.render();
    first.resolve({ data: account('a') });
    await new Promise(setImmediate);
    const active = fixture.render('/profile');
    fixture.setExternalToken('token-b');
    const checking = fixture.render();
    assert.equal(checking.user, null);
    assert.equal(checking.isGuest, false);
    assert.notEqual(checking.revision, active.revision);
    assert.equal(fixture.requests[1].options.signal.aborted, true);
    assert.equal(fixture.requests[2].options.headers.Authorization, 'Bearer token-b');
    newRequest.resolve({ data: account('b') });
    await new Promise(setImmediate);
    assert.equal(fixture.render().user.id, 'b');
    oldRequest.resolve({ data: account('a') });
    await new Promise(setImmediate);
    assert.equal(fixture.render().user.id, 'b');
    fixture.setExternalToken(null);
    assert.equal(fixture.render().isGuest, true);
});

test('a verification failure keeps the token and distinguishes retry from guest mode', async () => {
    const failed = deferred();
    const responses = [failed.promise, Promise.resolve({ data: { role: 'USER' } }), Promise.resolve({ data: account('a') })];
    const fixture = authSession({ get: () => responses.shift() }, { token: 'token-a' });
    fixture.render();
    failed.reject(new Error('Network failure'));
    await assert.rejects(failed.promise);
    const unavailable = fixture.render();
    assert.equal(unavailable.isGuest, false);
    assert.equal(unavailable.user, null);
    assert.match(unavailable.sessionError, /memverifikasi sesi/);
    assert.equal(fixture.token, 'token-a');
    await unavailable.retrySession();
    assert.match(fixture.render().sessionError, /profil sesi tidak valid/);
    await fixture.render().retrySession();
    assert.equal(fixture.render().user.id, 'a');
    assert.equal(fixture.render().sessionError, null);
});

test('a login completing after a newer account login does not overwrite the session', async () => {
    const first = deferred();
    const second = deferred();
    const fixture = authSession({ post: (_url, body) => (body.email.startsWith('a@') ? first : second).promise });
    const oldLogin = fixture.render().login('a@example.test', 'isolated-password');
    const newLogin = fixture.render().login('b@example.test', 'isolated-password');
    second.resolve({ data: { access_token: 'token-b', user: account('b') } });
    assert.equal((await newLogin).success, true);
    first.resolve({ data: { access_token: 'token-a', user: account('a') } });
    assert.equal((await oldLogin).success, false);
    assert.equal(fixture.render().user.id, 'b');
    assert.equal(fixture.token, 'token-b');
    fixture.render().logout();
    assert.equal(fixture.render().isGuest, true);
    assert.equal(fixture.token, null);
    assert.equal(fixture.browser.location.href, '/');
});

test('linking Google refreshes the token and keeps the same account page mounted', async () => {
    const fixture = authSession({
        post: async (url, _body, options) => {
            assert.equal(url, '/api/v1/auth/google/link');
            assert.equal(options.headers.Authorization, 'Bearer token-a');
            return { data: { access_token: 'replacement-a', user: { ...account('a'), google_linked: true } } };
        },
    }, { token: 'token-a', pathname: '/profile' });
    fixture.render();
    await new Promise(setImmediate);
    const original = fixture.render();
    const result = await original.linkGoogleAccount('fixture-challenge', 'fixture-credential', 'fixture-password');
    assert.equal(result.success, true);
    const refreshed = fixture.render();
    assert.equal(refreshed.user.google_linked, true);
    assert.equal(refreshed.revision, original.revision);
    assert.notEqual(refreshed.sessionRevision, original.sessionRevision);
    assert.equal(fixture.token, 'replacement-a');
});

test('dashboard displays only valid saved hoax counts for the authenticated user', async () => {
    const cases = [[2, 2], [0, 0], [undefined, null], [null, null], ['2', null], [-1, null], [4, null]];
    const HeaderStats = load('components/layout/HeaderStats.tsx').default;
    for (const [value, expected] of cases) {
        const fixture = authSession({ get: async () => ({ data: {
            ...account('a'), total_detections: 3, total_hoaxes: value,
        } }) }, { token: 'account-a' });
        fixture.render();
        await new Promise(setImmediate);
        const { tree } = home(fixture.render());
        const stats = [...elements(tree)].find(node => node.type === 'layout/HeaderStats');
        assert.equal(stats.props.hoaxCount, expected);
        const hoaxCard = HeaderStats(stats.props).props.children[1];
        const contents = [...elements(hoaxCard)].map(node => node.props.children);
        assert.ok(contents.includes(expected === null ? '—' : String(expected)));
        assert.ok(contents.includes(expected === null ? 'Belum tersedia' : `${expected} dari 3 deteksi`));
    }
    const guestStats = [...elements(home({ user: null, ready: true }).tree)]
        .find(node => node.type === 'layout/HeaderStats');
    const guestCard = HeaderStats(guestStats.props).props.children[1];
    assert.ok([...elements(guestCard)].some(node => node.props.children === 'Masuk untuk melihat'));
});

test('verified user refreshes history and profile counts after detection and feedback', async () => {
    const { form, card, calls } = home({ user: { id: 'user-test', name: 'Test User', role: 'USER' }, ready: true });
    assert.deepEqual(calls.history, [true]);
    assert.equal(form.loginRequired, false);
    assert.equal(card.canAct, true);
    assert.equal(calls.resets, 1);
    await card.onRequestExplanation();
    assert.equal(calls.explanations, 1);
    await form.onAnalyze('Presiden memimpin rapat pemerintah tentang kebijakan publik.');
    assert.equal(calls.detections, 1);
    assert.equal(calls.reloads, 1);
    assert.equal(calls.profileRefreshes, 1);
    await card.onFeedbackSubmitted();
    assert.equal(calls.reloads, 2);
    assert.equal(calls.profileRefreshes, 2);
    assert.deepEqual(calls.routes, []);
});

test('home submits the entire document and the confirmed photo text through the document route only', async () => {
    const auth = { user: { id: 'user-test', role: 'USER' }, ready: true };
    const { form, card, documentCard, calls } = home(auth, { analysisMode: 'document', loading: true });
    assert.equal(card.loading, true);
    assert.equal(documentCard, undefined);
    const longText = '  ' + Array.from({ length: 61 }, (_, index) => `kata${index + 1}`).join(' ') + '\n\n';
    const edited = 'Baris hasil foto yang sudah diperiksa pengguna.';
    const pages = [{ page_number: 1, text: edited }, { page_number: 2, text: null }];
    await form.onAnalyze(longText);
    await form.onAnalyze(edited, 'IMAGE', 'https://images.example.test/photo.png', true);
    await form.onAnalyzePages(pages);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.documents)), [
        { text: longText }, { pages: [pages[0]] }, { pages },
    ]);
    assert.equal(calls.detections, 0);
    assert.equal(calls.reloads, 0);
    assert.equal(calls.profileRefreshes, 0);
});

test('home connects the active segment explanation and retains the existing analysis loader', async () => {
    const auth = { user: { id: 'user-test', role: 'USER' }, ready: true };
    const segment = { start_char: 12, explanation_token: 'signed-segment-token' };
    const documentResult = { segments: [segment] };
    const documentExplanations = { 12: { tokens: [] } };
    const calls = [];
    const { card, documentCard } = home(auth, {
        analysisMode: 'document', documentResult, documentExplanations, documentExplanationLoadingFor: 12,
        requestDocumentExplanation: async value => calls.push(value),
    });
    assert.equal(card, undefined);
    assert.equal(documentCard.result, documentResult);
    assert.equal(documentCard.explanations, documentExplanations);
    assert.equal(documentCard.explanationLoadingFor, 12);
    await documentCard.onRequestExplanation(segment);
    assert.deepEqual(calls, [segment]);
});

test('home requires an authenticated user before submitting confirmed pages', async () => {
    const { form, calls } = home({ user: null, ready: true });
    await form.onAnalyzePages([{ page_number: 1, text: 'cuplikan hasil pembacaan foto' }]);
    assert.deepEqual(calls.routes, ['/auth/login']);
    assert.equal(calls.documents.length, 0);
});

test('document coverage card explains a missing page even when every submitted word was scored', () => {
    const React = frontendRequire('react');
    const { renderToStaticMarkup } = frontendRequire('react-dom/server');
    const Card = load('components/detector/DocumentResultCard.tsx').default;
    const html = renderToStaticMarkup(React.createElement(Card, { result: {
        status: 'parsial', total_words: 3, analyzed_words: 3, missing_pages: [2], reason: null,
        segments: [{ start_char: 0, start_word: 1, end_word: 3, text: 'KPU membuka penghitungan.', page_numbers: [1],
            status: 'dinilai', label: 'BERPOLA HOAKS', votes_hoax: '3/3', reason: null }],
    } }));
    assert.match(html, /Cakupan sebagian/);
    assert.match(html, /3 dari 3 kata/);
    assert.match(html, /Halaman 2 belum memiliki teks yang dikonfirmasi/);
    assert.match(html, /Segmen 1/);
    assert.match(html, /Kata 1–3/);
    assert.match(html, /KPU membuka penghitungan/);
    assert.match(html, /Suara hoaks 3\/3/);
});

test('document result uses signed LIME weights from the explained segment and preserves all decisions', () => {
    const React = frontendRequire('react');
    const { renderToStaticMarkup } = frontendRequire('react-dom/server');
    const Card = load('components/detector/DocumentResultCard.tsx').default;
    const firstText = 'Anggaran  dibuka warga.';
    const html = renderToStaticMarkup(React.createElement(Card, {
        result: {
            status: 'parsial', total_words: 12, analyzed_words: 9, missing_pages: [], reason: null,
            latency_seconds: 0, sub_topik: 'Kebijakan & Bansos',
            segments: [
                { start_char: 0, start_word: 1, end_word: 3, text: firstText, page_numbers: [],
                    status: 'dinilai', label: 'TIDAK BERPOLA HOAKS', votes_hoax: '0/3', reason: null, explanation_token: 'first' },
                { start_char: 25, start_word: 4, end_word: 6, text: 'Segmen kedua dianalisis.', page_numbers: [],
                    status: 'dinilai', label: 'BERPOLA HOAKS', votes_hoax: '3/3', reason: null, explanation_token: 'second' },
                { start_char: 51, start_word: 7, end_word: 9, text: 'Segmen ketiga dianalisis.', page_numbers: [],
                    status: 'ambigu', label: 'PERLU VERIFIKASI (SEED TIDAK SEPAKAT)', votes_hoax: '1/3', reason: null, explanation_token: 'third' },
                { start_char: 80, start_word: 10, end_word: 12, text: 'Segmen keempat gagal.', page_numbers: [],
                    status: 'gagal', label: null, votes_hoax: null, reason: 'Mesin gagal.' },
            ],
        },
        explanations: {
            0: {
                explanation_available: true, teks_dijelaskan: firstText, num_samples: 23,
                tokens: [
                    { word: 'Anggaran', weight: 0.23, influence: 'KE_HOAKS' },
                    { word: 'warga', weight: -0.12, influence: 'KE_TIDAK_HOAKS' },
                ],
                top_hoax_words: [{ word: 'Daftar rusak', score: 0.91 }],
            },
            25: {
                explanation_available: true, teks_dijelaskan: 'Teks lain yang tidak cocok.',
                tokens: [{ word: 'lain', weight: 0.87, influence: 'KE_HOAKS' }],
            },
        },
        explanationLoadingFor: 51,
        explanationError: { startChar: 25, message: 'Sambungan putus.' },
        onRequestExplanation: () => {},
    }));
    assert.match(html, /Kata yang memengaruhi hasil segmen ini \(LIME\)/);
    assert.match(html, /Bobot Pengaruh: \+0\.2300/);
    assert.match(html, /Bobot Pengaruh: -0\.1200/);
    assert.match(html, /23 variasi teks diuji/);
    assert.match(html, /TIDAK BERPOLA HOAKS/);
    assert.match(html, />BERPOLA HOAKS</);
    assert.match(html, />PERLU VERIFIKASI</);
    assert.match(html, /Kesepakatan seed 3\/3/);
    assert.match(html, /Kesepakatan seed 2\/3/);
    assert.match(html, /Waktu analisis 0 detik/);
    assert.match(html, /Topik Kebijakan &amp; Bansos/);
    assert.match(html, /AI sedang menyusun penjelasan/);
    assert.match(html, /prefers-reduced-motion: no-preference/);
    assert.match(html, /veridix-brain-sweep/);
    assert.doesNotMatch(html, /animate-spin/);
    assert.match(html, /role="alert"[^>]*>Sambungan putus\./);
    assert.match(html, /Coba lagi/);
    assert.match(html, /Catatan penggunaan/);
    assert.doesNotMatch(html, /Daftar rusak|Teks lain yang tidak cocok|0\.8700/);
    assert.doesNotMatch(html.split('Segmen keempat gagal.')[1], /Tampilkan penjelasan|Coba lagi|Bobot Pengaruh/);
});

test('document size limits and busy responses remain visible without a Next dev error overlay', async () => {
    const axios = frontendRequire('axios');
    for (const [endpoint, status, expected] of [
        ['/api/v1/detect/document', 413, 'warn'],
        ['/api/v1/detect/document', 503, 'warn'],
        ['/api/v1/detect/document', 500, 'error'],
        ['/api/v1/detect/document/explain', 409, 'warn'],
        ['/api/v1/detect/document/explain', 503, 'warn'],
        ['/api/v1/detect/document/explain', 502, 'error'],
        ['/api/v1/detect/9fa6e920-53e3-45b8-b869-acf7baa518bb/explain', 503, 'warn'],
        ['/api/v1/detect/text', 503, 'error'],
    ]) {
        const logs = [];
        const { apiClient } = load('lib/apiClient.ts', {}, {
            console: { warn: (...args) => logs.push(['warn', args]), error: (...args) => logs.push(['error', args]) },
        });
        const privateText = 'Teks privat pengguna.';
        apiClient.defaults.adapter = async config => {
            throw new axios.AxiosError('Server response', 'ERR_BAD_RESPONSE', config, undefined, {
                status, data: { detail: privateText }, headers: {}, config,
            });
        };
        await assert.rejects(apiClient.post(endpoint, { text: privateText }), error => error.response.status === status);
        assert.equal(logs.length, 1);
        assert.equal(logs[0][0], expected);
        assert.equal(logs[0][1][1].endpoint, endpoint);
        assert.equal(logs[0][1][1].status, status);
        assert.ok(!JSON.stringify(logs).includes(privateText));
    }
});

test('model status polling logs transient gateway errors without a Next overlay', async () => {
    const axios = frontendRequire('axios');
    const logs = [];
    const { apiClient } = load('lib/apiClient.ts', {}, {
        console: { warn: (...args) => logs.push(['warn', ...args]), error: (...args) => logs.push(['error', ...args]) },
    });
    apiClient.defaults.adapter = async config => {
        throw new axios.AxiosError('Gateway', 'ERR_BAD_RESPONSE', config, undefined, {
            status: 504, data: '<html>private gateway payload</html>', headers: {}, config,
        });
    };
    await assert.rejects(apiClient.get('/api/v1/detect/jobs/9fa6e920-53e3-45b8-b869-acf7baa518bb'));
    assert.equal(logs[0][0], 'warn');
    assert.equal(logs[0][2].status, 504);
    assert.ok(!JSON.stringify(logs).includes('private gateway payload'));
});

test('guest analyze and image upload controls ask for login without API calls', async () => {
    const hooks = reactHooks(['image']);
    let requests = 0;
    let loginPrompts = 0;
    const Form = load('components/detector/NewsInputForm.tsx', {
        react: hooks,
        '@/lib/apiClient': { apiClient: { post: async () => { requests++; } } },
    }).default;
    const tree = Form({ loading: false, blocked: false, loginRequired: true,
        ocrLoading: false, onExtractImage: async () => assert.fail('Guest OCR callback invoked'),
        onRequireLogin: () => loginPrompts++, onAnalyze: () => assert.fail('Guest analyzed') });
    const nodes = [...elements(tree)];
    const submit = nodes.filter(node => node.type === 'button').at(-1);
    assert.equal(submit.props.disabled, false);
    submit.props.onClick();
    const input = nodes.find(node => node.type === 'input' && node.props.type === 'file');
    await input.props.onChange({ target: { files: [{}] } });
    assert.equal(loginPrompts, 2);
    assert.equal(requests, 0);
});

test('authenticated image upload delegates once to the OCR hook and uses its extracted text', async () => {
    const hooks = reactHooks(['image']);
    const requests = [];
    const Form = load('components/detector/NewsInputForm.tsx', {
        react: hooks,
        '@/lib/apiClient': { apiClient: { post: async () => assert.fail('Component bypassed OCR hook') } },
    }, { URL: { createObjectURL: () => 'blob:test-preview', revokeObjectURL() {} } }).default;
    const extracted = 'KPU mengumumkan jadwal pemilu kepada seluruh warga Indonesia melalui pengumuman resmi.';
    const tree = Form({ loading: false, blocked: false, loginRequired: false,
        ocrLoading: false,
        onExtractImage: async (file, signal) => {
            requests.push({ file, signal });
            return { status: 'success', message: 'Teks berhasil dibaca.', data: {
                extracted_text: extracted, dapat_dinilai: true, confidence: 0.98,
                character_count: extracted.length, image_url: null,
            } };
        },
        onRequireLogin: () => assert.fail('Unexpected login'), onAnalyze: async () => {} });
    const input = [...elements(tree)].find(node => node.type === 'input' && node.props.type === 'file');
    const file = Object.assign(new Blob(['image'], { type: 'image/png' }), { name: 'berita.png' });
    await input.props.onChange({ target: { files: [file] } });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].file, file);
    assert.ok(hooks.updates.some(update => update.value === extracted));
});

test('homepage forwards edited IMAGE input and server image URL, then refreshes counts once', async () => {
    const { tree, form, formElement, calls, extractImage } = home({
        user: { id: 'account-A', name: 'Test User', role: 'USER' }, ready: true,
    });
    assert.equal(formElement.key, 'account-A');
    assert.equal(form.onExtractImage, extractImage);
    assert.equal(form.ocrLoading, false);
    const edited = 'KPU mengoreksi jadwal pemilu dan meminta seluruh warga membaca pengumuman resmi terbaru.';
    const imageUrl = 'https://images.example.test/saved-image.png';
    await form.onAnalyze(edited, 'IMAGE', imageUrl);
    assert.deepEqual(calls.detectionPayloads, [[edited, 'IMAGE', imageUrl]]);
    assert.equal(calls.reloads, 1);
    assert.equal(calls.profileRefreshes, 1);
    const childrenText = JSON.stringify(tree, (_key, value) => typeof value === 'function' ? undefined : value);
    assert.equal(childrenText.includes('// GANTI'), false, 'Implementation notes must not render as page text');
    const other = home({ user: { id: 'account-B', role: 'USER' }, ready: true });
    assert.notEqual(other.formElement.key, formElement.key, 'Account change must remount the input form');
});

test('homepage forwards independent OCR errors and does not refresh history for extraction alone', async () => {
    const detail = 'Kualitas pembacaan teks rendah. Gunakan gambar yang lebih jelas.';
    const { form, calls } = home({ user: { id: 'account-A', role: 'USER' }, ready: true }, {
        ocrLoading: true, ocrError: detail,
    });
    assert.equal(form.ocrLoading, true);
    assert.equal(form.ocrError, detail, 'OCR error must reach the image form independently of model errors');
    await form.onExtractImage(new Blob(['image'], { type: 'image/png' }));
    assert.equal(calls.extractions.length, 1);
    assert.equal(calls.detections, 0);
    assert.equal(calls.reloads, 0);
    assert.equal(calls.profileRefreshes, 0);
});

test('history hook sends no request when disabled or without a token', async () => {
    for (const [enabled, token, expected] of [[false, null, 0], [true, null, 0], [false, 'valid', 0], [true, 'valid', 1]]) {
        const hooks = reactHooks();
        let requests = 0;
        const { useHistory } = load('hooks/useHistory.ts', {
            react: hooks,
            '@/lib/apiClient': { apiClient: { get: async () => {
                requests++; return { data: { data: [] } };
            } } },
        }, { localStorage: { getItem: () => token } });
        const history = useHistory(enabled);
        await history.reload();
        assert.equal(requests, expected);
    }
});

async function rejectedRequest({ token, replacement, url = '/api/v1/users/history' }) {
    const axios = frontendRequire('axios');
    let storedToken = token;
    const events = [];
    const browser = {
        location: { href: 'http://localhost:3000/', pathname: '/' },
        dispatchEvent: event => events.push(event.type),
    };
    const { apiClient } = load('lib/apiClient.ts', {}, {
        window: browser, document: { cookie: '' },
        localStorage: { getItem: () => storedToken, removeItem: () => { storedToken = null; } },
    });
    apiClient.defaults.adapter = async config => {
        if (replacement) storedToken = replacement;
        throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null,
            { status: 401, data: { detail: 'Not authenticated' }, config });
    };
    await assert.rejects(apiClient.get(url), error => error.response.status === 401);
    return { token: storedToken, events, location: browser.location.href };
}

test('401 clears the expired session while preserving the public page', async () => {
    const result = await rejectedRequest({ token: 'expired-test-token' });
    assert.equal(result.token, null);
    assert.deepEqual(result.events, ['auth:session-expired']);
    assert.equal(result.location, 'http://localhost:3000/');
});

test('late 401 response cannot erase a newer login session', async () => {
    const result = await rejectedRequest({ token: 'old-test-token', replacement: 'new-test-token' });
    assert.equal(result.token, 'new-test-token');
    assert.deepEqual(result.events, []);
});

test('an explicitly scoped auth request keeps its original header after storage changes', async () => {
    const { apiClient } = load('lib/apiClient.ts', {}, {
        window: {},
        localStorage: { getItem: () => 'token-new-account' },
    });
    apiClient.defaults.adapter = async config => {
        assert.equal(config.headers.Authorization, 'Bearer token-original-account');
        return { status: 200, data: {}, config };
    };
    await apiClient.get('/api/v1/auth/me', { headers: { Authorization: 'Bearer token-original-account' } });
});

test('anonymous 401 and wrong login preserve the public page and other session state', async () => {
    for (const options of [{ token: null }, { token: 'existing-test-token', url: '/api/v1/auth/login' }]) {
        const result = await rejectedRequest(options);
        assert.equal(result.token, options.token);
        assert.deepEqual(result.events, []);
        assert.equal(result.location, 'http://localhost:3000/');
    }
});

test('API diagnostics identify the request without logging credentials, query, body, or response payload', async () => {
    const axios = frontendRequire('axios');
    const logs = [];
    const { apiClient } = load('lib/apiClient.ts', {}, {
        console: { ...console, error: (...args) => logs.push(args) },
    });
    apiClient.defaults.adapter = async config => {
        throw new axios.AxiosError('private-error-message', 'ERR_BAD_RESPONSE', config, {}, {
            status: 500, data: { detail: 'private-response-payload' }, config,
        });
    };
    await assert.rejects(apiClient.post(
        'https://private-url-user:private-url-password@backend.invalid/api/v1/auth/reset-password?token=private-query-token#private-fragment',
        { password: 'private-request-password' },
        { headers: { Authorization: 'Bearer private-header-token' } }
    ));
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], '[API Error]:');
    const diagnostic = JSON.parse(JSON.stringify(logs[0][1]));
    assert.deepEqual(diagnostic, {
        method: 'POST', endpoint: '/api/v1/auth/reset-password',
        status: 500, code: 'ERR_BAD_RESPONSE', timeout: 30000,
    });
    const serialized = JSON.stringify(logs);
    for (const secret of ['private-error-message', 'private-response-payload', 'private-url-user',
        'private-url-password', 'private-query-token', 'private-fragment', 'private-request-password',
        'private-header-token', 'backend.invalid']) {
        assert.equal(serialized.includes(secret), false, 'Diagnostic leaked ' + secret);
    }
});

test('400 and 422 input rejections log warnings and preserve the rejected response', async () => {
    const axios = frontendRequire('axios');
    for (const status of [400, 422]) {
        const errors = [];
        const warnings = [];
        const { apiClient } = load('lib/apiClient.ts', {}, {
            console: {
                ...console,
                error: (...args) => errors.push(args),
                warn: (...args) => warnings.push(args),
            },
        });
        let rejection;
        apiClient.defaults.adapter = async config => {
            rejection = new axios.AxiosError('private-rejection-message', 'ERR_BAD_REQUEST', config, {}, {
                status, data: { detail: 'private-input-detail' }, config,
            });
            throw rejection;
        };
        await assert.rejects(
            apiClient.post('/api/v1/detect/text?token=private-query', { text: 'private-input' }),
            error => error === rejection && error.response.status === status,
        );
        assert.equal(errors.length, 0);
        assert.equal(warnings.length, 1);
        assert.equal(warnings[0][0], '[API Validation]:');
        assert.deepEqual(JSON.parse(JSON.stringify(warnings[0][1])), {
            method: 'POST', endpoint: '/api/v1/detect/text',
            status, code: 'ERR_BAD_REQUEST', timeout: 30000,
        });
        assert.equal(JSON.stringify(warnings).includes('private-'), false);
    }
});

test('out-of-domain rejection reaches the page notification without preserving a previous verdict', async () => {
    const axios = frontendRequire('axios');
    const errors = [];
    const warnings = [];
    const detail = 'Naskah di luar jangkauan. Sistem dikhususkan untuk verifikasi isu sosial-politik Indonesia.';
    const { apiClient } = load('lib/apiClient.ts', {}, {
        console: {
            ...console,
            error: (...args) => errors.push(args),
            warn: (...args) => warnings.push(args),
        },
    });
    let requests = 0;
    apiClient.defaults.adapter = async config => {
        requests++;
        if (requests === 1) return {
            status: 200, statusText: 'OK', headers: {}, config,
            data: { status: 'success', data: { id: 'previous-result', is_political: true, process_status: 'dinilai', pattern_label: 'BERPOLA HOAKS' } },
        };
        throw new axios.AxiosError('Bad Request', 'ERR_BAD_REQUEST', config, {}, {
            status: 400, data: { detail }, config,
        });
    };
    const render = detectionHook((...args) => apiClient.post(...args));
    await render().detectText('Naskah politik yang sebelumnya dinilai.');
    assert.equal(render().result.data.id, 'previous-result');
    const outcome = await render().detectText('Naskah berikutnya berada di luar cakupan.');
    assert.equal(outcome, null);
    assert.equal(render().result, null);
    assert.equal(render().error, detail);
    assert.equal(render().loading, false);
    assert.equal(errors.length, 0);
    assert.equal(warnings.length, 1);
    assert.equal(requests, 2);
});

test('network and timeout diagnostics preserve the configured timeout and omit raw error messages', async () => {
    const axios = frontendRequire('axios');
    for (const code of ['ERR_NETWORK', 'ECONNABORTED']) {
        const logs = [];
        const { apiClient } = load('lib/apiClient.ts', {}, {
            console: { ...console, error: (...args) => logs.push(args) },
        });
        apiClient.defaults.adapter = async config => {
            throw new axios.AxiosError('private-network-message', code, config, {});
        };
        await assert.rejects(apiClient.post('/api/v1/detect/text?token=private-query', { text: 'private-input' }));
        assert.equal(apiClient.defaults.timeout, 30000);
        assert.equal(logs.length, 1);
        assert.deepEqual(JSON.parse(JSON.stringify(logs[0][1])), {
            method: 'POST', endpoint: '/api/v1/detect/text', status: null, code, timeout: 30000,
        });
        assert.equal(JSON.stringify(logs).includes('private-'), false);
    }
});

test('handled OCR rejections and service failures reach notifications without console error overlays', async () => {
    const axios = frontendRequire('axios');
    const cases = [
        { status: 400, data: { detail: 'Format gambar tidak didukung.' }, expected: 'Format gambar tidak didukung.' },
        { status: 413, data: { detail: 'Ukuran gambar melebihi batas unggahan.' }, expected: 'Ukuran gambar melebihi batas unggahan.' },
        { status: 422, data: { detail: 'Kualitas pembacaan teks rendah. Gunakan gambar yang lebih jelas.' },
            expected: 'Kualitas pembacaan teks rendah. Gunakan gambar yang lebih jelas.' },
        { status: 500, data: '<html>private-proxy-diagnostic</html>',
            expected: 'Gambar belum dapat diproses karena gangguan layanan. Silakan coba lagi.' },
        { status: 502, data: '', expected: 'Koneksi ke layanan pembacaan gambar terputus. Silakan coba lagi.' },
        { status: 503, data: { detail: 'Mesin OCR mengalami kegagalan. Coba lagi nanti.' },
            expected: 'Mesin OCR mengalami kegagalan. Coba lagi nanti.' },
        { status: 504, data: '<html>private-proxy-diagnostic</html>',
            expected: 'Pembacaan gambar melewati batas waktu layanan. Silakan coba lagi.' },
        { code: 'ERR_NETWORK', expected: 'Tidak dapat terhubung ke server. Periksa koneksi dan pastikan backend aktif.' },
        { code: 'ECONNABORTED', expected: 'Waktu tunggu server habis. Silakan coba lagi.' },
    ];
    for (const { status, data, code, expected } of cases) {
        const errors = [], warnings = [];
        const { apiClient } = load('lib/apiClient.ts', {}, {
            console: { ...console, error: (...args) => errors.push(args), warn: (...args) => warnings.push(args) },
        });
        let rejection;
        apiClient.defaults.adapter = async config => {
            rejection = new axios.AxiosError('private-service-error', code || (status < 500 ? 'ERR_BAD_REQUEST' : 'ERR_BAD_RESPONSE'),
                config, {}, status ? { status, data, config } : undefined);
            throw rejection;
        };
        const render = detectionHook((...args) => apiClient.post(...args));
        const image = Object.assign(new Blob(['private-image-bytes'], { type: 'image/png' }), { name: 'screenshot.png' });
        assert.equal(await render().extractTextFromImage(image), null);
        assert.equal(render().ocrError, expected);
        assert.equal(render().ocrLoading, false);
        assert.equal(render().result, null);
        assert.equal(render().error, null, 'OCR failure must not invent a model result or model error');
        assert.equal(errors.length, 0);
        assert.equal(warnings.length, 1);
        assert.equal(warnings[0][0], status && status < 500 ? '[API Validation]:' : '[API Service]:');
        assert.equal(warnings[0][1].status, status ?? null);
        assert.equal(warnings[0][1].timeout, 180000);
        assert.equal(JSON.stringify(warnings).includes('private-'), false);
        assert.ok(rejection, 'The original HTTP failure must still propagate to the hook');
    }
});

test('cancelled API requests do not produce error diagnostics', async () => {
    const axios = frontendRequire('axios');
    const logs = [];
    const { apiClient } = load('lib/apiClient.ts', {}, {
        console: { ...console, error: (...args) => logs.push(args) },
    });
    apiClient.defaults.adapter = async config => { throw new axios.CanceledError('Cancelled', config); };
    await assert.rejects(apiClient.get('/api/v1/users/history'), error => axios.isCancel(error));
    assert.equal(logs.length, 0);
});

test('login distinguishes connection failure, timeout, invalid credentials, and backend failure', async () => {
    const axios = frontendRequire('axios');
    const cases = [
        {
            error: new axios.AxiosError('Network Error', 'ERR_NETWORK', {}, {}),
            expected: 'Tidak dapat terhubung ke server. Periksa koneksi dan pastikan backend aktif.',
        },
        {
            error: new axios.AxiosError('timeout of 30000ms exceeded', 'ECONNABORTED', {}, {}),
            expected: 'Waktu tunggu server habis. Silakan coba lagi.',
        },
        {
            error: new axios.AxiosError('timeout', 'ETIMEDOUT', {}, {}),
            expected: 'Waktu tunggu server habis. Silakan coba lagi.',
        },
        {
            error: new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', {}, {}, {
                status: 401, data: { detail: 'Email atau kata sandi salah.' },
            }),
            expected: 'Email atau kata sandi salah.',
        },
        {
            error: new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', {}, {}, { status: 401, data: {} }),
            expected: 'Email atau kata sandi salah.',
        },
        {
            error: new axios.AxiosError('Validation failed', 'ERR_BAD_REQUEST', {}, {}, {
                status: 422, data: { detail: [{ msg: 'Email tidak valid.' }] },
            }),
            expected: 'Email tidak valid.',
        },
        {
            error: new axios.AxiosError('Server failed', 'ERR_BAD_RESPONSE', {}, {}, { status: 500, data: {} }),
            expected: 'Gagal masuk. Silakan coba lagi.',
        },
    ];
    for (const { error, expected } of cases) {
        const requests = [];
        const fixture = authSession({
            post: async (url, body) => { requests.push({ url, body }); throw error; },
        });
        const outcome = await fixture.render().login('user@example.test', 'test-password');
        assert.equal(outcome.success, false);
        assert.equal(outcome.message, expected);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, '/api/v1/auth/login');
        assert.equal(fixture.render().loading, false);
    }
});

test('changing a password saves the current session until the server confirms success', async () => {
    const payload = { old_password: 'old-test-password', new_password: 'new-test-password', confirm_password: 'new-test-password' };
    const adminId = '466422fb-0072-4c73-8ab2-88bcf8212daf';
    const cases = [
        { confirmed: true },
        { confirmed: false, adminId },
        { confirmed: true, adminId },
    ];
    for (const { confirmed, adminId } of cases) {
        const fixture = authSession({
            post: async (url, body, options) => {
                assert.equal(url, adminId ? '/api/v1/admin/profile/change-password' : '/api/v1/users/change-password');
                assert.deepEqual({ ...body }, { ...payload, ...(adminId && { expected_admin_id: adminId }) });
                assert.equal(options.headers.Authorization, 'Bearer isolated-admin-session');
                return { data: confirmed ? { status: 'success' } : '<html>Invalid response</html>' };
            },
        }, { token: 'isolated-admin-session', pathname: '/admin/profile#password' });
        fixture.render();
        await new Promise(setImmediate);
        const result = await fixture.render().changePassword(payload, adminId ? { expectedAdminId: adminId } : undefined);
        assert.equal(result.success, confirmed);
        assert.equal(fixture.token, confirmed ? null : 'isolated-admin-session');
        assert.equal(fixture.browser.location.href, confirmed ? '/auth/login?status=password_changed' : '/admin/profile#password');
    }
});

test('detection connection failure clears the previous verdict and explains the network failure', async () => {
    const axios = frontendRequire('axios');
    let requests = 0;
    const render = detectionHook(async url => {
        assert.equal(url, '/api/v1/detect/text');
        requests++;
        if (requests === 1) return { data: {
            status: 'success', data: { id: 'previous-result', is_political: true, process_status: 'dinilai', pattern_label: 'BERPOLA HOAKS' },
        } };
        throw new axios.AxiosError('Network Error', 'ERR_NETWORK', {}, {});
    });
    await render().detectText('Naskah analisis pertama yang berhasil.');
    assert.equal(render().result.data.id, 'previous-result');
    const outcome = await render().detectText('Naskah berikutnya ketika jaringan terputus.');
    assert.equal(outcome, null);
    assert.equal(render().result, null);
    assert.equal(render().error, 'Tidak dapat terhubung ke server. Periksa koneksi dan pastikan backend aktif.');
    assert.equal(render().loading, false);
    assert.equal(requests, 2);
});

test('LIME timeout keeps the classification and reports the specific timeout without retrying automatically', async () => {
    const axios = frontendRequire('axios');
    const requests = [];
    const render = detectionHook(async (url, body, config) => {
        requests.push({ url, body, config });
        if (url === '/api/v1/detect/text') return { data: {
            status: 'success', data: {
                id: 'detection-A', is_political: true, process_status: 'dinilai', pattern_label: 'TIDAK BERPOLA HOAKS',
                votes_hoax: '0/3', explanation: null,
            },
        } };
        throw new axios.AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED', {}, {});
    });
    await render().detectText('Naskah politik yang sudah selesai diklasifikasikan.');
    const verdict = render().result;
    await render().requestExplanation();
    assert.equal(render().result, verdict);
    assert.equal(render().result.data.votes_hoax, '0/3');
    assert.equal(render().limeError, 'Waktu tunggu server habis. Silakan coba lagi. Hasil klasifikasi tetap tersedia.');
    assert.equal(render().limeLoading, false);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, '/api/v1/detect/detection-A/explain');
    assert.equal(requests[1].config.timeout, 15000);
});

test('registration hook sends the backend payload without creating a login session', async () => {
    const requests = [];
    const fixture = authSession({
        post: async (url, body) => {
            requests.push({ url, body });
            return { data: { status: 'success', message: 'Akun berhasil dibuat. Silakan login.' } };
        },
    });
    const result = await fixture.render().register('  Pengguna Baru  ', '  NEW@example.com  ', 'RegisterTest123!');
    assert.equal(result.success, true);
    assert.equal(fixture.token, null);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/v1/auth/register');
    assert.equal(requests[0].body.name, 'Pengguna Baru');
    assert.equal(requests[0].body.email, 'new@example.com');
    assert.equal(requests[0].body.password, 'RegisterTest123!');
    assert.deepEqual(Object.keys(requests[0].body).sort(), ['email', 'name', 'password']);
});

test('registration reports duplicate email, validation errors, and connection failures as text', async () => {
    const cases = [
        ['Alamat email sudah terdaftar.', 'Alamat email sudah terdaftar.'],
        [[{ msg: 'Email tidak valid.' }], 'Email tidak valid.'],
        [undefined, 'Pendaftaran gagal. Silakan coba lagi.'],
    ];
    for (const [detail, expected] of cases) {
        const fixture = authSession({
            post: async () => {
                throw { isAxiosError: true, response: detail ? { data: { detail } } : undefined };
            },
        });
        const result = await fixture.render().register('Pengguna', 'new@example.com', 'RegisterTest123!');
        assert.equal(result.success, false);
        assert.equal(result.message, expected);
    }
});

test('registration page goes to login only after successful account creation', async () => {
    for (const success of [true, false]) {
        const hooks = reactHooks(['Pengguna Baru', 'new@example.com', 'RegisterTest123!', 'RegisterTest123!']);
        const routes = [];
        const { default: RegisterPage } = load('app/auth/register/page.tsx', {
            react: hooks,
            'next/navigation': { useRouter: () => ({ push: route => routes.push(route) }) },
            '@/hooks/useAuth': { useAuth: () => ({ register: async () => ({
                success, message: success ? 'Akun berhasil dibuat.' : 'Email sudah terdaftar.',
            }) }) },
            '@/components/auth/AuthHeading': { default: 'AuthHeading' },
        });
        const form = [...elements(RegisterPage())].find(node => node.type === 'form');
        await form.props.onSubmit({ preventDefault() {} });
        assert.deepEqual(routes, success ? ['/auth/login'] : []);
        if (!success) {
            assert.ok(hooks.updates.some(update => update.value === 'Email sudah terdaftar.'));
            assert.equal(hooks.updates.at(-1).value, false);
        }
    }
});
