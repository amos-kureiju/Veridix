"use client";

import { useState, useRef, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import AdminSidebar from "./AdminSidebar";
import AdminNotifications from "./AdminNotifications";
import { DashboardFrame, DashboardThemeToggle } from "./DashboardTheme";
import { useAdminModelRules } from "./AdminModelRulesProvider";
import AIAnalysisIcon from "@/components/shared/AIAnalysisIcon";
import {
    Search,
    ChevronDown,
    Menu,
    UserCircle,
    KeyRound,
    LogOut,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";

interface AdminShellProps {
    children: React.ReactNode;
}

// Format role dari backend (mis. "super_admin") menjadi label rapi ("Super Admin")
const formatRole = (role?: string) =>
    (role || "admin").replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function AdminShell({ children }: AdminShellProps) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, logout } = useAuth();
    const { state: modelRules } = useAdminModelRules();
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [notifOpen, setNotifOpen] = useState(false);
    const [accountOpen, setAccountOpen] = useState(false);
    const notifRef = useRef<HTMLDivElement>(null);
    const accountRef = useRef<HTMLDivElement>(null);

    // Data admin dinamis dari useAuth (field yang belum ada di tipe user tetap aman)
    const u = user as { name?: string; email?: string; role?: string } | null;
    const adminName = u?.name || "Administrator";
    const adminEmail = u?.email || "";
    const adminRole = formatRole(u?.role);
    const adminInitial = adminName.charAt(0).toUpperCase();

    // Tutup dropdown saat klik di luar
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            const target = event.target as Node;
            if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
            if (accountRef.current && !accountRef.current.contains(target)) setAccountOpen(false);
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    useEffect(() => {
        setMobileSidebarOpen(false);
    }, [pathname]);

    useEffect(() => {
        if (!mobileSidebarOpen) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setMobileSidebarOpen(false);
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [mobileSidebarOpen]);

    // Otomatis tentukan judul header admin berdasarkan rute aktif
    const getPageTitle = () => {
        if (pathname === "/admin") return "OVERVIEW";
        if (pathname.startsWith("/admin/logs")) return "LOG DETEKSI GLOBAL";
        if (pathname.startsWith("/admin/feedback")) return "KELOLA MASUKAN (RETRAINING)";
        if (pathname.startsWith("/admin/threshold")) return "ATURAN KEPUTUSAN MODEL";
        if (pathname.startsWith("/admin/users")) return "MANAJEMEN PENGGUNA";
        if (pathname.startsWith("/admin/export")) return "EKSPOR LAPORAN SISTEM";
        if (pathname.startsWith("/admin/profile")) return "PROFIL ADMIN";
        return "ADMIN PANEL";
    };

    return (
        // Mengunci layar 100dvh agar topbar admin tidak tenggelam saat di-scroll di ponsel
        <DashboardFrame className="flex h-screen supports-[height:100dvh]:h-[100dvh] w-full bg-[#f8fafc] text-slate-800 overflow-hidden font-sans select-none">

            {mobileSidebarOpen && (
                <div
                    aria-hidden="true"
                    onClick={() => setMobileSidebarOpen(false)}
                    className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs md:hidden"
                />
            )}

            {/* 1. Sidebar Khusus Admin (off-canvas drawer di mobile, permanen di md+) */}
            <AdminSidebar
                onLogout={logout}
                collapsed={sidebarCollapsed}
                onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
                mobileOpen={mobileSidebarOpen}
                onCloseMobile={() => setMobileSidebarOpen(false)}
                userName={adminName}
                userRole={adminRole}
            />

            {/* 2. Kompartemen Kanan (relative: topbar menumpuk di atas konten supaya blur terlihat) */}
            <div className="dashboard-content relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">

                {/* TOPBAR ADMIN — kaca bening + blur kuat */}
                <header className="absolute top-0 inset-x-0 z-30 h-[64px] sm:h-[71px] px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2 select-none text-slate-600 border-b border-white/50 bg-gradient-to-r from-emerald-200/45 via-white/20 to-emerald-200/45 backdrop-blur-xl backdrop-saturate-150 shadow-[0_8px_32px_-12px_rgba(6,78,59,0.35),inset_0_1px_0_rgba(255,255,255,0.7)]">

                    {/* Kilau kaca: terang di atas, memudar ke bawah */}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/40 via-white/5 to-transparent" />

                    {/* Sisi Kiri: Menu Mobile + Pembatas + Judul Halaman */}
                    <div className="relative flex min-w-0 items-center gap-2.5 sm:gap-4">
                        <button
                            type="button"
                            onClick={() => setMobileSidebarOpen((prev) => !prev)}
                            aria-label="Buka menu navigasi admin"
                            title="Menu navigasi admin"
                            className="inline-flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/60 bg-white/55 text-emerald-950 backdrop-blur-md transition hover:bg-white/80"
                        >
                            <Menu className="h-4.5 w-4.5" />
                        </button>
                        <span className="hidden md:block h-8 w-px bg-emerald-900/10 shrink-0" />
                        <h1 className="truncate text-xs sm:text-base font-extrabold tracking-wider uppercase text-emerald-950 italic">
                            {getPageTitle()}
                        </h1>
                    </div>

                    {/* Sisi Kanan: Search Bar + Model Status + Notifikasi + Profil Admin */}
                    <div className="relative flex shrink-0 items-center gap-2 sm:gap-4">

                        {/* Input Pencarian Global Admin */}
                        <div className="relative hidden xl:block w-64">
                            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-emerald-600/70" />
                            <input
                                type="text"
                                placeholder="Cari log atau pengguna..."
                                className="w-full bg-white/40 border border-white/60 pl-8 pr-3 py-2 rounded-xl text-xs text-slate-800 placeholder-slate-500 backdrop-blur-md focus:outline-none focus:border-emerald-500/50 focus:bg-white/70 focus:ring-2 focus:ring-emerald-400/20 transition"
                            />
                        </div>

                        {/* Identitas model pada konfigurasi server */}
                        <div className="dashboard-header-badge hidden sm:flex items-center gap-2.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/80 px-3 py-1.5 text-xs font-bold tracking-wide text-emerald-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] backdrop-blur-md">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-200/80 bg-white text-emerald-800 shadow-[0_2px_8px_rgba(6,95,70,0.06)]">
                                <AIAnalysisIcon className="h-6 w-6 stroke-[2.2]" />
                            </span>
                            <span className="max-w-[160px] truncate">{modelRules.status === "ready" ? modelRules.data.model_label : "Aturan model"}</span>
                        </div>

                        <DashboardThemeToggle />

                        {/* Notifikasi Admin */}
                        <div className="relative" ref={notifRef}>
                            <AdminNotifications
                                open={notifOpen}
                                onToggle={() => { setNotifOpen(prev => !prev); setAccountOpen(false); }}
                                onClose={() => setNotifOpen(false)}
                            />
                        </div>

                        <div className="hidden sm:block h-6 w-px bg-emerald-900/10" />

                        {/* Profil Admin — klik untuk detail akun */}
                        <div className="relative" ref={accountRef}>
                            <button
                                type="button"
                                onClick={() => { setAccountOpen((prev) => !prev); setNotifOpen(false); }}
                                className="flex items-center gap-1.5 sm:gap-2.5 p-1 pr-2 sm:pr-2.5 rounded-xl hover:bg-white/60 border border-transparent hover:border-white transition group"
                            >
                                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 border border-white/80 text-white flex items-center justify-center font-bold text-xs shadow-sm">
                                    {adminInitial}
                                </div>
                                <div className="hidden lg:block text-left leading-tight">
                                    <p className="text-xs font-bold text-emerald-950">{adminName}</p>
                                    {adminEmail && <p className="text-[10px] text-emerald-600 font-mono">{adminEmail}</p>}
                                </div>
                                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-800 transition-transform ${accountOpen ? "rotate-180" : ""}`} />
                            </button>

                            {accountOpen && (
                                <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] bg-white/90 backdrop-blur-2xl border border-white rounded-2xl shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/5 p-1.5 text-xs text-slate-700 z-50">
                                    {/* Detail akun admin */}
                                    <div className="flex items-center gap-3 px-3 py-3 border-b border-emerald-900/10 mb-1">
                                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 border border-white/80 text-white flex items-center justify-center font-bold text-sm shadow-sm shrink-0">
                                            {adminInitial}
                                        </div>
                                        <div className="min-w-0 leading-tight">
                                            <p className="font-bold text-emerald-950 truncate">{adminName}</p>
                                            {adminEmail && <p className="text-[10px] text-slate-500 truncate">{adminEmail}</p>}
                                            <span className="inline-block mt-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20">
                                                {adminRole}
                                            </span>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); router.push("/admin/profile"); }}
                                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-emerald-50 hover:text-emerald-900 transition text-left"
                                    >
                                        <UserCircle className="w-4 h-4 text-emerald-600" />
                                        <span>Profil Admin</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); router.push("/admin/profile#password"); }}
                                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-emerald-50 hover:text-emerald-900 transition text-left"
                                    >
                                        <KeyRound className="w-4 h-4 text-emerald-600" />
                                        <span>Ganti Password</span>
                                    </button>

                                    <div className="my-1 border-t border-emerald-900/10" />

                                    <button
                                        type="button"
                                        onClick={() => { setAccountOpen(false); logout(); }}
                                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-rose-50 text-rose-600 transition text-left"
                                    >
                                        <LogOut className="w-4 h-4" />
                                        <span>Keluar Admin</span>
                                    </button>
                                </div>
                            )}
                        </div>

                    </div>
                </header>

                {/* 3. AREA KONTEN — pt diberi ruang setinggi topbar; konten bergulir di bawah kaca */}
                <main className="flex-1 overflow-y-auto px-3.5 sm:px-6 lg:px-8 pt-[80px] sm:pt-[95px] pb-6 space-y-5 sm:space-y-6">
                    {children}
                </main>

            </div>
        </DashboardFrame>
    );
}
