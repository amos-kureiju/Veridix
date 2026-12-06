"use client";

import UserSidebar from "./UserSidebar";
import UserTopbar from "./UserTopbar";
import { useRouter } from "next/navigation";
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
    const { user, isGuest, sessionRevision, sessionError, retrySession, logout } = useAuth();
    const sessionResolved = isGuest || Boolean(user);
    const userName = user?.name?.trim() || user?.email;
    const handleAccountAction = isGuest ? () => router.push("/auth/login") : logout;
    return (
        // 1. Kunci layar total (h-screen overflow-hidden)
        <div className="flex h-screen w-full bg-[#f1f5f5] text-slate-800 overflow-hidden font-sans">

            {/* 2. Sidebar Kiri (Menetap permanen) */}
            <UserSidebar guest={isGuest} userName={userName} onLogout={handleAccountAction} />

            {/* 3. Kolom Kanan — "relative" supaya topbar overlay menempel di kolom ini */}
            <div className="relative flex-1 flex flex-col h-screen min-w-0 overflow-hidden">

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
                    onLogout={handleAccountAction}
                />

                {/* AREA KONTEN — pt-[95px] memberi ruang setinggi topbar, konten tetap bergulir di bawah kaca */}
                <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-6 pt-[95px] lg:px-8">
                    <div className="flex-1 space-y-6">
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
        </div>
    );
}
