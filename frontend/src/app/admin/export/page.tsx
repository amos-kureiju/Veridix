"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { apiClient, getApiConnectionMessage } from "@/lib/apiClient";

const EXPORT_ENDPOINT = "/api/v1/admin/reports/export";
const PERIODS = {
    today: "Hari ini",
    "7days": "7 hari terakhir, termasuk hari ini",
    "30days": "30 hari terakhir, termasuk hari ini",
    all: "Seluruh riwayat",
};
const FORMATS = {
    csv: { label: "Spreadsheet (CSV)", mediaType: "text/csv", icon: FileSpreadsheet },
    pdf: { label: "Dokumen (PDF)", mediaType: "application/pdf", icon: FileText },
};
type Period = keyof typeof PERIODS;
type Format = keyof typeof FORMATS;
type Notice = { kind: "error" | "started"; message: string };

function mediaType(value: unknown): string {
    return typeof value === "string" ? value.split(";", 1)[0].trim().toLowerCase() : "";
}

async function isReportBlob(blob: unknown, declaredType: unknown, format: Format): Promise<boolean> {
    if (!(blob instanceof Blob) || blob.size === 0) return false;

    const expected = FORMATS[format].mediaType;
    const headerType = mediaType(declaredType);
    const blobType = mediaType(blob.type);
    if ((headerType || blobType) !== expected || (blobType && blobType !== expected)) return false;

    const preview = await blob.slice(0, 256).text();
    if (format === "csv") {
        return /^\uFEFF?bagian,kategori,topik,jumlah\r?\n\S/.test(preview);
    }
    const trailer = await blob.slice(-256).text();
    return /^%PDF-\d\.\d\r?\n/.test(preview) && /%%EOF\s*$/.test(trailer);
}

function startDownload(blob: Blob, filename: string) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    try {
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export default function AdminExportPage() {
    const [period, setPeriod] = useState<Period>("30days");
    const [format, setFormat] = useState<Format>("csv");
    const [downloading, setDownloading] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    const request = useRef<AbortController | null>(null);

    useEffect(() => () => {
        request.current?.abort();
        request.current = null;
    }, []);

    const handleDownload = async () => {
        if (request.current) return;
        const token = localStorage.getItem("token");
        if (!token) {
            setNotice({ kind: "error", message: "Masuk kembali dengan akun admin untuk mengunduh laporan." });
            return;
        }

        const controller = new AbortController();
        request.current = controller;
        const isCurrent = () => !controller.signal.aborted && localStorage.getItem("token") === token;
        setDownloading(true);
        setNotice(null);

        try {
            const response = await apiClient.get<Blob>(EXPORT_ENDPOINT, {
                params: { period, format },
                responseType: "blob",
                signal: controller.signal,
            });
            if (!isCurrent()) return;
            const valid = response.status === 200 && await isReportBlob(response.data, response.headers["content-type"], format);
            if (!isCurrent()) return;
            if (!valid) {
                setNotice({ kind: "error", message: "Berkas laporan dari server tidak valid. Coba unduh lagi." });
                return;
            }

            startDownload(response.data, `veridix-rekap-${period}.${format}`);
            setNotice({ kind: "started", message: "Unduhan laporan dimulai." });
        } catch (error) {
            if (isCurrent()) {
                setNotice({
                    kind: "error",
                    message: getApiConnectionMessage(error) ?? "Gagal mengunduh laporan. Coba lagi.",
                });
            }
        } finally {
            if (request.current === controller) {
                request.current = null;
                setDownloading(false);
            }
        }
    };

    return (
        <div className="space-y-6 pb-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900">Ekspor Laporan</h2>
                <p className="mt-1 text-sm text-slate-600">
                    Unduh rekap deteksi dan status tinjauan feedback untuk periode yang dipilih.
                </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
                <section aria-labelledby="export-config-title" aria-busy={downloading}
                    className="space-y-5 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-8">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                        <Download aria-hidden="true" className="size-4 text-emerald-600" />
                        <h3 id="export-config-title" className="text-sm font-bold text-slate-900">Konfigurasi ekspor</h3>
                    </div>

                    <div className="space-y-4 text-xs">
                        <div>
                            <label htmlFor="report-period" className="mb-1.5 block font-bold text-slate-700">Periode data</label>
                            <select id="report-period" value={period} disabled={downloading}
                                onChange={(event) => { setPeriod(event.target.value as Period); setNotice(null); }}
                                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-800 focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-60">
                                {Object.entries(PERIODS).map(([value, label]) => (
                                    <option key={value} value={value}>{label}</option>
                                ))}
                            </select>
                            <p className="mt-1.5 text-[11px] text-slate-600">Batas hari mengikuti waktu WIB.</p>
                        </div>

                        <fieldset>
                            <legend className="mb-1.5 font-bold text-slate-700">Format berkas</legend>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                                {(Object.keys(FORMATS) as Format[]).map((value) => {
                                    const { icon: Icon, label } = FORMATS[value];
                                    const selected = format === value;
                                    return (
                                        <button key={value} type="button" aria-pressed={selected} disabled={downloading}
                                            onClick={() => { setFormat(value); setNotice(null); }}
                                            className={`flex items-center justify-center gap-2 rounded-2xl border p-3 font-bold transition focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-60 ${selected ? "border-emerald-400 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-200" : "border-slate-200 text-slate-600"}`}>
                                            <Icon aria-hidden="true" className="size-4 shrink-0 text-emerald-600" />
                                            {label}
                                        </button>
                                    );
                                })}
                            </div>
                        </fieldset>

                        <div className="space-y-3 pt-3">
                            <button type="button" onClick={() => void handleDownload()} disabled={downloading}
                                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0b2520] py-3 font-semibold text-white shadow-xs transition hover:bg-[#133730] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-wait disabled:opacity-60">
                                {downloading ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Download aria-hidden="true" className="size-4" />}
                                <span>{downloading ? "Menyiapkan laporan…" : "Unduh laporan"}</span>
                            </button>
                            {notice && (
                                <p role={notice.kind === "error" ? "alert" : "status"}
                                    className={`rounded-xl border p-3 text-sm ${notice.kind === "error" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
                                    {notice.message}
                                </p>
                            )}
                        </div>
                    </div>
                </section>

                <section aria-labelledby="export-summary-title"
                    className="space-y-4 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-8">
                    <h3 id="export-summary-title" className="border-b border-slate-100 pb-2 text-sm font-bold text-slate-900">
                        Isi laporan
                    </h3>
                    <ul className="space-y-3 text-xs leading-relaxed text-slate-600">
                        <li className="flex items-start gap-2">
                            <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            <span>Jumlah deteksi berdasarkan status proses dan label pola bahasa.</span>
                        </li>
                        <li className="flex items-start gap-2">
                            <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            <span>Distribusi deteksi menurut topik politik.</span>
                        </li>
                        <li className="flex items-start gap-2">
                            <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            <span>Status tinjauan terkini untuk feedback yang terkait dengan deteksi dalam periode pilihan.</span>
                        </li>
                    </ul>
                </section>
            </div>
        </div>
    );
}
