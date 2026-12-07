// Penggerak Chromium lokal untuk benchmark OCR. Aplikasi dan API disiapkan oleh Python.
"use strict";

const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");

const POLL_MS = 50;
const TAB_SINGLE = "Unggah Gambar (OCR)";
const TAB_MULTI = "Beberapa Gambar (OCR)";
const OCR_PATH = "/api/v1/detect/image";
const ME_PATH = "/api/v1/auth/me";
const MULTI_SCOPE = "browser_ocr_multi";

class TrialError extends Error {}

function loopbackOrigin(value) {
    const url = new URL(value);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new TrialError("origin_uji_harus_loopback");
    }
    return url.origin;
}

function expandPlan(plan) {
    const scope = plan.scope ?? "browser_ocr";
    if (!["browser_ocr", MULTI_SCOPE].includes(scope)) {
        throw new TrialError("cakupan_rencana_tidak_valid");
    }
    const counts = scope === MULTI_SCOPE ? [2, 3, 4] : [1, 2, 3];
    if (!Array.isArray(plan.files) || !Array.isArray(plan.trials) || !plan.trials.length) {
        throw new TrialError("rencana_tidak_valid");
    }
    const inputs = new Map();
    for (const file of plan.files) {
        if (typeof file.id !== "string" || !file.id || inputs.has(file.id) ||
            !path.isAbsolute(file.path) || !/^[a-f\d]{64}$/i.test(file.sha256)) {
            throw new TrialError("identitas_gambar_tidak_valid");
        }
        inputs.set(file.id, file);
    }
    const ids = new Set();
    const trials = plan.trials.map((trial) => {
        if (typeof trial.id !== "string" || !trial.id || ids.has(trial.id) ||
            !["cold", "warm"].includes(trial.phase) || !counts.includes(trial.n) ||
            !Array.isArray(trial.files) || trial.files.length !== trial.n ||
            new Set(trial.files).size !== trial.n || trial.files.some((id) => !inputs.has(id))) {
            throw new TrialError("percobaan_tidak_valid");
        }
        ids.add(trial.id);
        const result = {
            id: trial.id, phase: trial.phase, n: trial.n, files: trial.files,
            status: "not_run", duration_seconds: null, ready_count: null,
            reason: "belum_dimulai", requests: [],
        };
        if (scope === MULTI_SCOPE) result.pages = [];
        return result;
    });
    return { scope, inputs, trials };
}

function checkImages(images) {
    for (const image of images) {
        const hash = createHash("sha256").update(fs.readFileSync(image.path)).digest("hex");
        if (hash !== image.sha256.toLowerCase()) {
            throw new TrialError("sha256_gambar_berbeda");
        }
    }
}

class CDP {
    constructor(socket) {
        this.socket = socket;
        this.lastId = 0;
        this.pending = new Map();
        this.onEvent = () => {};
        socket.addEventListener("message", (event) => {
            const msg = JSON.parse(event.data);
            if (msg.id === undefined) {
                this.onEvent(msg);
                return;
            }
            const pending = this.pending.get(msg.id);
            if (!pending) return;
            clearTimeout(pending.timer);
            this.pending.delete(msg.id);
            if (msg.error) pending.reject(new TrialError("cdp_" + pending.method));
            else pending.resolve(msg.result);
        });
        socket.addEventListener("close", () => {
            for (const pending of this.pending.values()) {
                clearTimeout(pending.timer);
                pending.reject(new TrialError("koneksi_browser_terputus"));
            }
            this.pending.clear();
        });
    }

    send(method, params = {}, sessionId) {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new TrialError("koneksi_browser_terputus"));
        }
        const id = ++this.lastId;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new TrialError("timeout_" + method));
            }, 15000);
            this.pending.set(id, { resolve, reject, method, timer });
            try {
                this.socket.send(JSON.stringify({ id, method, params, sessionId }));
            } catch {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(new TrialError("koneksi_browser_terputus"));
            }
        });
    }
}

