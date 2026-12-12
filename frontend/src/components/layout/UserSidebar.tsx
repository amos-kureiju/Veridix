"use client";

import Link from "@/components/shared/NavigationLink";
import { usePathname } from "next/navigation";
import { useState, useRef, useEffect, useMemo } from "react";
import type { ComponentType } from "react";
import AIAnalysisIcon from "@/components/shared/AIAnalysisIcon";
import { useUserSidebar } from "./UserSidebarProvider";
import {
    Search,
    History,
    MessageSquareQuote,
    UserCircle,
    Settings,
    HelpCircle,
    LogOut,
    PanelLeftClose,
    PanelLeftOpen,
    X,
} from "lucide-react";

interface UserSidebarProps {
    onLogout?: () => void;
    guest?: boolean;
    userName?: string;
    feedbackCount?: number;
    mobileOpen?: boolean;
    onCloseMobile?: () => void;
}

type MenuItem = {
    label: string;
    href: string;
    icon: ComponentType<{ className?: string }>;
    iconClassName?: string;
    badge?: string;
};

export default function UserSidebar({
    onLogout,
    guest = false,
    userName,
    feedbackCount = 0,
    mobileOpen = false,
    onCloseMobile,
}: UserSidebarProps) {
    const pathname = usePathname();
    const { collapsed, setCollapsed } = useUserSidebar();
    const isCollapsed = collapsed && !mobileOpen;
    const [query, setQuery] = useState("");
    const searchInputRef = useRef<HTMLInputElement>(null);

    // Shortcut ⌘F / Ctrl+F -> buka sidebar (kalau lagi mengecil) & fokus ke search
    useEffect(() => {
        function handleKeyDown(e: KeyboardEvent) {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
                e.preventDefault();
                setCollapsed(false);
                setTimeout(() => searchInputRef.current?.focus(), 50);
            }
        }
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, []);

    // Menu Utama — fitur inti deteksi hoaks untuk user
    const mainMenuItems: MenuItem[] = [
        { label: "Deteksi Berita", href: "/", icon: AIAnalysisIcon, iconClassName: "h-5 w-5" },
        { label: "Riwayat Saya", href: "/history", icon: History },
        {
            label: "Feedback Saya",
            href: "/feedback",
            icon: MessageSquareQuote,
            badge: feedbackCount > 0 ? String(feedbackCount) : undefined,
        },
    ];

    // Akun — pengaturan & bantuan user
    const accountMenuItems: MenuItem[] = [
        { label: "Profil Saya", href: "/profile", icon: UserCircle },
        { label: "Pengaturan", href: "/settings", icon: Settings },
        { label: "Bantuan", href: "/help", icon: HelpCircle },
    ];

    const filteredMain = useMemo(
        () => mainMenuItems.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())),
        [query, feedbackCount]
    );
    const filteredAccount = useMemo(
        () => accountMenuItems.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())),
        [query]
    );
    const noResults = query.trim() !== "" && filteredMain.length === 0 && filteredAccount.length === 0;

    const renderMenuGroup = (title: string, items: MenuItem[], withDivider = false) => {
        if (items.length === 0) return null;
        return (
            <div className={withDivider ? "border-t border-white/[0.08] pt-3" : ""}>
                {!isCollapsed && (
                    <p className="dashboard-sidebar-label text-[10px] font-semibold text-emerald-100/45 tracking-wide px-2.5 mb-1">
                        {title}
                    </p>
                )}
                <nav aria-label={title} className="space-y-0.5">
                    {items.map((item) => {
                        const Icon = item.icon;
                        const isActive = pathname === item.href;
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                onClick={() => onCloseMobile?.()}
                                aria-label={item.label}
                                aria-current={isActive ? "page" : undefined}
                                title={isCollapsed ? item.label : undefined}
                                className={`group relative flex min-h-9 items-center gap-2 rounded-lg text-[13px] font-medium transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-200 ${isCollapsed ? "justify-center p-2" : "justify-between px-2.5 py-2"
                                    } ${isActive
                                        ? "bg-gradient-to-r from-white/[0.07] via-emerald-300/[0.12] to-emerald-400/35 text-white ring-1 ring-white/10"
                                        : "text-emerald-50/65 hover:bg-white/[0.06] hover:text-white"
                                    }`}
                            >
                                <div className={`flex min-w-0 items-center ${isCollapsed ? "" : "gap-2"}`}>
                                    <span
                                        aria-hidden="true"
                                        className={`flex h-5 w-5 shrink-0 items-center justify-center transition-colors ${isActive
                                            ? "text-white"
                                            : "text-emerald-100/50 group-hover:text-emerald-100"
                                            }`}
                                    >
                                        <Icon
                                            className={item.iconClassName ?? "h-[18px] w-[18px] stroke-[1.75]"}
                                        />
                                    </span>
                                    {!isCollapsed && <span className="truncate">{item.label}</span>}
                                </div>

                                {!isCollapsed && item.badge && !isActive && (
                                    <span className="text-[10px] min-w-[20px] shrink-0 text-center px-1.5 py-0.5 bg-emerald-300/15 text-emerald-100 font-semibold rounded-full ring-1 ring-emerald-200/20">
                                        {item.badge}
                                    </span>
                                )}

                                {/* Garis aksen di sisi kanan untuk menu aktif */}
                                {isActive && (
                                    <span className="dashboard-nav-indicator absolute right-0 top-0 h-full w-[3px] rounded-r-lg bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.8)]" />
                                )}

                                {/* Badge kecil di pojok saat collapsed */}
                                {isCollapsed && item.badge && (
                                    <span className="absolute top-1 right-1 w-3.5 h-3.5 flex items-center justify-center text-[8px] bg-emerald-400 text-emerald-950 font-bold rounded-full">
                                        {item.badge}
                                    </span>
                                )}
                            </Link>
                        );
                    })}
                </nav>
            </div>
        );
    };

    return (
        <aside
            aria-label="Navigasi pengguna"
            className={`dashboard-sidebar dashboard-sidebar--user fixed inset-y-0 left-0 z-50 flex h-full min-h-0 w-64 max-w-[82vw] flex-col justify-between border-r border-white/10 px-2.5 py-3 text-emerald-100/70 select-none shrink-0 font-sans transition-[transform,width,border-color] duration-300 ease-in-out md:relative md:inset-auto md:z-20 md:max-w-none md:translate-x-0 md:px-2 ${mobileOpen ? "translate-x-0 shadow-2xl shadow-black/40" : "-translate-x-full"
                } ${collapsed ? "md:w-16" : "md:w-56"}`}
        >
            {/* Latar: dasar hijau tua + glow lembut, lalu lapisan kaca blur di atasnya */}
            <div className="dashboard-sidebar-background pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[#071d19]">
                <div className="absolute -top-24 -left-20 h-72 w-72 rounded-full bg-emerald-500/30 blur-3xl" />
                <div className="absolute top-1/2 -right-24 h-64 w-64 rounded-full bg-teal-400/15 blur-3xl" />
                <div className="absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-emerald-300/15 blur-3xl" />
                <div className="absolute inset-0 bg-gradient-to-b from-white/[0.06] via-transparent to-black/20 backdrop-blur-2xl" />
            </div>

            {/* BAGIAN ATAS: LOGO + SEARCH + MENU */}
            <div
                className="min-h-0 space-y-3 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
                {/* Brand Header VERIDIX & Collapse Icon */}
                <div
                    className={`flex items-center pt-0.5 pb-4 border-b border-white/[0.08] ${isCollapsed ? "flex-col gap-2" : "justify-between px-1"
                        }`}
                >
                    <div className={`flex items-center ${isCollapsed ? "" : "gap-2"}`}>
                        {/* Wadah Logo Gambar Monogram V */}
                        <div className="group/logo w-10 h-10 rounded-xl bg-white/[0.03] border border-white/25 flex items-center justify-center p-1 shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-300 ease-out hover:bg-white/[0.06] hover:border-white/50 hover:shadow-[0_0_16px_rgba(255,255,255,0.14)] motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src="/logo2.png"
                                alt="VERIDIX Logo"
                                className="w-full h-full object-contain brightness-110 drop-shadow-[0_0_0.5px_rgba(255,255,255,0.5)] transition-[transform,filter] duration-300 ease-out group-hover/logo:brightness-125 group-hover/logo:drop-shadow-[0_0_3px_rgba(167,243,208,0.5)] motion-safe:group-hover/logo:scale-110 motion-safe:group-hover/logo:-rotate-3 motion-reduce:transition-none"
                            />
                        </div>
                        {!isCollapsed && (
                            <div className="leading-tight">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[13px] font-extrabold text-white tracking-wider">VERIDIX</span>
                                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.9)] animate-pulse"></span>
                                </div>
                                <p className="text-[10px] text-emerald-200/65 font-medium">AI Fact Intelligence</p>
                            </div>
                        )}
                    </div>
                    {onCloseMobile && (
                        <button
                            type="button"
                            onClick={onCloseMobile}
                            className="inline-flex md:hidden p-1.5 rounded-lg border border-white/10 text-emerald-100/70 hover:text-white hover:bg-white/10 transition shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
                            title="Tutup navigasi"
                            aria-label="Tutup navigasi"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setCollapsed((prev) => !prev)}
                        className="hidden md:inline-flex p-1.5 rounded-lg border border-white/10 text-emerald-100/60 hover:text-white hover:bg-white/10 transition shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
                        title={collapsed ? "Perluas sidebar" : "Sembunyikan sidebar"}
                        aria-label={collapsed ? "Perluas sidebar" : "Sembunyikan sidebar"}
                    >
                        {collapsed ? (
                            <PanelLeftOpen className="w-4 h-4" />
                        ) : (
                            <PanelLeftClose className="w-4 h-4" />
                        )}
                    </button>
                </div>

                {/* Input Pencarian */}
                {isCollapsed ? (
                    <button
                        type="button"
                        onClick={() => {
                            setCollapsed(false);
                            setTimeout(() => searchInputRef.current?.focus(), 50);
                        }}
                        className="w-full h-9 flex items-center justify-center bg-white/[0.04] rounded-lg border border-white/10 hover:border-emerald-300/40 hover:bg-white/[0.08] transition outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
                        title="Cari menu"
                        aria-label="Cari menu"
                    >
                        <Search className="w-4 h-4 text-emerald-100/70" />
                    </button>
                ) : (
                    <div className="relative">
                        <Search className="w-3.5 h-3.5 text-emerald-100/50 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            aria-label="Cari menu"
                            placeholder="Cari menu..."
                            className="w-full h-9 bg-white/[0.04] text-xs text-white placeholder-emerald-100/40 pl-8 pr-12 rounded-lg border border-white/10 focus:border-emerald-300/50 focus:bg-white/[0.08] focus:outline-none transition"
                        />
                        {query ? (
                            <button
                                type="button"
                                onClick={() => setQuery("")}
                                aria-label="Hapus pencarian menu"
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-emerald-100/70 hover:text-white bg-white/10 px-1.5 py-0.5 rounded-md"
                            >
                                ✕
                            </button>
                        ) : (
                            <kbd className="hidden md:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-emerald-100/60 bg-white/[0.07] px-1.5 py-0.5 rounded-md border border-white/10 font-mono">
                                ⌘ F
                            </kbd>
                        )}
                    </div>
                )}

                {renderMenuGroup("Menu Utama", filteredMain)}
                {renderMenuGroup("Akun", filteredAccount, filteredMain.length > 0)}

                {!isCollapsed && noResults && (
                    <p className="text-[11px] text-emerald-100/50 text-center px-3 py-2">
                        Menu "{query}" tidak ditemukan.
                    </p>
                )}
            </div>

            {/* BAGIAN BAWAH: KARTU PROFIL USER */}
            {(guest || userName) && <div className="shrink-0 pt-3">
                <div
                    className={`bg-white/[0.05] border border-white/10 rounded-xl flex items-center backdrop-blur-md ${isCollapsed ? "flex-col gap-1.5 p-1.5" : "justify-between gap-2 p-2"
                        }`}
                >
                    <div className={`flex min-w-0 items-center ${isCollapsed ? "flex-col" : "flex-1 gap-2"}`}>
                        <div
                            title={isCollapsed ? (guest ? "Mode Tamu" : userName) : undefined}
                            className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-300/35 to-teal-500/25 border border-white/20 text-white flex items-center justify-center font-bold text-xs shrink-0"
                        >
                            {guest ? "G" : userName?.charAt(0)}
                        </div>
                        {!isCollapsed && (
                            <div className="min-w-0 flex-1 leading-tight">
                                <p className="text-xs font-semibold text-white truncate">
                                    {guest ? "Mode Tamu" : userName}
                                </p>
                                <p className="text-[10px] text-emerald-100/55 truncate">
                                    {guest ? "Masuk untuk mendeteksi" : "User Terdaftar"}
                                </p>
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            onCloseMobile?.();
                            onLogout?.();
                        }}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-emerald-100/70 hover:text-white hover:bg-white/10 transition outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
                        title={guest ? "Masuk ke Akun" : "Keluar"}
                        aria-label={guest ? "Masuk ke Akun" : "Keluar"}
                    >
                        <LogOut className="w-3.5 h-3.5" />
                    </button>
                </div>
            </div>}
        </aside>
    );
}
