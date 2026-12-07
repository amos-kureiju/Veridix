"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3, Edit3, Image as ImageIcon, Images, Info } from "lucide-react";
import AIAnalysisIcon from "@/components/shared/AIAnalysisIcon";
import { getApiConnectionMessage } from "@/lib/apiClient";
import { isUsableOCRResponse } from "@/types/detector";
import type { OCRResponse } from "@/types/detector";
import type { DocumentPage } from "@/types/document-analysis";

const MAX_PAGES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp"];

type Page = {
    id: number;
    file: File;
    preview: string | null;
    status: "menunggu" | "membaca" | "siap" | "gagal" | "transkripsi";
    text: string;
    error: string | null;
    inputError: boolean;
};

const PAGE_STATUS = {
    menunggu: { label: "Menunggu OCR", color: "border-slate-200 bg-slate-50 text-slate-600" },
    membaca: { label: "Sedang dibaca", color: "border-emerald-300 bg-emerald-100 text-emerald-900" },
    siap: { label: "Teks tersedia", color: "border-emerald-200 bg-emerald-50 text-emerald-800" },
    gagal: { label: "Perlu tindakan", color: "border-amber-200 bg-amber-50 text-amber-900" },
    transkripsi: { label: "Transkripsi manual", color: "border-sky-200 bg-sky-50 text-sky-800" },
};

type MultiImageOcrFormProps = {
    active: boolean;
    disabled: boolean;
    ocrLoading: boolean;
    loginRequired: boolean;
    onRequireLogin: () => void;
    onExtractImage: (file: File, signal?: AbortSignal, onFailure?: (message: string) => void) => Promise<OCRResponse | null>;
    onAnalyzePages: (pages: DocumentPage[]) => Promise<void>;
};

function invalidImage(file: File): string | null {
    if (!IMAGE_TYPES.includes(file.type)) return "Gunakan gambar PNG, JPEG, atau WebP.";
    if (file.size === 0) return "Berkas gambar kosong.";
    if (file.size > MAX_IMAGE_BYTES) return "Gambar melebihi batas 10 MiB.";
    return null;
}

function confirmedText(page: Page): string | null {
    return (page.status === "siap" || page.status === "transkripsi") && page.text.trim() ? page.text : null;
}

