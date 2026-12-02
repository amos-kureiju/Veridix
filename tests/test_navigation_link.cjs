// Isolated route-pending checks with fake hooks, timers, and portals; no browser or HTTP.
// Run with: node --test tests/test_navigation_link.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');

function fixture() {
    const slots = [];
    const timers = new Map();
    const scheduled = [];
    const portals = [];
    const body = { name: 'isolated-document-body' };
    let pending = false;
    let cursor = 0;
    let dirty = false;
    let clock = 0;
    let nextTimer = 0;
    let updates = 0;
    let mounted = true;
    let effects = [];
    let tree;

    const react = {
        useState(initial) {
            const slot = cursor++;
            slots[slot] ??= { value: initial };
            return [slots[slot].value, next => {
                const value = typeof next === 'function' ? next(slots[slot].value) : next;
                if (!Object.is(value, slots[slot].value)) {
                    slots[slot].value = value;
                    updates++;
                    dirty = true;
                }
            }];
        },
        useEffect(effect, deps) {
            const slot = cursor++;
            const previous = slots[slot];
            if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
                effects.push(() => {
                    previous?.cleanup?.();
                    slots[slot] = { deps, cleanup: effect() };
                });
            }
        },
    };
    function NextLink() {}
    const filename = path.join(frontend, 'src/components/shared/NavigationLink.tsx');
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    const loaded = { exports: {} };
    vm.runInNewContext(outputText, {
        module: loaded, exports: loaded.exports,
        document: { body },
        window: {
            setTimeout(callback, delay) {
                const timer = { id: ++nextTimer, callback, due: clock + delay };
                timers.set(timer.id, timer);
                scheduled.push(timer);
                return timer.id;
            },
            clearTimeout(id) { timers.delete(id); },
        },
        require(name) {
            if (name === 'react') return react;
            if (name === 'next/link') return { default: NextLink, useLinkStatus: () => ({ pending }) };
            if (name === 'react-dom') return { createPortal(children, container) {
                const portal = { portal: true, children, container };
                portals.push(portal);
                return portal;
            } };
            return frontendRequire(name);
        },
    }, { filename });

    const Link = loaded.exports.default;
    const wrapper = Link({ href: '/auth/login', children: 'Masuk' });
    const Pending = wrapper.props.children[1].type;

    function render() {
        assert.ok(mounted, 'The fixture must not render after unmount');
        let rounds = 0;
        do {
            assert.ok(rounds++ < 10, 'Effects must settle');
            cursor = 0;
            dirty = false;
            effects = [];
            tree = Pending();
            for (const effect of effects) effect();
        } while (dirty);
        return tree;
    }
    render();
    return {
        Link, NextLink, body, timers, scheduled, portals,
        get tree() { return tree; },
        get updates() { return updates; },
        setPending(value) { pending = value; return render(); },
        advance(milliseconds) {
            const end = clock + milliseconds;
            while (true) {
                const due = [...timers.values()].filter(timer => timer.due <= end)
                    .sort((left, right) => left.due - right.due)[0];
                if (!due) break;
                timers.delete(due.id);
                clock = due.due;
                due.callback();
                render();
            }
            clock = end;
            return tree;
        },
        unmount() {
            for (const slot of slots) slot?.cleanup?.();
            mounted = false;
        },
    };
}

function* elements(node) {
    if (Array.isArray(node)) {
        for (const child of node) yield* elements(child);
    } else if (node && typeof node === 'object' && node.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

test('idle links neither schedule a delay nor display a page-loading overlay', () => {
    const view = fixture();
    assert.equal(view.tree, null);
    view.advance(10000);
    assert.equal(view.timers.size, 0);
    assert.equal(view.scheduled.length, 0);
    assert.equal(view.portals.length, 0);
});

test('navigation completed before 800 ms never displays the branded loader', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(799);
    assert.equal(view.tree, null);
    assert.equal(view.portals.length, 0);
    view.setPending(false);
    view.advance(5000);
    assert.equal(view.tree, null);
    assert.equal(view.timers.size, 0);
    assert.equal(view.portals.length, 0);
});

test('long navigation displays an accessible body portal and clears immediately when settled', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(799);
    assert.equal(view.tree, null);
    view.advance(1);
    assert.equal(view.tree.portal, true);
    assert.equal(view.tree.container, view.body);
    const nodes = [...elements(view.tree.children)];
    assert.ok(nodes.some(node => node.props.role === 'status'));
    assert.ok(nodes.some(node => node.type === 'img' && node.props.src === '/icon_loading/load_hijau.svg'));
    assert.ok(nodes.some(node => node.type === 'span' && node.props.children === 'Memuat halaman'));
    view.setPending(false);
    assert.equal(view.tree, null, 'Settled navigation must not wait for a minimum display duration');
});

test('unmount cancels the delay and ignores an already queued callback', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(100);
    const delayed = view.scheduled[0].callback;
    view.unmount();
    assert.equal(view.timers.size, 0);
    const updates = view.updates;
    delayed();
    assert.equal(view.updates, updates);
    assert.equal(view.portals.length, 0);
});

test('clicking the portal overlay stops propagation to its originating navigation link', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(800);
    let stopped = 0;
    view.tree.children.props.onClick({ stopPropagation() { stopped++; } });
    assert.equal(stopped, 1);
});

test('each new navigation receives a fresh 800 ms threshold', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(800);
    assert.equal(view.tree.portal, true);
    view.setPending(false);
    view.setPending(true);
    assert.equal(view.tree, null);
    view.advance(799);
    assert.equal(view.tree, null);
    view.advance(1);
    assert.equal(view.tree.portal, true);
});

test('a cancelled prior callback cannot reveal the loader for a newer navigation', () => {
    const view = fixture();
    view.setPending(true);
    view.advance(100);
    const oldCallback = view.scheduled[0].callback;
    view.setPending(false);
    view.setPending(true);
    const updates = view.updates;
    oldCallback();
    assert.equal(view.updates, updates);
    view.advance(799);
    assert.equal(view.tree, null);
    view.advance(1);
    assert.equal(view.tree.portal, true);
});

test('the wrapper preserves navigation props, callbacks, ref, and original children', () => {
    const view = fixture();
    const child = frontendRequire('react').createElement('span', null, 'Daftar Sekarang');
    const props = {
        href: '/auth/register', children: child, prefetch: false, replace: true, scroll: false,
        className: 'existing-navigation', ref: { current: null }, title: 'Daftar',
        onClick() {}, onNavigate() {}, 'aria-label': 'Buka pendaftaran',
    };
    const link = view.Link(props);
    assert.equal(link.type, view.NextLink);
    for (const [name, value] of Object.entries(props)) {
        if (name !== 'children') assert.equal(link.props[name], value, 'Forward ' + name);
    }
    assert.equal(link.props.children[0], child);
    assert.equal(view.timers.size, 0);
});
