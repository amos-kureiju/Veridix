"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, MessageSquareQuote } from "lucide-react";
import { apiClient } from "@/lib/apiClient";

const ENDPOINT = "/api/v1/users/notifications";
const reviewLabels = {
    REVIEWED: "Feedback sudah ditinjau",
    DISMISSED: "Sanggahan ditolak",
    RETRAINED: "Feedback disetujui untuk korpus latih",
};
const reviewDate = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta",
});

interface ReviewNotification {
    feedback_id: string;
    review_status: keyof typeof reviewLabels;
    reviewed_at: string;
    read_at: string | null;
}

interface NotificationData {
    unread_count: number;
    items: ReviewNotification[];
}

type NotificationState =
    | { status: "loading" | "error" }
    | { status: "ready"; data: NotificationData };

function validTimestamp(value: unknown): value is string {
    return typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

function readNotifications(payload: unknown): NotificationData {
    const response = payload as { status?: unknown; data?: NotificationData } | null;
    const data = response?.data;
    if (
        response?.status !== "success" || !data ||
        !Number.isSafeInteger(data.unread_count) || data.unread_count < 0 ||
        !Array.isArray(data.items) ||
        !data.items.every(item =>
            typeof item?.feedback_id === "string" && item.feedback_id.length > 0 &&
            typeof item.review_status === "string" && Object.prototype.hasOwnProperty.call(reviewLabels, item.review_status) &&
            validTimestamp(item.reviewed_at) && (item.read_at === null || validTimestamp(item.read_at))
        ) ||
        new Set(data.items.map(item => item.feedback_id)).size !== data.items.length ||
        (data.items.length === 0 && data.unread_count > 0) ||
        data.items.filter(item => item.read_at === null).length !== Math.min(data.unread_count, data.items.length)
    ) {
        throw new Error("Format notifikasi pengguna tidak valid");
    }
    return data;
}

interface BellControls {
    open: boolean;
    onToggle: () => void;
}

function NotificationBell({ open, onToggle, unreadCount, actions, children }: BellControls & {
    unreadCount?: number;
    actions?: ReactNode;
    children: ReactNode;
}) {
    const unread = unreadCount ?? 0;
    return (
        <>
            <button type="button" onClick={onToggle}
                className="relative rounded-xl border border-white/60 bg-white/40 p-2 text-slate-500 backdrop-blur-md transition hover:bg-white/70 hover:text-emerald-800"
                title="Notifikasi"
                aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : "Notifikasi"}
                aria-expanded={open} aria-controls={open ? "user-notifications" : undefined}>
                <Bell aria-hidden="true" className="size-4" />
                {unread > 0 && (
                    <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white ring-2 ring-white">
                        {unread > 9 ? "9+" : unread}
                    </span>
                )}
            </button>
            {open && (
                <section id="user-notifications" aria-labelledby="user-notifications-title"
                    className="fixed inset-x-3 top-[70px] z-50 w-auto overflow-hidden rounded-2xl border border-white bg-white/95 text-xs text-slate-700 shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/5 backdrop-blur-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-2rem)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 px-4 py-3">
                        <h2 id="user-notifications-title" className="font-bold text-emerald-950">Notifikasi</h2>
                        {actions}
                    </div>
                    {children}
                </section>
            )}
        </>
    );
}

function sessionToken() {
    return typeof window === "undefined" ? null : localStorage.getItem("token");
}