export default function MultiImageOcrForm({
    active, disabled, ocrLoading, loginRequired, onRequireLogin, onExtractImage, onAnalyzePages,
}: MultiImageOcrFormProps) {
    const [pages, setPages] = useState<Page[]>([]);
    const [reading, setReading] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const nextId = useRef(0);
    const runRef = useRef<AbortController | null>(null);
    const submitRef = useRef(false);
    const previews = useRef(new Set<string>());

    useEffect(() => {
        const urls = previews.current;
        return () => {
            const run = runRef.current;
            runRef.current = null;
            run?.abort();
            urls.forEach((url) => URL.revokeObjectURL(url));
            urls.clear();
        };
    }, []);

    useEffect(() => {
        if (active && !loginRequired) return;
        const run = runRef.current;
        if (!run) return;
        runRef.current = null;
        run.abort();
        setReading(false);
        setPages((items) => items.map((page) => page.status === "membaca" ? { ...page, status: "menunggu" } : page));
    }, [active, loginRequired]);

    const ready = pages.filter((page) => confirmedText(page) !== null).length;
    const partial = ready < pages.length;
    const controlsDisabled = disabled || reading || ocrLoading;

    const updatePage = (id: number, update: Partial<Page>) => {
        setPages((items) => items.map((page) => page.id === id ? { ...page, ...update } : page));
    };

    const createPage = (file: File, id = ++nextId.current): Page => {
        const error = invalidImage(file);
        const preview = error ? null : URL.createObjectURL(file);
        if (preview) previews.current.add(preview);
        return { id, file, preview, error, status: error ? "gagal" : "menunggu", text: "", inputError: error !== null };
    };

    const releasePreview = (preview: string | null) => {
        if (preview && previews.current.delete(preview)) URL.revokeObjectURL(preview);
    };

    const readPages = async (items: Page[]) => {
        if (!active || disabled || loginRequired || ocrLoading || runRef.current || submitRef.current || !items.length) return;
        const controller = new AbortController();
        const isCurrent = () => runRef.current === controller && !controller.signal.aborted;
        runRef.current = controller;
        setReading(true);
        try {
            for (const page of items) {
                if (!isCurrent()) return;
                updatePage(page.id, { status: "membaca", error: null });
                let reason: string | null = null;
                try {
                    const result = await onExtractImage(page.file, controller.signal, (message) => { reason = message; });
                    if (!isCurrent()) return;
                    if (isUsableOCRResponse(result)) {
                        updatePage(page.id, { status: "siap", text: result.data.extracted_text });
                        continue;
                    }
                    const rejection = result?.data?.reason || (result?.status !== "success" ? result?.message : null);
                    if (typeof rejection === "string" && rejection.trim()) reason = rejection;
                } catch (error: unknown) {
                    if (!isCurrent()) return;
                    reason = getApiConnectionMessage(error) ?? reason;
                }
                updatePage(page.id, { status: "gagal", error: reason ?? "OCR belum menghasilkan teks yang dapat dipakai. Coba lagi atau ganti foto." });
            }
        } finally {
            if (isCurrent()) {
                runRef.current = null;
                setReading(false);
            }
        }
    };

    const selectImages = async (files: File[]) => {
        if (!active || controlsDisabled || runRef.current || submitRef.current) return;
        if (loginRequired) { onRequireLogin(); return; }
        if (!files.length) return;
        if (files.length < 2 || files.length > MAX_PAGES) {
            setMessage(`Pilih 2–${MAX_PAGES} foto dari dokumen yang sama.`);
            return;
        }
        setMessage(null);
        pages.forEach((page) => releasePreview(page.preview));
        const selected = files.map((file) => createPage(file));
        setPages(selected);
        await readPages(selected.filter((page) => !page.inputError));
    };

    const movePage = (index: number, to: number) => {
        if (controlsDisabled || runRef.current || submitRef.current || to < 0 || to >= pages.length) return;
        setPages((items) => {
            const next = [...items];
            [next[index], next[to]] = [next[to], next[index]];
            return next;
        });
    };

    const replacePage = async (page: Page, file: File) => {
        if (!active || controlsDisabled || loginRequired || runRef.current || submitRef.current) return;
        releasePreview(page.preview);
        const replacement = createPage(file, page.id);
        updatePage(page.id, replacement);
        if (!replacement.inputError) await readPages([replacement]);
    };

    const analyze = async () => {
        if (!active || controlsDisabled || !ready || submitRef.current || runRef.current) return;
        if (loginRequired) { onRequireLogin(); return; }
        const confirmed = pages.map((page, index) => ({
            page_number: index + 1,
            text: confirmedText(page),
        }));
        submitRef.current = true;
        try {
            await onAnalyzePages(confirmed);
        } finally {
            submitRef.current = false;
        }
    };

    return (
        <div className="space-y-4" aria-label="Banyak halaman satu dokumen" aria-busy={reading}>
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-white text-emerald-700 shadow-sm"><Images className="h-5 w-5" /></span>
                <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-emerald-950">Susun halaman dokumen</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">Pilih 2–4 foto dari satu dokumen, maksimal 10 MiB per foto. Periksa teks dan urutan halaman sebelum analisis.</p>
                </div>
            </div>
            {loginRequired ? (
                <button type="button" onClick={onRequireLogin} className="rounded-xl border border-emerald-300 px-3 py-2 text-sm font-semibold text-emerald-900">Masuk untuk unggah halaman</button>
            ) : (
                <label className="block space-y-2 rounded-2xl border border-dashed border-emerald-300 bg-white/80 p-4 text-xs font-semibold text-emerald-900">
                    <span>{pages.length ? "Ganti seluruh foto" : "Pilih foto halaman"}</span>
                    <input
                        type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={controlsDisabled}
                        className="block w-full min-w-0 rounded-xl border border-emerald-100 bg-emerald-50/50 p-2 text-xs font-normal text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-800 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                        onChange={(event) => {
                            const files = Array.from(event.currentTarget.files ?? []);
                            event.currentTarget.value = "";
                            void selectImages(files);
                        }}
                    />
                </label>
            )}
            {message && <p role="alert" className="rounded-xl bg-rose-50 p-2 text-xs text-rose-700">{message}</p>}
            {pages.length > 0 && (
                <>
                    <style>{`
                        @keyframes veridix-multi-ocr-ai-scan {
                            0%, 10% { transform: translateY(-110%); opacity: 0; }
                            25%, 75% { opacity: .8; }
                            90%, 100% { transform: translateY(310%); opacity: 0; }
                        }
                        @media (prefers-reduced-motion: no-preference) {
                            .veridix-multi-ocr-ai-scan { animation: veridix-multi-ocr-ai-scan 2.2s ease-in-out infinite; }
                        }
                    `}</style>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-white px-4 py-3">
                        <div className="min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700">Kesiapan teks</p>
                            <p role="status" className="mt-1 text-xs leading-relaxed text-emerald-950"><strong>{ready} dari {pages.length} halaman</strong> memiliki teks untuk dianalisis.{reading ? " OCR sedang berjalan." : ""}</p>
                        </div>
                        <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-semibold tracking-wide text-emerald-800">PaddleOCR</span>
                    </div>
                    <ol className="space-y-4">
                        {pages.map((page, index) => (
                            <li key={page.id} className={`min-w-0 overflow-hidden rounded-2xl border bg-white shadow-sm ${page.status === "membaca" ? "border-emerald-300 ring-1 ring-emerald-100" : page.status === "gagal" ? "border-amber-200" : "border-emerald-200/80"}`}>
                                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-emerald-50/70 to-white px-4 py-3">
                                    <div className="flex min-w-0 flex-1 items-start gap-3">
                                        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-900 text-xs font-bold tabular-nums text-white">{String(index + 1).padStart(2, "0")}</span>
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-semibold text-emerald-950">Halaman {index + 1}</h3>
                                            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 [overflow-wrap:anywhere]">{page.file.name}</p>
                                            <span className={`mt-2 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${page.status === "siap" && !page.text.trim() ? PAGE_STATUS.gagal.color : PAGE_STATUS[page.status].color}`}>
                                                {page.inputError ? "Gambar ditolak" : page.status === "siap" && !page.text.trim() ? "Teks kosong" : PAGE_STATUS[page.status].label}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 gap-1.5 text-sm text-emerald-800">
                                        <button type="button" disabled={controlsDisabled || index === 0} aria-label={`Naikkan halaman ${index + 1}`} onClick={() => movePage(index, index - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-white transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-35">↑</button>
                                        <button type="button" disabled={controlsDisabled || index === pages.length - 1} aria-label={`Turunkan halaman ${index + 1}`} onClick={() => movePage(index, index + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-white transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-35">↓</button>
                                    </div>
                                </div>
                                <div className="space-y-4 p-4">
                                    {page.preview && (
                                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/60">
                                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-[10px] text-slate-500">
                                                <span className="flex items-center gap-1.5 font-medium"><ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />Pratinjau gambar</span>
                                                <span>{page.file.type.replace("image/", "").toUpperCase()} · {(page.file.size / 1024).toLocaleString("id-ID", { maximumFractionDigits: 1 })} KiB</span>
                                            </div>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={page.preview} alt={`Pratinjau halaman ${index + 1}`} className="max-h-48 w-full bg-white object-contain p-2" />
                                        </div>
                                    )}
                                    {page.status === "transkripsi" && (
                                        <p className="rounded-xl border border-sky-100 bg-sky-50 px-3 py-2.5 text-xs leading-relaxed text-sky-900">Transkripsi manual. OCR gagal: {page.error}</p>
                                    )}
                                    {page.status === "siap" || page.status === "transkripsi" ? (
                                        <div className="space-y-2">
                                            <label htmlFor={`ocr-page-text-${page.id}`} className="flex items-center gap-2 text-xs font-semibold text-emerald-950"><Edit3 aria-hidden="true" className="h-4 w-4 text-emerald-700" />Periksa teks halaman {index + 1}</label>
                                            <textarea id={`ocr-page-text-${page.id}`} aria-label={`Teks halaman ${index + 1}`} value={page.text} rows={5} disabled={disabled}
                                                onChange={(event) => updatePage(page.id, { text: event.currentTarget.value })}
                                                className="block w-full resize-y rounded-xl border border-emerald-200 bg-white p-3 text-sm leading-7 text-slate-800 shadow-sm transition focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 disabled:bg-slate-50" />
                                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                                                <span>{Array.from(page.text).length} karakter di editor</span>
                                                <span>{page.text.trim() ? "Pastikan nama, angka, dan urutan sudah sesuai." : "Isi teks agar halaman dapat dianalisis."}</span>
                                            </div>
                                        </div>
                                    ) : page.status === "membaca" ? (
                                        <div role="status" className="space-y-3 rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50/50 p-4">
                                            <div className="flex items-center gap-3">
                                                <span aria-hidden="true" className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-200 bg-white text-emerald-700 shadow-sm">
                                                    <AIAnalysisIcon className="h-8 w-8 motion-safe:animate-pulse" />
                                                    <span className="veridix-multi-ocr-ai-scan pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-transparent via-emerald-400/50 to-transparent opacity-0" />
                                                </span>
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-emerald-950">PaddleOCR sedang membaca halaman ini</p>
                                                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Teks akan tersedia untuk diperiksa setelah pembacaan selesai.</p>
                                                </div>
                                            </div>
                                            <div aria-hidden="true" className="space-y-2 rounded-lg border border-white bg-white/80 p-3 motion-safe:animate-pulse">
                                                <div className="h-1.5 w-4/5 rounded-full bg-emerald-100" />
                                                <div className="h-1.5 w-full rounded-full bg-slate-100" />
                                                <div className="h-1.5 w-3/5 rounded-full bg-slate-100" />
                                            </div>
                                            <p className="text-[10px] text-slate-500">Teks belum tersedia.</p>
                                        </div>
                                    ) : page.status === "menunggu" ? (
                                        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
                                            <Clock3 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                                            <div>
                                                <p className="text-xs font-semibold text-slate-700">Menunggu OCR.</p>
                                                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Gambar dibaca satu per satu sesuai urutan halaman.</p>
                                            </div>
                                        </div>
                                    ) : (
                                        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-relaxed text-amber-950">
                                            <p className="mb-1 font-semibold">Teks belum tersedia</p>
                                            <p>{page.error ?? "OCR belum menghasilkan teks yang dapat dipakai."}</p>
                                        </div>
                                    )}
                                    {(page.status === "gagal" || page.status === "transkripsi") && (
                                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-emerald-900">
                                            {page.status === "gagal" && !page.inputError && (
                                                <>
                                                    <button type="button" disabled={controlsDisabled} onClick={() => void readPages([page])} className="rounded-lg border border-emerald-200 bg-white px-3 py-2 font-semibold transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-40">Coba lagi halaman {index + 1}</button>
                                                    <button type="button" disabled={controlsDisabled} onClick={() => updatePage(page.id, { status: "transkripsi" })} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-medium transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-40">Isi transkripsi sendiri untuk halaman {index + 1}</button>
                                                </>
                                            )}
                                            <label className="mt-1 block w-full space-y-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 font-medium text-slate-600">
                                                Ganti foto halaman {index + 1}
                                                <input type="file" accept="image/png,image/jpeg,image/webp" disabled={controlsDisabled} className="block w-full min-w-0 text-xs file:mr-2 file:rounded-lg file:border file:border-emerald-200 file:bg-white file:px-2 file:py-1 file:text-emerald-800 disabled:opacity-50"
                                                    onChange={(event) => {
                                                        const file = event.currentTarget.files?.[0];
                                                        event.currentTarget.value = "";
                                                        if (file) void replacePage(page, file);
                                                    }} />
                                            </label>
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {pages.some((page) => page.status === "menunggu") && !reading && (
                        <button type="button" disabled={controlsDisabled} onClick={() => void readPages(pages.filter((page) => page.status === "menunggu"))} className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-40">Lanjutkan OCR</button>
                    )}
                    {partial && !reading && ready > 0 && (
                        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-relaxed text-amber-900">Analisis parsial akan melewati halaman tanpa teks. Teks dari dua sisi halaman yang hilang akan dinilai terpisah.</p>
                    )}
                    <div className="space-y-3 border-t border-emerald-200/70 pt-4">
                        <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-600"><Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />Periksa hasil OCR dan susunan halaman. Analisis menggunakan teks terakhir yang Anda sunting.</p>
                        <button type="button" disabled={controlsDisabled || !ready || loginRequired} onClick={analyze} className="w-full rounded-2xl border border-emerald-700 bg-gradient-to-r from-emerald-900 to-emerald-700 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition enabled:hover:from-emerald-950 enabled:hover:to-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/25 disabled:cursor-not-allowed disabled:border-emerald-200 disabled:from-emerald-100 disabled:to-emerald-100 disabled:text-emerald-800/50 disabled:shadow-none">
                            {partial ? "Analisis halaman tersedia (parsial)" : "Analisis semua halaman"}
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
