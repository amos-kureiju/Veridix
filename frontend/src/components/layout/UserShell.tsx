"use client";

import { useEffect, useState } from "react";
import UserSidebar from "./UserSidebar";
import UserTopbar from "./UserTopbar";
import { DashboardFrame } from "./DashboardTheme";
import { usePathname, useRouter } from "next/navigation";
import Footer from "@/components/shared/footer";
import { useAuth } from "@/hooks/useAuth";

interface UserShellProps {
    title?: string;
    subtitle?: string;
    waitForSession?: boolean;
    children: React.ReactNode;
}

export default function UserShell({
    title,
    subtitle,
    waitForSession = false,
    children,
}: UserShellProps) {
    const router = useRouter();
    const pathname = usePathname();
    const { user, isGuest, sessionRevision, sessionError, retrySession, logout } = useAuth();
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const sessionResolved = isGuest || Boolean(user);
    const userName = user?.name?.trim() || user?.email;
    const handleAccountAction = isGuest ? () => router.push("/auth/login") : logout;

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

    return (
        // 1. Kunci layar total (100dvh di mobile agar bilah alamat browser tidak memotong bagian bawah)
        <DashboardFrame className="flex h-screen supports-[height:100dvh]:h-[100dvh] w-full bg-[#f1f5f5] text-slate-800 overflow-hidden font-sans">

            {/* Backdrop gelap saat drawer mobile terbuka */}
            {mobileSidebarOpen && (
                <div
                    aria-hidden="true"
                    onClick={() => setMobileSidebarOpen(false)}
                    className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs md:hidden"
                />
            )}

            {/* 2. Sidebar Kiri (Off-canvas drawer di mobile, menetap permanen di md+) */}
            <UserSidebar
                guest={isGuest}
                userName={userName}
                onLogout={handleAccountAction}
                mobileOpen={mobileSidebarOpen}
                onCloseMobile={() => setMobileSidebarOpen(false)}
            />

            {/* 3. Kolom Kanan — "relative" supaya topbar overlay menempel di kolom ini */}
            <div className="dashboard-content relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">

                {/* TOPBAR KACA — menumpuk di atas konten agar blur terlihat */}
                <UserTopbar
                    key={sessionRevision}
                    overlay
                    userId={user?.id}
                    title={title}
                    subtitle={subtitle}
                    userName={userName}
                    userRole={user?.role}
                    guest={isGuest}
                    sessionError={Boolean(sessionError)}
                    onToggleSidebar={() => setMobileSidebarOpen((prev) => !prev)}
                    onLogout={handleAccountAction}
                />

                {/* AREA KONTEN — pt menyesuaikan tinggi topbar mobile/desktop */}
                <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 pb-6 pt-[80px] sm:px-6 sm:pt-[95px] lg:px-8">
                    <div className="flex-1 space-y-5 sm:space-y-6">
                        {sessionError && (
                            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                                <p>{sessionError}</p>
                                <button type="button" onClick={() => void retrySession()} className="font-semibold underline">Coba lagi</button>
                            </div>
                        )}
                        {(!waitForSession || sessionResolved) && children}
                    </div>
                    {sessionResolved && <Footer guest={isGuest} />}
                </main>

            </div>
        </DashboardFrame>
    );
}
