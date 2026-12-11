"use client";

import { useEffect, useState, useRef } from "react";
import {
    FileText,
    Image as ImageIcon,
    AlertCircle,
    UploadCloud,
    CheckCircle2,
    X,
    Edit3,
    ScanText,
    Images,
    Info
} from "lucide-react";
import { getApiConnectionMessage } from "@/lib/apiClient";
import AIAnalysisIcon from "@/components/shared/AIAnalysisIcon";
import CameraCapture from "@/components/detector/CameraCapture";
import MultiImageOcrForm from "@/components/detector/MultiImageOcrForm";
import { isOcrImageType, OCR_MAX_BYTES, prepareCameraPhotoForOcr } from "@/lib/cameraImageHelper";
import type { InputSourceType, OCRResponse } from "@/types/detector";
import { DOCUMENT_SEGMENT_WORD_LIMIT, documentWordCount, type DocumentPage } from "@/types/document-analysis";

interface NewsInputFormProps {
    loading: boolean;
    ocrLoading: boolean;
    ocrError?: string | null;
    blocked: boolean;
    loginRequired: boolean;
    onRequireLogin: () => void;
    onAnalyze: (text: string, source: InputSourceType, imageUrl?: string | null, forceDocument?: boolean) => Promise<void>;
    onAnalyzePages?: (pages: DocumentPage[]) => Promise<void>;
    onExtractImage: (file: File, signal?: AbortSignal, onFailure?: (message: string) => void) => Promise<OCRResponse | null>;
}

