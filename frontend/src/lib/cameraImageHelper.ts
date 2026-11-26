export const OCR_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB (selaras ocr_extractor.py)
export const OCR_MAX_PIXELS = 20_000_000;      // 20 juta piksel
const ALLOWED_OCR_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export function isOcrImageType(type: string): boolean {
    return ALLOWED_OCR_MIME.has(type.toLowerCase());
}

/** Perkiraan perangkat ponsel untuk menampilkan tindakan kamera. */
export function isMobilePhoneDevice(): boolean {
    if (typeof window === "undefined" || typeof navigator === "undefined") return false;

    const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
    if (typeof uaData?.mobile === "boolean") {
        return uaData.mobile;
    }

    const ua = navigator.userAgent || "";
    return /iPhone|iPod|Windows Phone|IEMobile/i.test(ua) ||
        (/Android/i.test(ua) && /Mobile/i.test(ua));
}

function loadPhoto(file: File, signal?: AbortSignal): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) throw signal.reason;
        const img = new Image();
        const url = URL.createObjectURL(file);
        const release = () => {
            img.onload = null;
            img.onerror = null;
            signal?.removeEventListener("abort", abort);
            URL.revokeObjectURL(url);
        };
        const abort = () => {
            release();
            img.removeAttribute("src");
            reject(signal?.reason);
        };
        img.onload = () => {
            release();
            resolve(img);
        };
        img.onerror = () => {
            release();
            reject(new Error("Berkas gambar tidak dapat dibaca. Pastikan formatnya PNG, JPEG, atau WebP."));
        };
        signal?.addEventListener("abort", abort, { once: true });
        img.src = url;
    });
}

/** Pertahankan foto asli yang muat. Sesuaikan foto besar secara proporsional. */
export async function prepareCameraPhotoForOcr(file: File, signal?: AbortSignal): Promise<File> {
    if (signal?.aborted) throw signal.reason;
    if (file.size === 0) {
        throw new Error("Foto kosong. Silakan ambil ulang.");
    }
    if (!isOcrImageType(file.type)) {
        throw new Error(
            "Format foto tidak didukung. Gunakan kamera dengan format JPEG atau unggah PNG, JPEG, atau WebP."
        );
    }

    const img = await loadPhoto(file, signal);
    if (signal?.aborted) throw signal.reason;
    if (!img.naturalWidth || !img.naturalHeight) {
        throw new Error("Dimensi foto tidak terbaca. Silakan ambil ulang.");
    }
    const totalPixels = img.naturalWidth * img.naturalHeight;

    // Jika sudah aman di bawah batas ukuran dan piksel, kembalikan file asli tanpa diubah
    if (file.size <= OCR_MAX_BYTES && totalPixels <= OCR_MAX_PIXELS) {
        return file;
    }

    // Jika foto kamera HP terlalu besar (>10 MiB atau >20MP), perkecil proporsional agar tajam untuk OCR
    const maxDim = 2400;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        throw new Error("Gagal memproses skala gambar di browser.");
    }
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
    if (signal?.aborted) throw signal.reason;
    if (!blob?.size || blob.type !== "image/jpeg") {
        throw new Error("Browser gagal menghasilkan foto JPEG. Silakan ambil ulang atau unggah gambar.");
    }
    if (blob.size > OCR_MAX_BYTES) {
        throw new Error("Ukuran foto masih melebihi 10 MiB setelah penyesuaian.");
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "kamera_hp";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
}
