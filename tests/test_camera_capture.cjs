// Run with: node --test tests/test_camera_capture.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');

function load(relative, globals = {}, mocks = {}) {
    const filename = path.join(frontend, 'src', relative);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    const module = { exports: {} };
    vm.runInNewContext(outputText, {
        module, exports: module.exports, Blob, File,
        require: name => mocks[name] ?? frontendRequire(name),
        ...globals,
    }, { filename });
    return module.exports;
}

function* elements(node) {
    if (Array.isArray(node)) {
        for (const child of node) yield* elements(child);
    } else if (node && typeof node === 'object' && node.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

const helperPath = 'lib/cameraImageHelper.ts';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1';
const phoneAndroid = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/132.0.0.0 Mobile Safari/537.36';
const tabletAndroid = 'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) Chrome/132.0.0.0 Safari/537.36';
const tabletApple = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Mobile Safari/604.1';
const desktopTouch = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/132.0.0.0';
const photo = (type = 'image/jpeg') => new File(['photo'], 'berita.jpg', { type });

function device(navigator, coarse = false) {
    return { navigator, window: { matchMedia: () => ({ matches: coarse }) } };
}

test('mobile camera decision follows phone signals and excludes touch laptops and tablets', () => {
    assert.equal(load(helperPath).isMobilePhoneDevice(), false);
    for (const userAgent of [iphone, phoneAndroid]) {
        assert.equal(load(helperPath, device({ userAgent })).isMobilePhoneDevice(), true);
    }
    for (const userAgent of [desktopTouch, tabletAndroid, tabletApple]) {
        assert.equal(load(helperPath, device({ userAgent, maxTouchPoints: 10 }, true)).isMobilePhoneDevice(), false);
    }
    assert.equal(load(helperPath, device({
        userAgent: tabletAndroid, userAgentData: { mobile: false },
    }, true)).isMobilePhoneDevice(), false);
});

function cameraHarness(globals) {
    const helper = load(helperPath, globals);
    let detectedPhone, cursor = 0, ranEffect = false, pendingEffect;
    let pickerClicks = 0, loginPrompts = 0;
    const files = [];
    const refs = [];
    const react = {
        useState(initial) {
            detectedPhone ??= initial;
            return [detectedPhone, value => { detectedPhone = value; }];
        },
        useRef(initial) {
            const slot = cursor++;
            refs[slot] ??= { current: initial };
            return refs[slot];
        },
        useEffect(effect) {
            if (!ranEffect) pendingEffect = effect;
        },
    };
    const Camera = load('components/detector/CameraCapture.tsx', globals, {
        react,
        '@/lib/cameraImageHelper': helper,
    }).default;
    const props = {
        disabled: false, loginRequired: false,
        onRequireLogin: () => { loginPrompts++; },
        onUsePhoto: image => files.push(image),
    };
    function render() {
        cursor = 0;
        const nodes = [...elements(Camera(props))];
        const input = nodes.find(node => node.type === 'input' && node.props.type === 'file');
        if (input?.props.ref) input.props.ref.current = { click: () => { pickerClicks++; } };
        if (!ranEffect && pendingEffect) {
            ranEffect = true;
            pendingEffect();
        }
        return { input, button: nodes.find(node => node.type === 'button') };
    }
    render();
    return { props, files, render, get pickerClicks() { return pickerClicks; }, get loginPrompts() { return loginPrompts; } };
}

test('only the phone camera opens the native rear-camera picker and cancel returns no file', async () => {
    const desktop = cameraHarness(device({ userAgent: desktopTouch, maxTouchPoints: 10 }, true));
    assert.deepEqual(desktop.render(), { input: undefined, button: undefined });

    const phone = cameraHarness(device({ userAgent: iphone }));
    const { input, button } = phone.render();
    assert.equal(input.props.capture, 'environment');
    assert.equal(input.props.accept, 'image/*');
    button.props.onClick();
    assert.equal(phone.pickerClicks, 1);
    const canceled = { files: [], value: '' };
    await input.props.onChange({ currentTarget: canceled, target: canceled });
    assert.deepEqual(phone.files, []);

    const image = photo();
    const selection = { files: [image], value: 'camera' };
    await input.props.onChange({ currentTarget: selection, target: selection });
    assert.deepEqual(phone.files, [image]);
    assert.equal(selection.value, '');
});

test('camera trigger requires login and disabled state ignores a late file selection', async () => {
    const phone = cameraHarness(device({ userAgent: iphone }));
    phone.props.loginRequired = true;
    phone.render().button.props.onClick();
    assert.equal(phone.loginPrompts, 1);
    assert.equal(phone.pickerClicks, 0);

    phone.props.loginRequired = false;
    phone.props.disabled = true;
    const { input, button } = phone.render();
    assert.equal(button.props.disabled, true);
    const selection = { files: [photo()], value: 'camera' };
    await input.props.onChange({ currentTarget: selection, target: selection });
    assert.deepEqual(phone.files, []);
});

function imageHarness({ width = 640, height = 480, blob = new Blob(['jpeg'], { type: 'image/jpeg' }), waitForDecode = false } = {}) {
    const revoked = [];
    let sourceCleared = false;
    const canvas = {
        getContext: () => ({ drawImage() {}, fillRect() {} }),
        toBlob(callback, type) {
            assert.equal(type, 'image/jpeg');
            callback(blob);
        },
    };
    class MockImage {
        naturalWidth = width;
        naturalHeight = height;
        set src(_url) { if (!waitForDecode) this.onload(); }
        removeAttribute(attribute) {
            assert.equal(attribute, 'src');
            sourceCleared = true;
        }
    }
    const helper = load(helperPath, {
        Image: MockImage,
        URL: { createObjectURL: () => 'blob:camera', revokeObjectURL: url => revoked.push(url) },
        document: { createElement: tag => { assert.equal(tag, 'canvas'); return canvas; } },
    });
    return { helper, revoked, canvas, get sourceCleared() { return sourceCleared; } };
}

test('photo preparation preserves an image within limits and resizes an oversized portrait proportionally', async () => {
    const image = photo();
    const accepted = imageHarness();
    assert.equal(await accepted.helper.prepareCameraPhotoForOcr(image), image);
    assert.deepEqual(accepted.revoked, ['blob:camera']);
    assert.equal(accepted.canvas.width, undefined);

    const oversized = imageHarness({ width: 4500, height: 6000 });
    const result = await oversized.helper.prepareCameraPhotoForOcr(image);
    assert.equal(result.type, 'image/jpeg');
    assert.notEqual(result, image);
    assert.ok(result.size <= oversized.helper.OCR_MAX_BYTES);
    assert.ok(oversized.canvas.height < 6000);
    assert.ok(oversized.canvas.width * oversized.canvas.height <= oversized.helper.OCR_MAX_PIXELS);
    assert.equal(oversized.canvas.width / oversized.canvas.height, 4500 / 6000);
    assert.deepEqual(oversized.revoked, ['blob:camera']);
});

test('photo preparation rejects unsupported files, invalid dimensions, and failed JPEG encoding', async () => {
    await assert.rejects(imageHarness().helper.prepareCameraPhotoForOcr(photo('image/heic')));
    await assert.rejects(imageHarness().helper.prepareCameraPhotoForOcr(new File([], 'kosong.jpg', { type: 'image/jpeg' })));
    await assert.rejects(imageHarness({ width: 0 }).helper.prepareCameraPhotoForOcr(photo()));
    for (const blob of [null, new Blob([], { type: 'image/jpeg' }), new Blob(['png'], { type: 'image/png' })]) {
        await assert.rejects(imageHarness({ width: 6000, height: 4000, blob }).helper.prepareCameraPhotoForOcr(photo()));
    }
});

test('canceling the camera decode releases its preview URL before any resizing', async () => {
    const h = imageHarness({ waitForDecode: true });
    const controller = new AbortController();
    const pending = h.helper.prepareCameraPhotoForOcr(photo(), controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(h.sourceCleared, true);
    assert.equal(h.canvas.width, undefined);
    assert.deepEqual(h.revoked, ['blob:camera']);
});