async function connectBrowser(profile, processEnded) {
    const portFile = path.join(profile, "DevToolsActivePort");
    const deadline = performance.now() + 20000;
    while (!processEnded() && performance.now() < deadline) {
        let content = "";
        try {
            content = fs.readFileSync(portFile, "utf8");
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        const [port, endpoint] = content.trim().split(/\r?\n/);
        if (/^\d+$/.test(port) && /^\/devtools\/browser\/[a-z\d-]+$/i.test(endpoint ?? "")) {
            const socket = new WebSocket("ws://127.0.0.1:" + port + endpoint);
            try {
                await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new TrialError("timeout_koneksi_browser")), 5000);
                    socket.addEventListener("open", () => {
                        clearTimeout(timer);
                        resolve();
                    }, { once: true });
                    socket.addEventListener("error", () => {
                        clearTimeout(timer);
                        reject(new TrialError("koneksi_browser_gagal"));
                    }, { once: true });
                });
            } catch (error) {
                socket.close();
                throw error;
            }
            return new CDP(socket);
        }
        await delay(100);
    }
    throw new TrialError("browser_tidak_siap");
}

// Kesiapan dihitung dari keadaan browser. Teks artikel dan nilai token tidak dibaca ke laporan.
function selectTab(label) {
    const tabs = [...document.querySelectorAll('button[role="tab"]')];
    const tab = tabs.find((el) => el.textContent.trim() === label);
    if (!tab || tab.disabled || tab.closest("[inert]")) return false;
    if (tab.getAttribute("aria-selected") !== "true") tab.click();
    return true;
}

function formState(label, selector) {
    const input = document.querySelector(selector);
    const tab = [...document.querySelectorAll('button[role="tab"]')]
        .find((el) => el.textContent.trim() === label);
    return !!input && !input.disabled && !input.closest("[inert]") &&
        tab?.getAttribute("aria-selected") === "true";
}

function ocrState(n) {
    if (n === 1) {
        const editor = document.getElementById("ocr-text-editor");
        if (editor && !editor.disabled && !editor.closest("[hidden]") && editor.value.trim()) return 1;
        if (document.querySelector('button[aria-label="Ganti gambar"]') && document.querySelector('[role="alert"]') &&
            !document.getElementById("ocr-text-editor")?.closest('[aria-busy="true"]')) return 0;
        return null;
    }
    const form = document.querySelector('[aria-label="Banyak halaman satu dokumen"]');
    if (!form || form.getAttribute("aria-busy") !== "false") return null;
    const summary = form.querySelector('[role="status"]')?.textContent.trim();
    const numbers = summary?.match(/^(\d+) dari (\d+) halaman memiliki teks untuk dianalisis\.$/);
    return numbers && Number(numbers[2]) === n ? Number(numbers[1]) : null;
}

function ocrPages() {
    const pages = document.querySelectorAll('[aria-label="Banyak halaman satu dokumen"] > ol > li');
    return Array.from(pages, (page, index) => {
        const number = index + 1;
        const preview = page.querySelector("img");
        const text = page.querySelector("textarea")?.value.trim();
        const retry = [...page.querySelectorAll("button")]
            .some((button) => button.textContent.trim() === "Coba lagi halaman " + number);
        return {
            page: number,
            title: page.querySelector("h3")?.textContent.trim() ?? null,
            preview: !!preview && preview.complete && preview.naturalWidth > 0,
            status: text ? "siap" : retry ? "gagal" : "belum_terukur",
            text_chars: text?.length || null,
        };
    });
}

function seconds(milliseconds) {
    return Math.round(milliseconds) / 1000;
}

