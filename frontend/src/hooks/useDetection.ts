import { useEffect, useState, useRef } from "react";
import { isCancel } from "axios";
import { apiClient, getApiConnectionMessage } from "@/lib/apiClient";
import { isUsableDetectionResponse, isUsableExplanationResponse, isUsableOCRResponse, persistentImageUrl } from "@/types/detector";
import type { DetectionRequestPayload, DetectionResult, ExplanationData, OCRResponse, InputSourceType } from "@/types/detector";
import { isUsableDocumentResult } from "@/types/document-analysis";
import type { DocumentAnalysisRequest, DocumentAnalysisResult, DocumentSegment } from "@/types/document-analysis";

// Proses yang bisa lebih lama memakai batas waktu sendiri.
const CLAIM_TIMEOUT_MS = 180000;
const OCR_TIMEOUT_MS = 180000;
const MODEL_JOB_REQUEST_TIMEOUT_MS = 15000;
const MODEL_JOB_POLL_MS = 3000;
const MODEL_JOB_WAIT_MS = 8 * 60000;
const MAX_POLL_FAILURES = 3;

type AnalysisMode = "claim" | "document";

class ModelJobError extends Error {
    constructor(message: string, readonly status?: number) {
        super(message);
    }
}

function responseDetails(error: unknown) {
    if (error instanceof ModelJobError) return { status: error.status, message: error.message };
    const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response;
    const detail = response?.data?.detail;
    const message = Array.isArray(detail)
        ? detail.map(item => typeof item === "string" ? item : item?.msg)
            .filter((item): item is string => typeof item === "string" && Boolean(item)).join(", ")
        : typeof detail === "string" ? detail : null;
    return { status: response?.status, message };
}

function waitForModelPoll(signal: AbortSignal) {
    return new Promise<void>(resolve => {
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const timer = setTimeout(finish, MODEL_JOB_POLL_MS);
        signal.addEventListener("abort", finish, { once: true });
        if (signal.aborted) finish();
    });
}

async function runModelJob(url: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const config = { signal, timeout: MODEL_JOB_REQUEST_TIMEOUT_MS };
    const started = await apiClient.post<{ job_id?: unknown }>(url, body, {
        ...config, params: { background: true },
    });
    if (started.status !== 202) return started.data;

    const jobId = started.data?.job_id;
    if (typeof jobId !== "string" || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(jobId)) {
        throw new ModelJobError("ID pekerjaan dari server tidak valid.");
    }
    const deadline = Date.now() + MODEL_JOB_WAIT_MS;
    let pollFailures = 0;
    while (!signal.aborted && Date.now() < deadline) {
        await waitForModelPoll(signal);
        if (signal.aborted) return null;
        let data: { job_id?: unknown; status?: unknown; error_status?: unknown; message?: unknown; result?: unknown };
        try {
            ({ data } = await apiClient.get(`/api/v1/detect/jobs/${jobId}`, config));
        } catch (error: unknown) {
            const { status } = responseDetails(error);
            const connectionInterrupted = status === 502 || status === 503 || status === 504 ||
                getApiConnectionMessage(error) !== null;
            if (signal.aborted || !connectionInterrupted) throw error;
            pollFailures++;
            if (pollFailures >= MAX_POLL_FAILURES) throw error;
            continue;
        }
        pollFailures = 0;
        if (data?.job_id !== jobId) throw new ModelJobError("Status pekerjaan dari server tidak cocok.");
        if (data.status === "completed") return data.result;
        if (data.status === "failed") {
            throw new ModelJobError(
                typeof data.message === "string" && data.message.trim() ? data.message : "Pekerjaan gagal diproses.",
                typeof data.error_status === "number" ? data.error_status : undefined,
            );
        }
        if (data.status !== "queued" && data.status !== "processing") {
            throw new ModelJobError("Status pekerjaan dari server tidak valid.");
        }
    }
    if (signal.aborted) return null;
    throw new ModelJobError("Batas pemantauan habis. Anda dapat mencoba lagi untuk memeriksa pekerjaan.");
}

