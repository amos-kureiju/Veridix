"use client";

import { useState, useRef, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import AIAnalysisIcon from "@/components/shared/AIAnalysisIcon";
import UserNotifications from "./UserNotifications";
import { DashboardThemeToggle } from "./DashboardTheme";
import {
    ChevronDown,
    Menu,
    UserCircle,
    Settings,
    LogOut,
} from "lucide-react";

interface UserTopbarProps {
    title?: string;
    subtitle?: string;
    userId?: string;
    userName?: string;
    userRole?: string;
    guest?: boolean;
    sessionError?: boolean;
    aiStatus?: "ready" | "syncing";
    onToggleSidebar?: () => void;
    onLogout?: () => void;
    // true = topbar menumpuk di atas konten (parent harus `relative`, konten diberi pt-[95px]) supaya blur terlihat
    overlay?: boolean;
}

export default function UserTopbar({
    title,
    subtitle,
    userId,
    userName,
    userRole,
    guest = false,
    sessionError = false,
    aiStatus = "ready",
    onToggleSidebar,
    onLogout,
    overlay = false,
}: UserTopbarProps) {
    const pathname = usePathname();
    const router = useRouter();
    const [accountOpen, setAccountOpen] = useState(false);
    const [notifOpen, setNotifOpen] = useState(false);
    const accountRef = useRef<HTMLDivElement>(null);
    const notifRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            const target = event.target as Node;
            if (accountRef.current && !accountRef.current.contains(target)) setAccountOpen(false);
            if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const getRouteInfo = () => {
        if (title) return { heading: title, sub: subtitle || "" };
        if (pathname === "/") return { heading: "DASHBOARD", sub: "Deteksi disinformasi teks & tangkapan layar politik" };
        if (pathname.startsWith("/history")) return { heading: "RIWAYAT DETEKSI", sub: "Histori verifikasi IndoBERT & LIME" };
        if (pathname.startsWith("/feedback")) return { heading: "FEEDBACK SAYA", sub: "Status evaluasi sanggahan & kandidat retraining" };
        if (pathname.startsWith("/profile")) return { heading: "PROFIL SAYA", sub: "Kelola profil akun dan keamanan" };
        if (pathname.startsWith("/settings")) return { heading: "PENGATURAN", sub: "Konfigurasi preferensi sistem" };
        if (pathname.startsWith("/help")) return { heading: "PUSAT BANTUAN", sub: "Panduan transparansi XAI 4 Lapis" };
        return { heading: "VERIDIX SYSTEM", sub: "AI Fact Intelligence Platform" };
    };

    const routeInfo = getRouteInfo();

    return (
        // Tinggi 64px di mobile dan 71px di sm+ supaya sejajar dengan header sidebar di desktop
        <header
            className={`${overlay ? "absolute top-0 inset-x-0" : "relative"} z-30 w-full h-[64px] sm:h-[71px] px-3.5 sm:px-6 flex items-center justify-between gap-2 select-none shrink-0 text-slate-600 font-sans border-b border-white/50 bg-gradient-to-r from-emerald-200/45 via-white/20 to-emerald-200/45 backdrop-blur-xl backdrop-saturate-150 shadow-[0_8px_32px_-12px_rgba(6,78,59,0.35),inset_0_1px_0_rgba(255,255,255,0.7)]`}
        >
            {/* Kilau kaca: terang di atas, memudar ke bawah */}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/40 via-white/5 to-transparent" />

            {/* Sisi Kiri: Tombol Menu Mobile + Pembatas + Judul Halaman */}
            <div className="relative flex min-w-0 items-center gap-2.5 sm:gap-4">
                {onToggleSidebar && (
                    <button
                        type="button"
                        onClick={onToggleSidebar}
                        aria-label="Buka menu navigasi"
                        title="Menu navigasi"
                        className="inline-flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/60 bg-white/55 text-emerald-950 backdrop-blur-md transition hover:bg-white/80"
                    >
                        <Menu className="h-4.5 w-4.5" />
                    </button>
                )}
                <span className="hidden md:block h-8 w-px bg-emerald-900/10 shrink-0" />
                <div className="min-w-0 leading-tight">
                    <h1 className="truncate text-xs sm:text-base font-extrabold tracking-wider uppercase text-emerald-950 italic">
                        {routeInfo.heading}
                    </h1>
                    {routeInfo.sub && (
                        <p className="text-[10px] text-slate-500 font-medium hidden md:block truncate">
                            {routeInfo.sub}
                        </p>
                    )}
                </div>
            </div>

            {/* Sisi Kanan: Status AI + Notifikasi + Profil */}
            <div className="relative flex shrink-0 items-center gap-2 sm:gap-4">

                {/* Status AI Badge */}
                <div className="hidden items-center gap-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-emerald-700 shadow-sm backdrop-blur-md sm:flex">
                    <span
                        aria-hidden="true"
                        className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white/60"
                    >
                        {aiStatus === "syncing" && (
                            <span className="absolute -inset-0.5 rounded-full border-2 border-transparent border-r-emerald-300 border-t-emerald-600 motion-safe:animate-spin" />
                        )}

                        <AIAnalysisIcon className="h-6 w-6" />
                    </span>

                    <span className="text-xs font-bold tracking-wide">
                        SYNC AI
                    </span>

                    <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                    />
                </div>

                <DashboardThemeToggle />

                {!guest && !userId ? (
                    <span role="status" className="text-[11px] sm:text-xs font-medium text-slate-600 truncate max-w-[130px] sm:max-w-none">
                        {sessionError ? "Sesi belum terverifikasi" : "Memeriksa sesi…"}
                    </span>
                ) : (
                    <>
                        {/* Notifikasi User */}
                        <div className="relative" ref={notifRef}>
                            <UserNotifications
                                guest={guest}
                                userId={userId}
                                open={notifOpen}
                                onToggle={() => { setNotifOpen(prev => !prev); setAccountOpen(false); }}
                                onClose={() => setNotifOpen(false)}
                                onSignIn={onLogout}
                            />
                        </div>

                        <div className="h-6 w-px bg-emerald-900/10 hidden sm:block" />

                        {/* Profil User */}
                        <div className="relative" ref={accountRef}>
                            <button
                                type="button"
                                onClick={() => { setAccountOpen(!accountOpen); setNotifOpen(false); }}
                                className="flex items-center gap-1.5 sm:gap-2.5 p-1 pr-2 sm:pr-2.5 rounded-xl hover:bg-white/60 border border-transparent hover:border-white transition group"
                            >
                                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 border border-white/80 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-sm">
                                    {guest ? "G" : userName?.charAt(0)}
                                </div>

                                <div className="hidden md:flex flex-col text-left leading-tight">
                                    <span className="text-xs font-bold text-emerald-950 uppercase tracking-tight">
                                        {guest ? "MODE TAMU" : userName}
                                    </span>
                                    <span className="text-[10px] font-bold text-emerald-600 tracking-wider uppercase">
                                        {guest ? "TAMU" : userRole}
                                    </span>
                                </div>

                                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-800 transition-transform ${accountOpen ? "rotate-180" : ""}`} />
                            </button>

                            {accountOpen && (
                                <div className="absolute right-0 mt-2 w-52 bg-white/85 backdrop-blur-2xl border border-white rounded-2xl shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/5 p-1.5 text-xs text-slate-700 z-50 animate-in fade-in zoom-in-95">
                                    <div className="px-3 py-2 border-b border-emerald-900/10 mb-1">
                                        <p className="font-bold text-emerald-950 truncate">{guest ? "Mode Tamu" : userName}</p>
                                        <p className="text-[10px] text-slate-500">{guest ? "Masuk untuk mendeteksi" : userRole}</p>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); router.push("/profile"); }}
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-emerald-50 hover:text-emerald-900 transition text-left"
                                    >
                                        <UserCircle className="w-4 h-4 text-slate-400" />
                                        <span>Profil Saya</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); router.push("/settings"); }}
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-emerald-50 hover:text-emerald-900 transition text-left"
                                    >
                                        <Settings className="w-4 h-4 text-slate-400" />
                                        <span>Pengaturan</span>
                                    </button>

                                    <div className="my-1 border-t border-emerald-900/10" />

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); onLogout?.(); }}
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-rose-50 text-rose-600 transition text-left"
                                    >
                                        <LogOut className="w-4 h-4" />
                                        <span>{guest ? "Masuk Akun" : "Keluar Akun"}</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </header>
    );
}
