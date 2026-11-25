export type InputSourceType = "TEXT" | "IMAGE";

export interface OCRResultData {
    extracted_text: string;
    dapat_dinilai: boolean;
    confidence: number | null;
    character_count: number;
    image_url?: string | null;
    reason?: string | null;
}

export interface OCRResponse {
    status: string;
    message: string;
    data?: OCRResultData;
}

export interface DetectionRequestPayload {
    text: string;
    input_type?: InputSourceType;
    image_url?: string | null;
}

export function isUsableOCRResponse(value: unknown): value is OCRResponse & { data: OCRResultData } {
    if (!value || typeof value !== "object") return false;
    const response = value as Partial<OCRResponse>;
    const data = response.data;
    return response.status === "success" && typeof response.message === "string" &&
        Boolean(data) && data?.dapat_dinilai === true &&
        typeof data.extracted_text === "string" && data.extracted_text.trim().length > 0 &&
        Number.isInteger(data.character_count) && data.character_count === Array.from(data.extracted_text).length &&
        (data.confidence === null || (typeof data.confidence === "number" &&
            Number.isFinite(data.confidence) && data.confidence >= 0 && data.confidence <= 1));
}

export function persistentImageUrl(value?: string | null): string | null {
    if (typeof value !== "string") return null;
    const url = value.trim();
    return /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url) ? url : null;
}
export interface LimeToken {
    word: string;
    weight: number;
    influence: "hoax" | "fact" | string;
}

export interface ExplanationData {
    explanation_available?: boolean;
    tokens: LimeToken[];
    top_hoax_words?: Array<{ word: string; score: number }>;
    top_fact_words?: Array<{ word: string; score: number }>;
    num_samples?: number;
    catatan?: string;
    error?: string;
    teks_dijelaskan?: string;
    diagnostik?: {
        local_r2?: number;
        intercept?: number;
        score?: number;
    };
}

export interface ExplanationResponse {
    status: string;
    message: string;
    explanation: ExplanationData;
}

export function isUsableExplanationResponse(value: unknown): value is ExplanationResponse {
    if (!value || typeof value !== "object") return false;
    const response = value as Partial<ExplanationResponse>;
    const explanation = response.explanation;
    return response.status === "success" && typeof response.message === "string" &&
        Boolean(explanation) && !Array.isArray(explanation) &&
        explanation?.explanation_available === true && Array.isArray(explanation.tokens) &&
        explanation.tokens.some(token => token && typeof token === "object" &&
            typeof token.word === "string" && token.word.trim().length > 0) &&
        (explanation.teks_dijelaskan === undefined ||
            (typeof explanation.teks_dijelaskan === "string" && explanation.teks_dijelaskan.trim().length > 0));
}

export interface DetectionResult {
    id?: string;
    status: string;
    message?: string;
    data: {
        id?: string;
        input_text?: string;
        input_type?: "TEXT" | "IMAGE";
        image_url?: string | null;
        is_political: boolean;
        political_topic?: string | null;
        process_status?: string;                                // "DINILAI" | "AMBIGU" | "DITOLAK"
        pattern_label?: string | null;                                 // "BERPOLA HOAKS" | "TIDAK BERPOLA HOAKS"
        prediction?: "HOAKS" | "FAKTA" | "PERLU KONFIRMASI" | string; // Kompatibilitas UI lama
        agreement_ratio?: number | null;                               // Rasio konsensus seed model
        confidence_score?: number | null;                       // Kompatibilitas UI lama
        latency_seconds?: number;
        inference_time_seconds?: number;
        extracted_text?: string;
        detected_entities?: string[];
        entities_detected?: string[];
        narrative_text?: string | null;
        narrative_explanation?: string;
        explanation?: ExplanationData | null;
        votes_hoax?: string | null;
        seed_decisions?: Record<string, 0 | 1> | null;
        sub_topik?: string | null;
        reason?: string | null;
        terpotong?: boolean | null;
        teks_dinilai?: string | null;
    };
}

export function isUsableDetectionResponse(value: unknown): value is DetectionResult & { data: { id: string } } {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const { status, message, data } = value as Partial<DetectionResult>;
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        typeof data.id !== "string" || !data.id.trim() || data.id !== data.id.trim() ||
        typeof data.is_political !== "boolean" ||
        (message !== undefined && typeof message !== "string")) return false;

    const { process_status, pattern_label } = data;
    if (status === "rejected") {
        return (process_status === "ditolak" || process_status === "di_luar_domain") && pattern_label === null;
    }
    if (status !== "success") return false;
    if (process_status === "ambigu") return pattern_label === "PERLU VERIFIKASI (SEED TIDAK SEPAKAT)";
    return process_status === "dinilai" && (pattern_label === "BERPOLA HOAKS" || pattern_label === "TIDAK BERPOLA HOAKS");
}

export interface HistoryItem {
    id: string;
    input_text: string;                                          // Field resmi backend
    full_text?: string;                                          // Alias kompatibilitas UI lama
    input_type?: "TEXT" | "IMAGE";
    image_url?: string | null;
    process_status?: string;                                     // "DINILAI", "AMBIGU", dll.
    pattern_label?: string | null;                               // "BERPOLA HOAKS", "TIDAK BERPOLA HOAKS"
    prediction?: "HOAKS" | "FAKTA" | "PERLU KONFIRMASI" | string | null;// Alias kompatibilitas UI lama
    agreement_ratio?: number | null;
    confidence_score?: number | null;                            // Alias kompatibilitas UI lama
    political_topic: string;
    created_at: string;
    inference_time?: number;
    latency_seconds?: number | null;
    narrative_text?: string | null;
    explanation?: ExplanationData | null;
    detected_entities?: string[] | null;
    has_feedback?: boolean;
    feedback?: {
        id: string;
        is_agreed: boolean;
        claimed_label?: string | null;
        review_status?: "PENDING" | "REVIEWED" | "DISMISSED" | "RETRAINED" | string;
        admin_notes?: string | null;
        user_notes?: string | null;
        clarification_url?: string | null;
        reviewed_at?: string | null;
        created_at?: string | null;
    } | null;
}

export interface FeedbackItem {
    id: string;
    detection_id: string;
    news_snippet: string;
    model_verdict: "HOAKS" | "FAKTA" | "PERLU KONFIRMASI" | "BERPOLA HOAKS" | "TIDAK BERPOLA HOAKS" | string;
    user_claim?: "HOAKS" | "FAKTA" | "BERPOLA HOAKS" | "TIDAK BERPOLA HOAKS" | string;
    user_note?: string;
    status: "PENDING" | "REVIEWED" | "DISMISSED" | "RETRAINED";
    admin_notes?: string;
    clarification_url?: string;
    created_at: string;
}
