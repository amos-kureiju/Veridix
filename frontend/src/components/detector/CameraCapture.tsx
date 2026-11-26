"use client";

import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { isMobilePhoneDevice } from "@/lib/cameraImageHelper";

interface CameraCaptureProps {
    disabled: boolean;
    loginRequired: boolean;
    onRequireLogin: () => void;
    onUsePhoto: (file: File) => void | Promise<void>;
}

export default function CameraCapture({ disabled, loginRequired, onRequireLogin, onUsePhoto }: CameraCaptureProps) {
    const [isPhone, setIsPhone] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        setIsPhone(isMobilePhoneDevice());
    }, []);

    if (!isPhone) return null;

    return (
        <>
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                disabled={disabled || loginRequired}
                onChange={async (event) => {
                    const input = event.currentTarget;
                    const file = input.files?.[0];
                    input.value = "";
                    if (!disabled && !loginRequired && file) await onUsePhoto(file);
                }}
            />
            <button
                type="button"
                disabled={disabled}
                onClick={() => {
                    if (disabled) return;
                    if (loginRequired) onRequireLogin();
                    else inputRef.current?.click();
                }}
                className="flex w-full items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-100/60 px-4 py-3 text-left transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-800 shadow-sm">
                    <Camera className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                    <span className="block text-xs font-bold text-emerald-950">Ambil Foto (Kamera HP)</span>
                    <span className="block text-[11px] text-slate-600">Potret tulisan, lalu periksa hasil bacaan OCR.</span>
                </span>
            </button>
        </>
    );
}
