const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const frontend = path.resolve(__dirname, '../frontend');
const frontendRequire = createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript');
const filename = path.join(frontend, 'src/app/admin/export/page.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

function* elements(node) {
    if (Array.isArray(node)) {
        for (const child of node) yield* elements(child);
    } else if (node?.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

function content(node) {
    if (Array.isArray(node)) return node.map(content).join('');
    return typeof node === 'string' ? node : content(node?.props?.children ?? '');
}

const wait = () => new Promise(resolve => setImmediate(resolve));
const csv = '\uFEFFbagian,kategori,topik,jumlah\r\nringkasan,total,,0\r\n';
const pdf = '%PDF-1.4\nReport body\n%%EOF\n';
const file = (data, type) => ({ status: 200, data: new Blob([data], { type }), headers: { 'content-type': type } });

function harness(get) {
    let token = 'initial-test-session';
    const state = [], refs = [], requests = [], downloads = [], revoked = [];
    let stateIndex = 0, refIndex = 0, cleanup;
    const react = {
        useState(initial) {
            const index = stateIndex++;
            if (!(index in state)) state[index] = initial;
            return [state[index], value => { state[index] = value; }];
        },
        useRef(initial) {
            const index = refIndex++;
            if (!(index in refs)) refs[index] = { current: initial };
            return refs[index];
        },
        useEffect(effect) { cleanup ??= effect(); },
    };
    const apiClient = {
        async get(url, config) {
            requests.push([url, config]);
            return get(url, config);
        },
    };
    const module = { exports: {} };
    vm.runInNewContext(outputText, {
        module, exports: module.exports, AbortController, Blob,
        localStorage: { getItem: () => token },
        document: {
            createElement: () => ({ click() { downloads.push(this.download); }, remove() {} }),
            body: { appendChild() {} },
        },
        URL: { createObjectURL: () => 'blob:test', revokeObjectURL: url => revoked.push(url) },
        window: { setTimeout: action => action() },
        require(name) {
            if (name === 'react') return react;
            if (name === '@/lib/apiClient') return { apiClient, getApiConnectionMessage: () => null };
            return frontendRequire(name);
        },
    }, { filename });
    const render = () => {
        stateIndex = refIndex = 0;
        return [...elements(module.exports.default())];
    };
    const button = label => render().find(node => node.type === 'button' && content(node) === label);
    return { render, button, requests, downloads, revoked, unmount: () => cleanup(), setToken: value => { token = value; } };
}

test('downloads the selected period and format after validating the server file', async () => {
    for (const [format, label, blob] of [
        ['csv', 'Spreadsheet (CSV)', file(csv, 'text/csv; charset=utf-8')],
        ['pdf', 'Dokumen (PDF)', file(pdf, 'application/pdf')],
    ]) {
        let complete;
        const page = harness(() => new Promise(resolve => { complete = resolve; }));
        page.render().find(node => node.type === 'select').props.onChange({ target: { value: '7days' } });
        page.button(label).props.onClick();
        const submit = page.button('Unduh laporan').props.onClick;
        submit();
        submit();
        assert.equal(page.button('Menyiapkan laporan…').props.disabled, true);
        assert.equal(page.requests.length, 1);
        const [url, config] = page.requests[0];
        assert.equal(url, '/api/v1/admin/reports/export');
        assert.equal(config.params.period, '7days');
        assert.equal(config.params.format, format);
        assert.equal(config.responseType, 'blob');
        assert.equal(page.downloads.length, 0);
        complete(blob);
        await wait();
        assert.deepEqual(page.downloads, [`veridix-rekap-7days.${format}`]);
        assert.deepEqual(page.revoked, ['blob:test']);
        assert.ok(page.render().some(node => node.props.role === 'status' && content(node) === 'Unduhan laporan dimulai.'));
    }
});

test('malformed artifacts and failed requests display errors without a download', async () => {
    for (const send of [
        () => file(csv, 'text/html'),
        () => file('another,header\r\n1,2\r\n', 'text/csv'),
        () => { throw new Error('API unavailable'); },
    ]) {
        const page = harness(send);
        page.button('Unduh laporan').props.onClick();
        await wait();
        assert.equal(page.downloads.length, 0);
        assert.ok(page.render().some(node => node.props.role === 'alert'));
        assert.equal(page.button('Unduh laporan').props.disabled, false);
    }
});

test('responses from a prior login or an unmounted view cannot cause downloads', async () => {
    for (const reason of ['token', 'unmount']) {
        let complete;
        const page = harness(() => new Promise(resolve => { complete = resolve; }));
        page.button('Unduh laporan').props.onClick();
        if (reason === 'unmount') {
            page.unmount();
            assert.equal(page.requests[0][1].signal.aborted, true);
        } else {
            page.setToken('new-test-session');
        }
        complete(file(csv, 'text/csv'));
        await wait();
        assert.equal(page.downloads.length, 0);
    }
});