async function run(plan, frontend, api, token, cdp, save) {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    const evaluate = async (fn, ...args) => {
        const reply = await send("Runtime.evaluate", {
            expression: "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")",
            returnByValue: true,
        });
        if (reply.exceptionDetails) throw new TrialError("akses_dom_gagal");
        return reply.result.value;
    };
    let authenticated = false;
    let authRequests = new Set();
    let currentOcr = null;
    let requests = new Map();
    cdp.onEvent = (msg) => {
        if (msg.sessionId !== sessionId) return;
        const { method, params } = msg;
        if (method === "Fetch.requestPaused") {
            const url = new URL(params.request.url);
            const allowed = url.origin === frontend || url.origin === api ||
                url.origin === frontend.replace(/^http:/, "ws:") ||
                ["blob:", "data:", "about:"].includes(url.protocol);
            const settings = { requestId: params.requestId };
            const command = allowed ? "Fetch.continueRequest" : "Fetch.failRequest";
            if (!allowed) settings.errorReason = "BlockedByClient";
            send(command, settings).catch(() => {});
        } else if (method === "Network.requestWillBeSent") {
            if (params.request.method === "GET" && params.request.url === api + ME_PATH) {
                authRequests.add(params.requestId);
            }
            if (currentOcr && params.request.method === "POST" && params.request.url === api + OCR_PATH) {
                const record = {
                    http_status: null, duration_seconds: null, network_failed: false, terminal: false,
                };
                currentOcr.requests.push(record);
                requests.set(params.requestId, { record, start: params.timestamp });
            }
        } else if (method === "Network.responseReceived") {
            if (authRequests.has(params.requestId) && params.response.status === 200) authenticated = true;
            const entry = requests.get(params.requestId);
            if (entry) entry.record.http_status = params.response.status;
        } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
            const entry = requests.get(params.requestId);
            if (entry) {
                entry.record.terminal = true;
                entry.record.network_failed = method === "Network.loadingFailed";
                entry.record.duration_seconds = seconds((params.timestamp - entry.start) * 1000);
            }
        }
    };

    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await send("Network.enable");
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", {
        source: "if(location.origin===" + JSON.stringify(frontend) +
            "){localStorage.setItem('token'," + JSON.stringify(token) + ");}",
    });

    for (const trial of plan.trials) {
        let started = null;
        try {
            const images = trial.files.map((id) => plan.inputs.get(id));
            checkImages(images);
            authenticated = false;
            authRequests = new Set();
            requests = new Map();
            const navigation = await send("Page.navigate", { url: frontend + "/" });
            if (navigation.errorText) throw new TrialError("halaman_uji_gagal_dimuat");
            const tab = trial.n === 1 ? TAB_SINGLE : TAB_MULTI;
            const selector = trial.n === 1
                ? 'input[type="file"]:not([capture]):not([multiple])'
                : '[aria-label="Banyak halaman satu dokumen"] input[type="file"][multiple]';
            let ready = false;
            const readyBy = performance.now() + 90000;
            while (performance.now() < readyBy) {
                if (authenticated && await evaluate(selectTab, tab) && await evaluate(formState, tab, selector)) {
                    ready = true;
                    break;
                }
                await delay(POLL_MS);
            }
            if (!ready) throw new TrialError(authenticated ? "form_ocr_tidak_siap" : "sesi_uji_tidak_siap");
            const { root } = await send("DOM.getDocument");
            const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
            if (!nodeId) throw new TrialError("input_gambar_tidak_ditemukan");

            trial.status = "failed";
            currentOcr = trial;
            started = performance.now();
            await send("DOM.setFileInputFiles", { nodeId, files: images.map((x) => x.path) });
            const finishBy = started + trial.n * 180000 + 12000;
            while (performance.now() < finishBy) {
                if (trial.requests.length >= trial.n && trial.requests.every((x) => x.terminal)) {
                    const count = await evaluate(ocrState, trial.n);
                    if (count !== null) {
                        trial.ready_count = count;
                        trial.duration_seconds = seconds(performance.now() - started);
                        const accepted = trial.requests.filter((x) => x.http_status === 200).length;
                        if (trial.requests.length !== trial.n || count !== accepted ||
                            trial.requests.some((x) => x.network_failed || ![200, 422].includes(x.http_status))) {
                            throw new TrialError("hasil_ocr_atau_ui_tidak_sesuai");
                        }
                        if (plan.scope === MULTI_SCOPE) {
                            trial.pages = await evaluate(ocrPages);
                            if (trial.pages.length !== trial.n || trial.pages.some((page, i) =>
                                page.title !== "Halaman " + (i + 1) + " · " + path.basename(images[i].path) ||
                                !page.preview || page.status !== (trial.requests[i].http_status === 200 ? "siap" : "gagal")
                            )) {
                                throw new TrialError("bukti_halaman_ocr_tidak_sesuai");
                            }
                        }
                        checkImages(images);
                        trial.status = "completed";
                        trial.reason = null;
                        break;
                    }
                }
                if (trial.requests.some((x) => x.terminal && [401, 403].includes(x.http_status))) {
                    throw new TrialError("sesi_uji_ditolak_api");
                }
                await delay(POLL_MS);
            }
            if (trial.status !== "completed") throw new TrialError("timeout_status_terminal_ocr");
        } catch (error) {
            trial.reason = error instanceof TrialError ? error.message : "galat_penggerak_browser";
            if (started !== null && trial.duration_seconds === null) {
                trial.duration_seconds = seconds(performance.now() - started);
            }
            // Hentikan sisa urutan bila kondisi eksperimen berubah. Semua percobaan tetap tercatat.
            for (const next of plan.trials.slice(plan.trials.indexOf(trial) + 1)) {
                next.reason = "urutan_dihentikan_setelah_galat";
            }
            currentOcr = null;
            save();
            break;
        }
        currentOcr = null;
        save();
    }
    await evaluate(() => localStorage.removeItem("token")).catch(() => {});
}