function ocrErrorMessage(error: unknown): string {
    const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response;
    if (response?.status === 401) return "Sesi login berakhir. Silakan masuk kembali sebelum mengunggah gambar.";
    const detail = response?.data?.detail;
    const reasons = Array.isArray(detail)
        ? detail.map(item => typeof item === "string" ? item : item?.msg)
            .filter((item): item is string => typeof item === "string" && Boolean(item)).join("; ")
        : typeof detail === "string" ? detail : null;
    const connectionMessage = getApiConnectionMessage(error);
    if (connectionMessage) return connectionMessage;
    if (reasons?.trim()) return reasons;
    // Proxy dapat mengembalikan HTML atau respons kosong ketika layanan terputus.
    switch (response?.status) {
        case 413:
            return "Ukuran gambar melebihi batas unggahan. Pilih gambar berukuran maksimal 10 MB.";
        case 422:
            return "Gambar belum memenuhi syarat pembacaan. Periksa berkas dan gunakan gambar dengan teks yang lebih jelas.";
        case 500:
            return "Gambar belum dapat diproses karena gangguan layanan. Silakan coba lagi.";
        case 502:
            return "Koneksi ke layanan pembacaan gambar terputus. Silakan coba lagi.";
        case 503:
            return "Layanan pembacaan gambar sedang tidak tersedia. Silakan coba lagi nanti.";
        case 504:
            return "Pembacaan gambar melewati batas waktu layanan. Silakan coba lagi.";
        default:
            return "Gagal memproses gambar OCR. Silakan coba lagi.";
    }
}