function AccountNotifications({ open, onToggle, onClose }: BellControls & { onClose: () => void }) {
    const router = useRouter();
    const [token] = useState(sessionToken);
    const [sessionChanged, setSessionChanged] = useState(false);
    const [state, setState] = useState<NotificationState>({ status: "loading" });
    const [revision, setRevision] = useState(0);
    const [saving, setSaving] = useState(false);
    const [readFailed, setReadFailed] = useState(false);
    const readRequest = useRef<AbortController | null>(null);

    useEffect(() => {
        const invalidate = () => {
            if (sessionToken() !== token) {
                readRequest.current?.abort();
                setSessionChanged(true);
            }
        };
        window.addEventListener("storage", invalidate);
        window.addEventListener("auth:session-expired", invalidate);
        return () => {
            window.removeEventListener("storage", invalidate);
            window.removeEventListener("auth:session-expired", invalidate);
            readRequest.current?.abort();
        };
    }, [token]);

    useEffect(() => {
        if (!token || sessionChanged || sessionToken() !== token) return;
        const controller = new AbortController();
        const current = () => !controller.signal.aborted && sessionToken() === token;
        async function load() {
            try {
                const response = await apiClient.get<unknown>(ENDPOINT, { signal: controller.signal });
                if (current()) setState({ status: "ready", data: readNotifications(response.data) });
            } catch {
                if (current()) setState({ status: "error" });
            }
        }
        void load();
        return () => controller.abort();
    }, [revision, sessionChanged, token]);

    const refresh = () => {
        if (sessionToken() !== token) {
            setSessionChanged(true);
            return;
        }
        setReadFailed(false);
        setState({ status: "loading" });
        setRevision(version => version + 1);
    };

    const markRead = async (items: ReviewNotification[]) => {
        if (!items.length || !token || sessionChanged || sessionToken() !== token || readRequest.current) return false;
        const controller = new AbortController();
        readRequest.current = controller;
        const current = () => !controller.signal.aborted && sessionToken() === token;
        setSaving(true);
        setReadFailed(false);
        try {
            const response = await apiClient.patch(`${ENDPOINT}/read`, {
                items: items.map(({ feedback_id, reviewed_at }) => ({ feedback_id, reviewed_at })),
            }, { signal: controller.signal });
            if (!current()) return false;
            if (response.status !== 204) throw new Error("Status baca belum dikonfirmasi");
            refresh();
            return true;
        } catch {
            if (current()) setReadFailed(true);
            return false;
        } finally {
            readRequest.current = null;
            if (current()) setSaving(false);
        }
    };

    const openFeedback = async (item: ReviewNotification) => {
        if (item.read_at === null && !(await markRead([item]))) return;
        if (sessionToken() !== token) return;
        onClose();
        router.push("/feedback");
    };

    const active = Boolean(token) && !sessionChanged && sessionToken() === token;
    const data = active && state.status === "ready" ? state.data : null;
    const visibleUnread = data?.items.filter(item => item.read_at === null) ?? [];
    return (
        <NotificationBell open={open} onToggle={() => {
            if (!open && state.status !== "loading" && !readRequest.current) refresh();
            onToggle();
        }} unreadCount={data?.unread_count} actions={visibleUnread.length > 0 && (
            <button type="button" disabled={saving} onClick={() => void markRead(visibleUnread)}
                className="inline-flex items-center gap-1 rounded text-[11px] font-semibold text-emerald-700 hover:text-emerald-950 disabled:opacity-50">
                <CheckCheck aria-hidden="true" className="size-3.5" />
                Tandai yang tampil dibaca
            </button>
        )}>
            <div className="max-h-80 overflow-y-auto p-1.5" aria-busy={active && (state.status === "loading" || saving)}>
                {!active && (
                    <p role="status" className="px-3 py-7 text-center text-slate-600">Sesi berubah. Muat ulang halaman untuk melihat notifikasi.</p>
                )}
                {active && state.status === "loading" && (
                    <p role="status" className="px-3 py-7 text-center text-slate-600">Memuat notifikasi…</p>
                )}
                {active && state.status === "error" && (
                    <div className="px-3 py-6 text-center">
                        <p role="alert" className="text-rose-800">Gagal memuat notifikasi.</p>
                        <button type="button" onClick={refresh} className="mt-2 font-semibold text-emerald-800 underline">Coba lagi</button>
                    </div>
                )}
                {active && readFailed && (
                    <p role="alert" className="m-2 rounded-lg bg-rose-50 p-2 text-rose-800">Status baca belum bisa dikonfirmasi. Coba lagi.</p>
                )}
                {data?.items.length === 0 && (
                    <p className="px-3 py-7 text-center text-slate-600">Belum ada notifikasi</p>
                )}
                {data?.items.map(item => (
                    <button key={item.feedback_id} type="button" disabled={saving}
                        onClick={() => void openFeedback(item)}
                        className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-emerald-50 disabled:opacity-60 ${item.read_at === null ? "bg-emerald-50/60" : ""}`}>
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700">
                            <MessageSquareQuote aria-hidden="true" className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">
                            <span className="block break-words font-semibold text-emerald-950">{reviewLabels[item.review_status]}</span>
                            <time dateTime={item.reviewed_at} className="mt-0.5 block text-[11px] text-slate-600">
                                {reviewDate.format(new Date(item.reviewed_at))} WIB
                            </time>
                        </span>
                        {item.read_at === null && (
                            <span className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-600">
                                <span className="sr-only">Belum dibaca</span>
                            </span>
                        )}
                    </button>
                ))}
            </div>
        </NotificationBell>
    );
}

export default function UserNotifications({ guest, userId, onSignIn, open, onToggle, onClose }: BellControls & {
    guest: boolean;
    userId?: string;
    onSignIn?: () => void;
    onClose: () => void;
}) {
    if (!guest && userId) {
        return <AccountNotifications key={userId} open={open} onToggle={onToggle} onClose={onClose} />;
    }
    return (
        <NotificationBell open={open} onToggle={onToggle}>
            {guest ? (
                <div className="px-4 py-8 text-center">
                    <p className="text-slate-600">Masuk untuk melihat notifikasi tinjauan feedback Anda.</p>
                    <button type="button" onClick={() => { onClose(); onSignIn?.(); }}
                        className="mt-3 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-1.5 text-[11px] font-semibold text-white hover:from-emerald-700 hover:to-teal-700">
                        Masuk Akun
                    </button>
                </div>
            ) : <p role="status" className="px-3 py-7 text-center text-slate-600">Memeriksa sesi…</p>}
        </NotificationBell>
    );
}