export default function NewsInputForm({ loading, ocrLoading, ocrError, blocked, loginRequired, onRequireLogin, onAnalyze, onAnalyzePages, onExtractImage }: NewsInputFormProps) {
    const [activeTab, setActiveTab] = useState<"text" | "image" | "pages">("text");
    const [inputText, setInputText] = useState("");
    const [forceDocument, setForceDocument] = useState(false);

    // State untuk OCR
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [imageOperation, setImageOperation] = useState<"prepare" | "ocr" | null>(null);
    const [ocrText, setOcrText] = useState("");
    const [localOCRError, setLocalOCRError] = useState<string | null>(null);
    const [ocrAccepted, setOCRAccepted] = useState(false);
    const [ocrFailed, setOCRFailed] = useState(false);
    const [serverImageUrl, setServerImageUrl] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const ocrGenerationRef = useRef(0);
    const ocrAbortRef = useRef<AbortController | null>(null);
    const ocrBusyRef = useRef(false);
    const preparingPhotoRef = useRef(false);
    const submitBusyRef = useRef(false);
    const previewUrlRef = useRef<string | null>(null);
    const readingImage = imageOperation !== null || ocrLoading;
    const imageError = localOCRError || (imageFile && ocrFailed ? ocrError : null) ||
        (ocrFailed ? "Gagal membaca gambar. Coba unggah ulang gambar yang lebih jelas." : null);

    useEffect(() => () => {
        ocrGenerationRef.current++;
        ocrAbortRef.current?.abort();
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    }, []);

    useEffect(() => {
        if ((blocked || loginRequired || loading) && preparingPhotoRef.current) {
            ocrAbortRef.current?.abort();
        }
    }, [blocked, loginRequired, loading]);

    const clearImage = () => {
        ocrGenerationRef.current++;
        ocrAbortRef.current?.abort();
        ocrAbortRef.current = null;
        ocrBusyRef.current = false;
        preparingPhotoRef.current = false;
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
        setImageFile(null);
        setImagePreview(null);
        setOcrText("");
        setLocalOCRError(null);
        setImageOperation(null);
        setOCRAccepted(false);
        setOCRFailed(false);
        setServerImageUrl(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const selectTab = (tab: typeof activeTab) => {
        if (tab !== "image" && preparingPhotoRef.current) clearImage();
        setActiveTab(tab);
    };

    // Kata kunci Guardrail Politik Indonesia
    const politicalKeywords = ["kpu", "dpr", "mpr", "presiden", "pemilu", "pilpres", "korupsi", "partai", "mk", "bansos", "menteri", "pemerintah", "bawaslu", "suara", "rekapitulasi"];
    const currentText = activeTab === "text" ? inputText : ocrText;
    const isLongText = documentWordCount(currentText) > DOCUMENT_SEGMENT_WORD_LIMIT;
    const usesDocumentAnalysis = Boolean(onAnalyzePages) && (isLongText || forceDocument);
    const isPoliticalDetected = politicalKeywords.some(kw => currentText.toLowerCase().includes(kw));

    const handleImageSelect = async (file: File, source: "upload" | "camera" = "upload") => {
        if (blocked || loading || ocrBusyRef.current || (source === "camera" && ocrLoading)) return;
        if (loginRequired) {
            onRequireLogin();
            return;
        }

        setLocalOCRError(null);
        setOcrText("");
        setOCRAccepted(false);
        setOCRFailed(false);
        setServerImageUrl(null);
        if (source === "upload" && !isOcrImageType(file.type)) {
            setLocalOCRError("Format gambar tidak didukung. Gunakan PNG, JPG, atau WEBP.");
            return;
        }
        if (source === "upload" && file.size > OCR_MAX_BYTES) {
            setLocalOCRError("Ukuran gambar terlalu besar. Batas unggahan adalah 10 MB.");
            return;
        }
        if (file.size === 0) {
            setLocalOCRError("Berkas gambar kosong. Pilih gambar lain.");
            return;
        }
        const generation = ++ocrGenerationRef.current;
        const controller = new AbortController();
        ocrAbortRef.current = controller;
        ocrBusyRef.current = true;
        preparingPhotoRef.current = source === "camera";
        setImageOperation(source === "camera" ? "prepare" : "ocr");

        try {
            const selectedFile = source === "camera" ? await prepareCameraPhotoForOcr(file, controller.signal) : file;
            if (generation !== ocrGenerationRef.current || controller.signal.aborted) return;
            const preview = URL.createObjectURL(selectedFile);
            if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = preview;
            setImageFile(selectedFile);
            setImagePreview(preview);
            preparingPhotoRef.current = false;
            setImageOperation("ocr");

            const res = await onExtractImage(selectedFile, controller.signal);
            if (generation !== ocrGenerationRef.current || controller.signal.aborted) return;
            if (!res) {
                setOCRFailed(true);
                return;
            }
            if (res.status !== "success" || res.data?.dapat_dinilai !== true ||
                typeof res.data.extracted_text !== "string" || !res.data.extracted_text.trim()) {
                const reason = res.data?.reason || (res.status !== "success" ? res.message : null);
                setLocalOCRError(typeof reason === "string" && reason
                    ? reason
                    : "Hasil OCR belum layak dianalisis. Unggah gambar dengan teks yang lebih jelas.");
                return;
            }
            setOcrText(res.data.extracted_text);
            setOCRAccepted(true);
            const imageUrl = res.data.image_url;
            setServerImageUrl(typeof imageUrl === "string" &&
                (/^https?:\/\//i.test(imageUrl) || (imageUrl.startsWith("/") && !imageUrl.startsWith("//")))
                ? imageUrl : null);
        } catch (err: unknown) {
            if (generation !== ocrGenerationRef.current || controller.signal.aborted) return;
            setOcrText("");
            if (preparingPhotoRef.current) {
                setLocalOCRError(err instanceof Error ? err.message : "Foto tidak dapat disiapkan. Coba ambil ulang.");
                return;
            }
            const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
            const errMsg = getApiConnectionMessage(err) ?? (
                typeof detail === "string" && detail
                    ? detail
                    : "Gagal membaca gambar. Pastikan gambar jelas dan memenuhi ketentuan."
            );
            setLocalOCRError(errMsg);
        } finally {
            if (generation === ocrGenerationRef.current) {
                ocrBusyRef.current = false;
                ocrAbortRef.current = null;
                preparingPhotoRef.current = false;
                setImageOperation(null);
            }
        }
    };

    const handleSubmit = async () => {
        if (activeTab === "pages" || blocked || loading || readingImage || submitBusyRef.current) return;
        if (loginRequired) {
            onRequireLogin();
            return;
        }
        if (activeTab === "image" && (!ocrAccepted || imageError)) return;
        const textToSend = activeTab === "text" ? inputText : ocrText;
        if (textToSend.trim().length < 30) {
            alert("Masukkan naskah minimal 30 karakter. Kelayakan teks akan diperiksa sebelum analisis.");
            return;
        }

        // Teruskan teks yang sudah disunting bersama tipe sumber yang tepat
        const source: InputSourceType = activeTab === "image" ? "IMAGE" : "TEXT";
        submitBusyRef.current = true;
        try {
            const imageUrl = source === "IMAGE" ? serverImageUrl : null;
            if (usesDocumentAnalysis) await onAnalyze(textToSend, source, imageUrl, true);
            else await onAnalyze(textToSend.trim(), source, imageUrl);
        } finally {
            submitBusyRef.current = false;
        }
    };

    const analyzeDisabled =
        loading || blocked || readingImage ||
        (!loginRequired && (
            currentText.trim().length < 30 ||
            (activeTab === "image" && (!ocrAccepted || Boolean(imageError)))
        ));

    // Petunjuk spesifik mengapa tombol Analisis belum aktif
    const remainingChars = Math.max(0, 30 - currentText.trim().length);
    let analyzeHint = "Naskah siap dianalisis. Periksa kembali sebelum menekan tombol.";
    if (loginRequired) {
        analyzeHint = "Masuk ke akun Anda untuk mulai menganalisis.";
    } else if (blocked) {
        analyzeHint = "Analisis sedang tidak tersedia untuk akun ini.";
    } else if (loading) {
        analyzeHint = "Naskah sedang diproses. Mohon tunggu.";
    } else if (imageOperation === "prepare") {
        analyzeHint = "Menyiapkan foto.";
    } else if (readingImage) {
        analyzeHint = "Menunggu OCR selesai membaca gambar.";
    } else if (activeTab === "image" && !imagePreview) {
        analyzeHint = "Tambahkan gambar terlebih dahulu.";
    } else if (activeTab === "image" && (!ocrAccepted || imageError)) {
        analyzeHint = "Teks gambar belum dapat dipakai. Unggah gambar yang lebih jelas.";
    } else if (remainingChars > 0) {
        analyzeHint = `Tambahkan ${remainingChars} karakter lagi agar naskah dapat dianalisis.`;
    } else if (usesDocumentAnalysis) {
        analyzeHint = "Hasil ditampilkan per segmen, dengan cakupan analisis untuk naskah Anda.";
    }

    return (
        <section className="relative flex min-h-0 sm:min-h-[490px] min-w-0 flex-col overflow-hidden rounded-3xl border border-emerald-200/70 bg-gradient-to-br from-emerald-50 via-dashboard-sheet to-slate-50 font-sans shadow-[0_12px_36px_rgba(6,78,59,0.07)]">

            {/* HEADER PANEL */}
            <header className="flex items-center gap-3 bg-gradient-to-r from-emerald-950 to-emerald-800 px-4 py-3.5 text-white sm:px-6 sm:py-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-emerald-100 ring-1 ring-white/15">
                    <FileText className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                    <h2 className="text-base font-semibold tracking-tight">Tambahkan berita Anda</h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-emerald-100/90">
                        Pilih teks atau gambar, lalu periksa naskah sebelum dianalisis.
                    </p>
                </div>
            </header>

            <div className="flex flex-1 flex-col justify-between p-4 sm:p-6">
                <div>

                    {/* 1. TAB SELEKSI: TEKS LANGSUNG VS UPLOAD GAMBAR */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-emerald-200/60 pb-4">
                        <div role="tablist" className="flex w-full sm:w-auto flex-wrap gap-1.5 rounded-2xl border border-emerald-200/60 bg-emerald-100/50 p-1">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "text"}
                                onClick={() => selectTab("text")}
                                className={`flex flex-1 sm:flex-none items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 sm:px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${activeTab === "text"
                                    ? "bg-emerald-900 text-white shadow-sm"
                                    : "text-emerald-900/70 hover:bg-white/70 hover:text-emerald-950"
                                    }`}
                            >
                                <FileText className="h-3.5 w-3.5 shrink-0" />
                                Teks Langsung
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "image"}
                                onClick={() => selectTab("image")}
                                className={`flex flex-1 sm:flex-none items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 sm:px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${activeTab === "image"
                                    ? "bg-emerald-900 text-white shadow-sm"
                                    : "text-emerald-900/70 hover:bg-white/70 hover:text-emerald-950"
                                    }`}
                            >
                                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                Unggah Gambar (OCR)
                            </button>
                            {onAnalyzePages && (
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === "pages"}
                                    onClick={() => selectTab("pages")}
                                    className={`flex flex-1 sm:flex-none items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 sm:px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${activeTab === "pages"
                                        ? "bg-emerald-900 text-white shadow-sm"
                                        : "text-emerald-900/70 hover:bg-white/70 hover:text-emerald-950"
                                        }`}
                                >
                                    <Images className="h-3.5 w-3.5 shrink-0" />
                                    Beberapa Gambar (OCR)
                                </button>
                            )}
                        </div>

                        {/* Indikator Domain Guardrail Politik */}
                        {activeTab !== "pages" && <div className="flex items-center gap-1.5 text-xs font-medium">
                            {isPoliticalDetected ? (
                                <span className="flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-300/70 bg-emerald-100 px-2.5 py-1 text-emerald-800">
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Kata kunci politik terdeteksi
                                </span>
                            ) : (
                                <span className="flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 bg-white/80 px-2.5 py-1 text-slate-500">
                                    <AlertCircle className="h-3.5 w-3.5" /> Topik belum terdeteksi
                                </span>
                            )}
                        </div>}
                    </div>

                    {/* 2. AREA MASUKAN SESUAI TAB */}
                    <div className="mt-4 space-y-4">

                        {/* TAB A: INPUT TEKS BERITA */}
                        {activeTab === "text" && (
                            <div className="space-y-3">
                                <textarea
                                    rows={8}
                                    value={inputText}
                                    onChange={(e) => setInputText(e.target.value)}
                                    placeholder="Tempelkan teks artikel atau kutipan pernyataan berita di sini (minimal 30 karakter)..."
                                    className="w-full resize-none rounded-2xl border border-emerald-200 bg-white p-4 text-xs leading-relaxed text-slate-800 shadow-sm transition placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 sm:text-sm"
                                />

                                <div className="flex flex-wrap items-center justify-between gap-1 px-1 text-[11px] text-slate-500">
                                    <span className={inputText.trim().length >= 30 ? "font-semibold text-emerald-700" : ""}>
                                        {inputText.trim().length} karakter (min. 30)
                                    </span>
                                    <span>Model: IndoBERT Base P1 • 124,5 juta parameter</span>
                                </div>
                            </div>
                        )}

                        {/* TAB B: UPLOAD GAMBAR DENGAN HUMAN-IN-THE-LOOP EDITOR */}
                        {activeTab === "image" && (
                            <div className="space-y-3">
                                {!imagePreview ? (
                                    <div className="space-y-3">
                                        {/* Pilihan utama: unggah */}
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => {
                                                if (blocked || loading || readingImage) return;
                                                if (loginRequired) onRequireLogin();
                                                else fileInputRef.current?.click();
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key !== "Enter" && e.key !== " ") return;
                                                e.preventDefault();
                                                if (blocked || loading || readingImage) return;
                                                if (loginRequired) onRequireLogin();
                                                else fileInputRef.current?.click();
                                            }}
                                            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400/60 bg-white/80 p-5 sm:p-7 text-center transition hover:border-emerald-500 hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/20"
                                        >
                                            <input
                                                ref={fileInputRef}
                                                type="file"
                                                accept="image/png, image/jpeg, image/webp"
                                                className="hidden"
                                                onChange={async (e) => {
                                                    const file = e.target.files?.[0];
                                                    e.target.value = "";
                                                    if (file) await handleImageSelect(file);
                                                }}
                                            />
                                            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-900/15">
                                                <UploadCloud className="h-6 w-6" />
                                            </div>
                                            <p className="text-sm font-bold text-emerald-950">Unggah tangkapan layar berita</p>
                                            <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-slate-500">
                                                PNG, JPG, atau WEBP, maks. 10 MB. Cocok untuk Twitter/X, WhatsApp, dan Facebook.
                                            </p>
                                        </div>

                                        <CameraCapture
                                            disabled={blocked || loading || readingImage}
                                            loginRequired={loginRequired}
                                            onRequireLogin={onRequireLogin}
                                            onUsePhoto={(file) => handleImageSelect(file, "camera")}
                                        />
                                        {imageOperation === "prepare" && (
                                            <div role="status" className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-white p-4 text-emerald-950 shadow-sm">
                                                <AIAnalysisIcon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 motion-safe:animate-pulse" />
                                                <div>
                                                    <p className="text-sm font-semibold">Menyiapkan foto kamera</p>
                                                    <p className="mt-1 text-xs leading-relaxed text-slate-600">Foto sedang disiapkan sebelum dikirim untuk pembacaan teks.</p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    /* HUMAN-IN-THE-LOOP TEXT CORRECTION BOX */
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-white/80 p-2.5">
                                            <div className="flex items-center gap-2 truncate">
                                                <ImageIcon className="h-4 w-4 shrink-0 text-emerald-600" />
                                                <span className="truncate text-xs font-semibold text-slate-700">{imageFile?.name}</span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={clearImage}
                                                disabled={blocked || loading}
                                                className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-500 disabled:opacity-40"
                                                title="Ganti gambar"
                                                aria-label="Ganti gambar"
                                            >
                                                <X className="h-4 w-4" />
                                            </button>
                                        </div>

                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={imagePreview} alt="Pratinjau gambar yang diunggah" className="max-h-48 w-full rounded-xl border border-emerald-200 bg-white object-contain" />

                                        <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
                                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-100 px-4 py-3">
                                                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
                                                    <ScanText aria-hidden="true" className="h-4 w-4 text-emerald-700" />
                                                    <span>Ekstraksi teks gambar</span>
                                                </div>
                                                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-emerald-800">PaddleOCR</span>
                                            </div>

                                            {readingImage && (
                                                <div role="status" className="space-y-4 bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/50 p-4 sm:p-5">
                                                    <style>{`
                                                        @keyframes veridix-ocr-ai-scan {
                                                            0%, 10% { transform: translateY(-110%); opacity: 0; }
                                                            25%, 75% { opacity: .8; }
                                                            90%, 100% { transform: translateY(310%); opacity: 0; }
                                                        }
                                                        @media (prefers-reduced-motion: no-preference) {
                                                            .veridix-ocr-ai-scan { animation: veridix-ocr-ai-scan 2.2s ease-in-out infinite; }
                                                        }
                                                    `}</style>
                                                    <div className="flex items-center gap-3 sm:gap-4">
                                                        <span aria-hidden="true" className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-emerald-200 bg-white text-emerald-700 shadow-sm">
                                                            <AIAnalysisIcon className="h-9 w-9 motion-safe:animate-pulse" />
                                                            <span className="veridix-ocr-ai-scan pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-transparent via-emerald-400/50 to-transparent opacity-0" />
                                                        </span>
                                                        <div className="min-w-0">
                                                            <p className="text-sm font-semibold text-slate-900">PaddleOCR sedang membaca gambar</p>
                                                            <p className="mt-1 text-xs leading-relaxed text-slate-600">Tunggu hasil pembacaan. Editor akan tersedia setelah teks berhasil diekstrak.</p>
                                                        </div>
                                                    </div>

                                                    <div aria-hidden="true" className="space-y-2 rounded-xl border border-slate-100 bg-white/90 p-3.5 motion-safe:animate-pulse">
                                                        <div className="h-2 w-4/5 rounded-full bg-slate-200" />
                                                        <div className="h-2 w-full rounded-full bg-slate-100" />
                                                        <div className="h-2 w-3/5 rounded-full bg-emerald-100" />
                                                    </div>

                                                    <ol aria-label="Alur pembacaan gambar" className="grid gap-2 text-[11px] lg:grid-cols-3">
                                                        <li className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-white px-3 py-2.5 text-emerald-800">
                                                            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                                                            <span>Gambar dipilih</span>
                                                        </li>
                                                        <li aria-current="step" className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-100/70 px-3 py-2.5 font-semibold text-emerald-950">
                                                            <AIAnalysisIcon className="h-4 w-4 shrink-0 motion-safe:animate-pulse" />
                                                            <span>Pembacaan berlangsung</span>
                                                        </li>
                                                        <li className="flex items-center gap-2 rounded-xl border border-slate-100 bg-white px-3 py-2.5 text-slate-500">
                                                            <Edit3 aria-hidden="true" className="h-4 w-4 shrink-0" />
                                                            <span>Berikutnya: periksa teks</span>
                                                        </li>
                                                    </ol>
                                                    <p className="text-[11px] leading-relaxed text-slate-500">Lama proses dapat berbeda sesuai gambar dan kondisi layanan. Analisis berita dimulai setelah Anda memeriksa teks.</p>
                                                </div>
                                            )}

                                            <div hidden={readingImage} aria-busy={readingImage} className="space-y-2 p-4">
                                                <label htmlFor="ocr-text-editor" className="flex items-center gap-2 text-xs font-semibold text-emerald-950">
                                                    <Edit3 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
                                                    Periksa hasil OCR
                                                </label>
                                                <p id="ocr-editor-hint" className="text-xs leading-relaxed text-slate-600">Periksa dan sunting teks yang terbaca, terutama nama tokoh atau angka, sebelum dianalisis.</p>
                                                <textarea
                                                    id="ocr-text-editor"
                                                    aria-describedby="ocr-editor-hint"
                                                    rows={5}
                                                    value={ocrText}
                                                    onChange={(e) => setOcrText(e.target.value)}
                                                    placeholder="Hasil teks akan muncul di sini..."
                                                    disabled={readingImage || !ocrAccepted || loading || blocked}
                                                    className="w-full resize-none rounded-xl border border-emerald-200 bg-white p-3 text-xs leading-relaxed text-slate-800 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 disabled:bg-slate-50"
                                                />
                                            </div>

                                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-[11px] text-slate-500">
                                                <span>{!readingImage && ocrAccepted ? `${ocrText.trim().length} karakter (min. 30)` : "Teks belum tersedia"}</span>
                                                {imageFile && <span className="break-words">{imageFile.type.replace("image/", "").toUpperCase()} · {(imageFile.size / 1024).toLocaleString("id-ID", { maximumFractionDigits: 1 })} KiB</span>}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {onAnalyzePages && (
                            <div hidden={activeTab !== "pages"}>
                                <MultiImageOcrForm
                                    active={activeTab === "pages" && !blocked}
                                    disabled={blocked || loading}
                                    ocrLoading={ocrLoading}
                                    loginRequired={loginRequired}
                                    onRequireLogin={onRequireLogin}
                                    onExtractImage={onExtractImage}
                                    onAnalyzePages={onAnalyzePages}
                                />
                            </div>
                        )}
                    </div>
                    {activeTab === "image" && imageError && (
                        <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                            <div className="flex items-start gap-2">
                                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                                <div className="space-y-1">
                                    <p className="font-bold">Gambar belum dapat diproses</p>
                                    <span role="alert">{imageError}</span>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2 pl-6">
                                {imageFile && ocrFailed && (
                                    <button type="button" disabled={blocked || loading || readingImage}
                                        onClick={() => handleImageSelect(imageFile)}
                                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-semibold disabled:opacity-50">
                                        Coba lagi
                                    </button>
                                )}
                                <button type="button" disabled={blocked || loading || readingImage}
                                    onClick={() => { clearImage(); fileInputRef.current?.click(); }}
                                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-semibold disabled:opacity-50">
                                    Pilih gambar lain
                                </button>
                            </div>
                        </div>
                    )}
                    {onAnalyzePages && activeTab !== "pages" && !isLongText && !loginRequired && remainingChars === 0 && (
                        <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-xs text-emerald-950">
                            <input type="checkbox" checked={forceDocument} disabled={blocked || loading} onChange={(event) => setForceDocument(event.currentTarget.checked)} />
                            Analisis per segmen (uji coba)
                        </label>
                    )}
                </div>

                {/* 3. TOMBOL EKSEKUSI PIPELINE */}
                {activeTab !== "pages" && <div className="mt-5 flex flex-col gap-4 border-t border-emerald-200/60 pt-5 sm:flex-row sm:items-center sm:justify-between">
                    <p
                        aria-live="polite"
                        className={`flex min-w-0 flex-1 items-start gap-2 text-xs leading-relaxed ${analyzeDisabled && !loading ? "text-amber-800" : "text-slate-600"}`}
                    >
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{analyzeHint}</span>
                    </p>

                    <button
                        type="button"
                        onClick={handleSubmit}
                        disabled={analyzeDisabled}
                        aria-busy={loading}
                        className={`inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-3 whitespace-nowrap rounded-2xl border border-emerald-400/20 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/15 transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/30 sm:w-auto ${loading
                            ? "cursor-wait bg-emerald-950"
                            : "bg-gradient-to-r from-emerald-900 to-emerald-700 enabled:hover:from-emerald-950 enabled:hover:to-emerald-800 disabled:cursor-not-allowed disabled:border-emerald-200 disabled:from-emerald-100 disabled:to-emerald-100 disabled:text-emerald-800/50 disabled:shadow-none"
                            }`}
                    >
                        <span
                            aria-hidden="true"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10"
                        >
                            <AIAnalysisIcon
                                className={`h-6 w-6 ${loading ? "text-emerald-200 motion-safe:animate-pulse" : "text-current"}`}
                            />
                        </span>

                        <span>
                            {loading
                                ? "Memproses naskah..."
                                : loginRequired
                                    ? "Masuk untuk Analisis"
                                    : usesDocumentAnalysis ? "Analisis per segmen" : "Analisis Sekarang"}
                        </span>
                    </button>
                </div>}
            </div>
        </section>
    );
}