async function main() {
    const [frontendUrl, apiUrl, planPath, resultPath] = process.argv.slice(2);
    const browser = process.env.VERIDIX_TEST_BROWSER;
    const profile = process.env.VERIDIX_TEST_PROFILE;
    const token = process.env.VERIDIX_TEST_TOKEN;
    if (!planPath || !resultPath || !browser || !profile || !token ||
        !path.isAbsolute(profile) || !path.isAbsolute(browser) ||
        (fs.existsSync(profile) && (!fs.lstatSync(profile).isDirectory() || fs.readdirSync(profile).length))) {
        throw new TrialError("konfigurasi_profil_uji_tidak_valid");
    }
    const frontend = loopbackOrigin(frontendUrl);
    const api = loopbackOrigin(apiUrl);
    if (frontend === api) throw new TrialError("origin_frontend_dan_api_harus_berbeda");
    const plan = expandPlan(JSON.parse(fs.readFileSync(planPath, "utf8").replace(/^\uFEFF/, "")));
    const result = {
        scope: plan.scope, browser_version: null, trials: plan.trials,
        timing: { elapsed: "pemilihan_berkas_sampai_status_terminal_ui", poll_interval_ms: POLL_MS },
        setup_error: null,
    };
    const serialized = () => JSON.stringify(result, null, 2) + "\n";
    fs.writeFileSync(resultPath, serialized(), { flag: "wx" });
    const save = () => {
        const temporary = resultPath + ".tmp";
        fs.writeFileSync(temporary, serialized(), { flag: "wx" });
        try {
            fs.renameSync(temporary, resultPath);
        } catch (error) {
            fs.unlinkSync(temporary);
            throw error;
        }
    };

    const args = [
        "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
        "--disable-background-networking", "--disable-component-update", "--disable-sync",
        "--disable-default-apps", "--disable-dev-shm-usage", "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
        "--user-data-dir=" + profile, "about:blank",
    ];
    const env = { ...process.env };
    delete env.VERIDIX_TEST_TOKEN;
    const proc = spawn(browser, args, { windowsHide: true, stdio: "ignore", env });
    let ended = false;
    const exited = new Promise((resolve) => {
        const done = () => { ended = true; resolve(); };
        proc.once("error", done);
        proc.once("exit", done);
    });
    let cdp;
    try {
        cdp = await connectBrowser(profile, () => ended);
        const version = await cdp.send("Browser.getVersion");
        result.browser_version = version.product;
        await run(plan, frontend, api, token, cdp, save);
    } catch (error) {
        result.setup_error = error instanceof TrialError ? error.message : "galat_penggerak_browser";
        process.exitCode = 1;
    } finally {
        if (cdp) {
            await Promise.race([cdp.send("Browser.close").catch(() => {}), delay(2000)]);
            cdp.socket.close();
        }
        if (!ended) await Promise.race([exited, delay(3000)]);
        if (!ended) proc.kill();
        save();
    }
    if (plan.trials.some((x) => x.status !== "completed")) process.exitCode = 1;
}

main().catch((error) => {
    console.error(error instanceof TrialError ? error.message : "galat_konfigurasi_browser");
    process.exitCode = 1;
});
