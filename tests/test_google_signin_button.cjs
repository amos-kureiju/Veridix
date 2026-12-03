// Google SDK, React effects, and HTTP callbacks are mocked; no real account or browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const challenge = (id = 'first') => ({ success: true, challenge_id: id, nonce: 'nonce-' + id,
    expires_at: new Date(Date.now() + 300000).toISOString() });

function* elements(node) {
    if (Array.isArray(node)) for (const child of node) yield* elements(child);
    else if (node && typeof node === 'object' && node.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

function harness(overrides = {}, { sdkReady = true, clientId = 'isolated-google-client' } = {}) {
    const slots = [], effects = [], configs = [], rendered = [], errors = [], credentials = [], requests = [], scripts = [];
    let cursor = 0, now = Date.now();
    const same = (old, deps) => old && deps && old.length === deps.length && old.every((value, i) => Object.is(value, deps[i]));
    const react = {
        useRef(value) {
            const i = cursor++;
            if (!slots[i]) slots[i] = { kind: 'ref', value: { current: value } };
            return slots[i].value;
        },
        useState(value) {
            const i = cursor++;
            if (!slots[i]) slots[i] = { kind: 'state', value: typeof value === 'function' ? value() : value };
            return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
        },
        useEffect(effect, deps) {
            const i = cursor++;
            const previous = slots[i];
            slots[i] = { kind: 'effect', effect, deps, cleanup: previous?.cleanup };
            if (!same(previous?.deps, deps)) effects.push(() => {
                previous?.cleanup?.();
                slots[i].cleanup = effect();
            });
        },
        useCallback(callback, deps) {
            const i = cursor++;
            if (!same(slots[i]?.deps, deps)) slots[i] = { kind: 'callback', value: callback, deps };
            return slots[i].value;
        },
    };
    const sdk = { initialize: config => configs.push(config), renderButton: (container, options) => rendered.push({ container, options }) };
    const browser = sdkReady ? { google: { accounts: { id: sdk } } } : {};
    const document = {
        getElementById: id => scripts.find(script => script.id === id && !script.removed) ?? null,
        createElement: () => {
            const listeners = new Map();
            return {
                addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
                removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
                emit(name) { for (const fn of [...(listeners.get(name) ?? [])]) fn(); },
                remove() { this.removed = true; },
            };
        },
        head: { appendChild: script => scripts.push(script) },
    };
    class ClockDate extends Date { static now() { return now; } }
    const filename = path.join(frontend, 'src/components/auth/GoogleSignInButton.tsx');
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    const module = { exports: {} };
    vm.runInNewContext(outputText, {
        module, exports: module.exports,
        process: { env: { NEXT_PUBLIC_GOOGLE_CLIENT_ID: clientId } },
        console, window: browser, document, Date: ClockDate, setTimeout, clearTimeout,
        require: name => name === 'react' ? react : frontendRequire(name),
    }, { filename });
    const props = {
        purpose: 'login',
        requestChallenge: async purpose => { requests.push(purpose); return challenge(String(requests.length)); },
        onCredential: async (...args) => { credentials.push(args); return true; },
        onError: message => errors.push(message),
        ...overrides,
    };
    const render = () => {
        cursor = 0;
        const nodes = [...elements(module.exports.default(props))];
        for (const node of nodes) if (node.props.ref && !node.props.ref.current) {
            node.props.ref.current = { innerHTML: '', getBoundingClientRect: () => ({ width: 380 }) };
        }
        effects.splice(0).forEach(effect => effect());
        return nodes;
    };
    return {
        props, render, configs, rendered, errors, credentials, requests, scripts,
        installSdk() { browser.google = { accounts: { id: sdk } }; },
        advance(ms) { now += ms; },
        strictReplay() {
            const active = slots.filter(slot => slot?.kind === 'effect');
            active.forEach(slot => slot.cleanup?.());
            active.forEach(slot => { slot.cleanup = slot.effect(); });
        },
        unmount() { slots.filter(slot => slot?.kind === 'effect').forEach(slot => slot.cleanup?.()); },
    };
}

test('StrictMode reuses one pending challenge and initializes only its current callback', async () => {
    const pending = deferred();
    let requests = 0;
    const h = harness({ requestChallenge: () => { requests++; return pending.promise; } });
    h.render();
    h.strictReplay();
    await flush();
    assert.equal(requests, 1);
    pending.resolve(challenge('strict-mode'));
    await flush();
    assert.equal(h.configs.length, 1);
    assert.equal(h.configs[0].nonce, 'nonce-strict-mode');
    await h.configs[0].callback({ credential: 'synthetic-credential' });
    await flush();
    assert.deepEqual(h.credentials, [['strict-mode', 'synthetic-credential']]);
    assert.equal(requests, 1, 'A confirmed success must not request another challenge');
    h.unmount();
});

test('typing and replacing parent callbacks do not restart the challenge or use an old handler', async () => {
    const h = harness();
    h.render();
    await flush();
    const handled = [];
    h.props.requestChallenge = async () => assert.fail('Typing must not create a challenge');
    h.props.onCredential = async (...args) => { handled.push(args); return true; };
    h.render();
    await h.configs[0].callback({ credential: 'synthetic-credential' });
    await flush();
    assert.equal(h.configs.length, 1);
    assert.deepEqual(handled, [['1', 'synthetic-credential']]);
    assert.equal(h.credentials.length, 0);
    h.unmount();
});

test('login and link success each stop without fetching a new challenge', async () => {
    for (const purpose of ['login', 'link']) {
        const h = harness({ purpose });
        h.render();
        await flush();
        assert.deepEqual(h.requests, [purpose]);
        await h.configs[0].callback({ credential: 'synthetic-credential' });
        await flush();
        assert.equal(h.requests.length, 1);
        assert.equal(h.configs.length, 1);
        assert.equal(h.errors.length, 0);
        h.unmount();
    }
});

test('a failed credential gets one fresh challenge and stale callbacks cannot submit again', async () => {
    let attempts = 0;
    const h = harness({ onCredential: async () => { attempts++; return false; } });
    h.render();
    await flush();
    const old = h.configs[0].callback;
    await old({ credential: 'synthetic-credential' });
    await flush();
    assert.equal(h.requests.length, 2);
    assert.equal(h.configs.length, 2);
    assert.equal(h.configs[1].nonce, 'nonce-2');
    await old({ credential: 'old-credential' });
    assert.equal(attempts, 1);
    assert.equal(h.requests.length, 2);
    h.unmount();
});

test('duplicate Google callbacks submit the credential only once while verification is pending', async () => {
    const pending = deferred();
    let attempts = 0;
    const h = harness({ onCredential: () => { attempts++; return pending.promise; } });
    h.render();
    await flush();
    const callback = h.configs[0].callback;
    const first = callback({ credential: 'synthetic-credential' });
    await callback({ credential: 'duplicate-credential' });
    assert.equal(attempts, 1);
    pending.resolve(true);
    await first;
    await flush();
    assert.equal(h.requests.length, 1);
    h.unmount();
});

test('switching purpose ignores a late login challenge and keeps the current link challenge', async () => {
    const login = deferred(), link = deferred();
    const h = harness({ requestChallenge: purpose => purpose === 'login' ? login.promise : link.promise });
    h.render();
    await flush();
    h.props.purpose = 'link';
    h.render();
    await flush();
    link.resolve(challenge('link'));
    await flush();
    login.resolve(challenge('login'));
    await flush();
    assert.equal(h.configs.length, 1);
    assert.equal(h.configs[0].nonce, 'nonce-link');
    h.unmount();
});

test('an unmounted button ignores a late challenge response', async () => {
    const pending = deferred();
    const h = harness({ requestChallenge: () => pending.promise });
    h.render();
    h.unmount();
    pending.resolve(challenge());
    await flush();
    assert.equal(h.configs.length, 0);
    assert.equal(h.credentials.length, 0);
    assert.equal(h.errors.length, 0);
});

test('an expired nonce is never submitted to the backend', async () => {
    const h = harness();
    h.render();
    await flush();
    h.advance(301000);
    await h.configs[0].callback({ credential: 'synthetic-credential' });
    await flush();
    assert.equal(h.credentials.length, 0);
    assert.ok(h.errors[0].includes('kedaluwarsa'));
    h.unmount();
});

test('backend failure keeps the normal fallback button and notifies only after an explicit retry', async () => {
    const h = harness({ requestChallenge: async () => ({ success: false, message: 'Layanan sementara tidak tersedia.' }) });
    h.render();
    await flush();
    assert.equal(h.errors.length, 0);
    assert.equal(h.configs.length, 0);
    const fallback = h.render().find(node => node.type === 'button');
    assert.equal(fallback.props.disabled, false);
    fallback.props.onClick();
    await flush();
    assert.deepEqual(h.errors, ['Layanan sementara tidak tersedia.']);
    h.unmount();
});

test('StrictMode loads one Google script alongside one challenge', async () => {
    const pending = deferred();
    let requests = 0;
    const h = harness({ requestChallenge: () => { requests++; return pending.promise; } }, { sdkReady: false });
    h.render();
    h.strictReplay();
    await flush();
    assert.equal(requests, 1);
    assert.equal(h.scripts.length, 1);
    h.installSdk();
    h.scripts[0].emit('load');
    pending.resolve(challenge());
    await flush();
    assert.equal(h.configs.length, 1);
    h.unmount();
});