export function useDetection(ownerId?: string | null) {
    const [loading, setLoading] = useState<boolean>(false);
    const [result, setResult] = useState<DetectionResult | null>(null);
    const [documentResult, setDocumentResult] = useState<DocumentAnalysisResult | null>(null);
    const [analysisContext, setAnalysisContext] = useState<{ mode: AnalysisMode; ownerId: typeof ownerId } | null>(null);
    const [error, setError] = useState<string | null>(null);

    // State khusus OCR agar tidak mengganggu state deteksi model
    const [ocrLoading, setOcrLoading] = useState<boolean>(false);
    const [ocrError, setOcrError] = useState<string | null>(null);

    // State penjelasan LIME dipisah dari klasifikasi
    const [limeLoading, setLimeLoading] = useState<boolean>(false);
    const [limeError, setLimeError] = useState<string | null>(null);
    const [documentExplanations, setDocumentExplanations] = useState<Record<number, ExplanationData>>({});
    const [documentExplanationLoadingFor, setDocumentExplanationLoadingFor] = useState<number | null>(null);
    const [documentExplanationError, setDocumentExplanationError] = useState<{ startChar: number; message: string } | null>(null);
    const activeIdRef = useRef<string | null>(null); // ID hasil yang sedang tampil
    const activeDocumentRef = useRef<DocumentAnalysisResult | null>(null);
    const detectGenRef = useRef(0);          // nomor generasi permintaan klasifikasi
    const detectAbortRef = useRef<AbortController | null>(null);
    const limeBusyRef = useRef(false);       // cegah permintaan LIME ganda
    const limeAbortRef = useRef<AbortController | null>(null);
    const ocrGenRef = useRef(0);
    const ocrAbortRef = useRef<AbortController | null>(null);

    useEffect(() => () => {
        detectGenRef.current++;
        detectAbortRef.current?.abort();
        activeIdRef.current = null;
        activeDocumentRef.current = null;
        limeAbortRef.current?.abort();
        limeAbortRef.current = null;
        ocrGenRef.current++;
        ocrAbortRef.current?.abort();
    }, []);

    const clearExplanations = () => {
        limeAbortRef.current?.abort();
        limeAbortRef.current = null;
        limeBusyRef.current = false;
        setLimeLoading(false);
        setLimeError(null);
        setDocumentExplanations({});
        setDocumentExplanationLoadingFor(null);
        setDocumentExplanationError(null);
    };

    const beginAnalysis = (mode: AnalysisMode) => {
        const gen = ++detectGenRef.current;
        detectAbortRef.current?.abort();
        const controller = new AbortController();
        detectAbortRef.current = controller;
        clearExplanations();
        setAnalysisContext({ mode, ownerId });
        setLoading(true);
        setError(null);
        setResult(null);
        setDocumentResult(null);
        activeIdRef.current = null;
        activeDocumentRef.current = null;
        return { gen, controller };
    };

    const finishAnalysis = (gen: number) => {
        if (gen === detectGenRef.current) {
            detectAbortRef.current = null;
            setLoading(false);
        }
    };

    // 1. Deteksi klaim dengan riwayat dan penjelasan opsional.
    const detectText = async (
        text: string,
        inputType: InputSourceType = "TEXT",
        imageUrl?: string | null
    ) => {
        const { gen, controller } = beginAnalysis("claim");
        try {
            const payload: DetectionRequestPayload = {
                text,
                input_type: inputType,
                image_url: inputType === "IMAGE" ? persistentImageUrl(imageUrl) : null,
            };
            const response = await apiClient.post<unknown>("/api/v1/detect/text", payload, {
                signal: controller.signal,
                timeout: CLAIM_TIMEOUT_MS,
            });
            if (gen !== detectGenRef.current) return null;
            if (!isUsableDetectionResponse(response.data)) {
                setError("Format data respons deteksi tidak valid.");
                return null;
            }
            activeIdRef.current = response.data.status === "success" ? response.data.data.id : null;
            setResult(response.data);
            return response.data;
        } catch (err: unknown) {
            if (gen !== detectGenRef.current || isCancel(err)) return null;
            const { status, message } = responseDetails(err);
            setError(getApiConnectionMessage(err) ?? (message || (status === 422
                ? "Masukan tidak valid."
                : "Gagal mendeteksi teks. Pastikan backend aktif.")));
            return null;
        } finally {
            finishAnalysis(gen);
        }
    };

    const detectDocument = async (payload: DocumentAnalysisRequest) => {
        const { gen, controller } = beginAnalysis("document");
        try {
            const data = await runModelJob("/api/v1/detect/document", payload, controller.signal);
            if (gen !== detectGenRef.current) return null;
            if (!isUsableDocumentResult(data, payload)) {
                setError("Cakupan analisis tidak dapat dikonfirmasi karena respons server tidak sesuai dengan naskah yang dikirim.");
                return null;
            }
            activeDocumentRef.current = data;
            setDocumentResult(data);
            return data;
        } catch (err: unknown) {
            if (gen !== detectGenRef.current || isCancel(err)) return null;
            const { status, message } = responseDetails(err);
            setError(status === 401 ? "Sesi login berakhir. Silakan masuk kembali untuk menganalisis naskah."
                : getApiConnectionMessage(err) ?? (message || "Analisis naskah gagal. Silakan coba lagi."));
            return null;
        } finally {
            finishAnalysis(gen);
        }
    };

    const visibleAnalysis = analysisContext !== null && analysisContext.ownerId === ownerId;

    // 2. Permintaan penjelasan LIME untuk hasil yang sedang tampil (tidak membuat riwayat baru)
    const requestExplanation = async () => {
        const id = activeIdRef.current;
        const gen = detectGenRef.current;
        if (!visibleAnalysis || !id || limeBusyRef.current) return;
        const controller = new AbortController();
        limeAbortRef.current = controller;
        const isCurrent = () => gen === detectGenRef.current &&
            activeIdRef.current === id && limeAbortRef.current === controller;
        limeBusyRef.current = true;
        setLimeLoading(true);
        setLimeError(null);
        try {
            const data = await runModelJob(`/api/v1/detect/${id}/explain`, null, controller.signal);
            // ID saja tidak cukup bila konteks direset lalu ID yang sama muncul lagi.
            if (!isCurrent() || controller.signal.aborted) return;
            if (!isUsableExplanationResponse(data)) {
                setLimeError("Respons penjelasan tidak valid. Hasil klasifikasi tetap tersedia.");
                return;
            }
            setResult((prev) =>
                gen === detectGenRef.current && activeIdRef.current === id && prev && prev.data?.id === id
                    ? { ...prev, data: { ...prev.data, explanation: data.explanation } }
                    : prev
            );
        } catch (err: unknown) {
            if (!isCurrent() || controller.signal.aborted || isCancel(err)) return;
            const { status, message } = responseDetails(err);
            const connectionMessage = getApiConnectionMessage(err);
            setLimeError(
                status === 401 ? "Sesi login berakhir. Masuk kembali untuk meminta penjelasan."
                    : connectionMessage
                    ? `${connectionMessage} Hasil klasifikasi tetap tersedia.`
                    : message
                    ? message
                    : "Penjelasan gagal dibuat. Hasil klasifikasi tetap berlaku."
            );
        } finally {
            if (isCurrent()) {
                limeAbortRef.current = null;
                limeBusyRef.current = false;
                setLimeLoading(false);
            }
        }
    };

    const requestDocumentExplanation = async (segment: DocumentSegment) => {
        const activeDocument = activeDocumentRef.current;
        const { explanation_token: token, text, start_char: startChar, status } = segment;
        if (!visibleAnalysis || !activeDocument || activeDocument !== documentResult ||
            !activeDocument.segments.includes(segment) || (status !== "dinilai" && status !== "ambigu") ||
            !token || documentExplanations[startChar] || limeBusyRef.current) return;

        const gen = detectGenRef.current;
        const controller = new AbortController();
        limeAbortRef.current = controller;
        limeBusyRef.current = true;
        setDocumentExplanationLoadingFor(startChar);
        setDocumentExplanationError(null);
        const isCurrent = () => gen === detectGenRef.current && activeDocumentRef.current === activeDocument &&
            limeAbortRef.current === controller && !controller.signal.aborted;

        try {
            const data = await runModelJob("/api/v1/detect/document/explain", {
                text,
                explanation_token: token,
            }, controller.signal);
            if (!isCurrent()) return;
            if (!isUsableExplanationResponse(data) || data.explanation.teks_dijelaskan !== text ||
                !data.explanation.tokens.every(token => token && typeof token.word === "string" && token.word.trim() &&
                    typeof token.weight === "number" && Number.isFinite(token.weight))) {
                setDocumentExplanationError({ startChar, message: "Respons LIME tidak sesuai dengan segmen ini." });
                return;
            }
            setDocumentExplanations(previous =>
                gen === detectGenRef.current && activeDocumentRef.current === activeDocument
                    ? { ...previous, [startChar]: data.explanation }
                    : previous
            );
        } catch (err: unknown) {
            if (!isCurrent() || isCancel(err)) return;
            const { status, message } = responseDetails(err);
            setDocumentExplanationError({
                startChar,
                message: status === 401 ? "Sesi login berakhir. Masuk kembali untuk meminta penjelasan."
                    : getApiConnectionMessage(err) ?? (message || "Penjelasan segmen gagal dibuat. Silakan coba lagi."),
            });
        } finally {
            if (isCurrent()) {
                limeAbortRef.current = null;
                limeBusyRef.current = false;
                setDocumentExplanationLoadingFor(null);
            }
        }
    };

    const cancelImageExtraction = (clearError = true) => {
        ocrGenRef.current++;
        ocrAbortRef.current?.abort();
        ocrAbortRef.current = null;
        setOcrLoading(false);
        if (clearError) setOcrError(null);
    };

    // Ekstraksi hanya menghasilkan teks editor; verdict tetap melalui detectText.
    const extractTextFromImage = async (
        file: File,
        externalSignal?: AbortSignal,
        onFailure?: (message: string) => void,
    ): Promise<OCRResponse | null> => {
        ocrAbortRef.current?.abort();
        const gen = ++ocrGenRef.current;
        const controller = new AbortController();
        ocrAbortRef.current = controller;
        const cancelFromForm = () => {
            if (gen === ocrGenRef.current) cancelImageExtraction(!onFailure);
            else controller.abort();
        };
        if (externalSignal?.aborted) {
            cancelFromForm();
            return null;
        }
        externalSignal?.addEventListener("abort", cancelFromForm, { once: true });
        setOcrLoading(true);
        if (!onFailure) setOcrError(null);
        const reportFailure = (message: string) => {
            if (onFailure) onFailure(message);
            else setOcrError(message);
        };
        try {
            const formData = new FormData();
            formData.append("file", file);

            const response = await apiClient.post<OCRResponse>("/api/v1/detect/image", formData, {
                headers: { "Content-Type": undefined },
                signal: controller.signal,
                timeout: OCR_TIMEOUT_MS,
            });
            if (gen !== ocrGenRef.current || controller.signal.aborted) return null;
            if (!isUsableOCRResponse(response.data)) {
                const rejected = response.data?.data?.dapat_dinilai === false;
                reportFailure(rejected && typeof response.data?.message === "string"
                    ? response.data.message
                    : "Respons pembacaan gambar tidak valid. Silakan unggah ulang gambar.");
                return null;
            }
            return response.data;
        } catch (error: unknown) {
            if (gen !== ocrGenRef.current || controller.signal.aborted || isCancel(error)) return null;
            reportFailure(ocrErrorMessage(error));
            return null;
        } finally {
            externalSignal?.removeEventListener("abort", cancelFromForm);
            if (gen === ocrGenRef.current) {
                ocrAbortRef.current = null;
                setOcrLoading(false);
            }
        }
    };

    const reset = () => {
        detectGenRef.current++;
        detectAbortRef.current?.abort();
        detectAbortRef.current = null;
        activeIdRef.current = null;
        activeDocumentRef.current = null;
        clearExplanations();
        setResult(null);
        setDocumentResult(null);
        setAnalysisContext(null);
        setError(null);
        setLoading(false);
        cancelImageExtraction();
    };

    return {
        detectText,
        detectDocument,
        extractTextFromImage,
        cancelImageExtraction,
        requestExplanation,
        requestDocumentExplanation,
        reset,
        analysisMode: visibleAnalysis ? analysisContext?.mode ?? null : null,
        loading: visibleAnalysis && loading,
        result: visibleAnalysis ? result : null,
        documentResult: visibleAnalysis ? documentResult : null,
        error: visibleAnalysis ? error : null,
        ocrLoading,
        ocrError,
        limeLoading: visibleAnalysis && limeLoading,
        limeError: visibleAnalysis ? limeError : null,
        documentExplanations: visibleAnalysis ? documentExplanations : {},
        documentExplanationLoadingFor: visibleAnalysis ? documentExplanationLoadingFor : null,
        documentExplanationError: visibleAnalysis ? documentExplanationError : null,
    };
}
