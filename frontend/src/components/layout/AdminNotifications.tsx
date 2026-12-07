"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, MessageSquare } from "lucide-react";
import { apiClient } from "@/lib/apiClient";

interface FeedbackNotification {
    feedback_id: string;
    author_name: string;
    created_at: string;
    read_at: string | null;
}

interface NotificationsData {
    unread_count: number;
    items: FeedbackNotification[];
}

type NotificationsState =
    | { status: "loading" | "error" }
    | { status: "ready"; data: NotificationsData };

const ENDPOINT = "/api/v1/admin/notifications";
const sentAt = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta",
});

function validTimestamp(value: unknown): value is string {
    return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function readNotifications(payload: unknown): NotificationsData {
    const response = payload as { status?: unknown; data?: NotificationsData } | null;
    const data = response?.data;
    if (
        response?.status !== "success" || !data ||
        !Number.isSafeInteger(data.unread_count) || data.unread_count < 0 ||
        !Array.isArray(data.items) ||
        !data.items.every(item =>
            typeof item?.feedback_id === "string" && item.feedback_id.length > 0 &&
            typeof item.author_name === "string" && validTimestamp(item.created_at) &&
            (item.read_at === null || validTimestamp(item.read_at))
        ) ||
        new Set(data.items.map(item => item.feedback_id)).size !== data.items.length ||
        (data.items.length === 0 && data.unread_count > 0) ||
        data.items.filter(item => item.read_at === null).length !== Math.min(data.unread_count, data.items.length)
    ) {
        throw new Error("Format notifikasi admin tidak valid");
    }
    return data;
}

interface AdminNotificationsProps {
    open: boolean;
    onToggle: () => void;
    onClose: () => void;
}

export default function AdminNotifications({ open, onToggle, onClose }: AdminNotificationsProps) {
    const router = useRouter();
    const [state, setState] = useState<NotificationsState>({ status: "loading" });
    const [revision, setRevision] = useState(0);
    const [saving, setSaving] = useState(false);
    const [readFailed, setReadFailed] = useState(false);
    const readRequest = useRef<AbortController | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await apiClient.get<unknown>(ENDPOINT, { signal: controller.signal });
                if (!controller.signal.aborted) {
                    setState({ status: "ready", data: readNotifications(response.data) });
                }
            } catch {
                if (!controller.signal.aborted) setState({ status: "error" });
            }
        }
        void load();
        return () => controller.abort();
    }, [revision]);

    useEffect(() => () => readRequest.current?.abort(), []);

    const refresh = () => {
        setReadFailed(false);
        setState({ status: "loading" });
        setRevision(version => version + 1);
    };

    const markRead = async (feedbackIds: string[]) => {
        if (!feedbackIds.length || readRequest.current || state.status !== "ready") return false;
        const controller = new AbortController();
        readRequest.current = controller;
        setSaving(true);
        setReadFailed(false);
        try {
            const response = await apiClient.patch(
                `${ENDPOINT}/read`, { feedback_ids: feedbackIds }, { signal: controller.signal },
            );
            if (controller.signal.aborted) return false;
            if (response.status !== 204) throw new Error("Status baca belum dikonfirmasi");
            refresh();
            return true;
        } catch {
            if (!controller.signal.aborted) setReadFailed(true);
            return false;
        } finally {
            readRequest.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    };

    const openFeedback = async (item: FeedbackNotification) => {
        if (item.read_at === null && !(await markRead([item.feedback_id]))) return;
        onClose();
        router.push("/admin/feedback");
    };

    const data = state.status === "ready" ? state.data : null;
    const unreadCount = data?.unread_count ?? null;
    const visibleUnread = data?.items.filter(item => item.read_at === null) ?? [];

    return (
        <>
            <button
                type="button"
                onClick={() => {
                    if (!open && state.status !== "loading" && !readRequest.current) refresh();
                    onToggle();
                }}
                className="relative rounded-xl border border-white/60 bg-white/40 p-2 text-slate-500 backdrop-blur-md transition hover:bg-white/70 hover:text-emerald-800"
                title="Notifikasi admin"
                aria-label={unreadCount ? `Notifikasi admin, ${unreadCount} belum dibaca` : "Notifikasi admin"}
                aria-expanded={open}
                aria-controls={open ? "admin-notifications" : undefined}
            >
                <Bell aria-hidden="true" className="h-4 w-4" />
                {unreadCount !== null && unreadCount > 0 && (
                    <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white ring-2 ring-white">
                        {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                )}
            </button>

            {open && (
                <section id="admin-notifications" aria-labelledby="admin-notifications-title"
                    className="fixed inset-x-3 top-[70px] z-50 w-auto overflow-hidden rounded-2xl border border-white bg-white/95 text-xs text-slate-700 shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/5 backdrop-blur-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-2rem)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 px-4 py-3">
                        <h2 id="admin-notifications-title" className="font-bold text-emerald-950">Notifikasi</h2>
                        {visibleUnread.length > 0 && (
                            <button type="button" disabled={saving}
                                onClick={() => void markRead(visibleUnread.map(item => item.feedback_id))}
                                className="inline-flex items-center gap-1 rounded text-[11px] font-semibold text-emerald-700 hover:text-emerald-950 disabled:opacity-50">
                                <CheckCheck aria-hidden="true" className="size-3.5" />
                                Tandai yang tampil dibaca
                            </button>
                        )}
                    </div>

                    <div className="max-h-80 overflow-y-auto p-1.5" aria-busy={state.status === "loading" || saving}>
                        {state.status === "loading" && (
                            <p role="status" className="px-3 py-7 text-center text-slate-600">Memuat notifikasi…</p>
                        )}
                        {state.status === "error" && (
                            <div className="px-3 py-6 text-center">
                                <p role="alert" className="text-rose-800">Gagal memuat notifikasi.</p>
                                <button type="button" onClick={refresh} className="mt-2 font-semibold text-emerald-800 underline">Coba lagi</button>
                            </div>
                        )}
                        {readFailed && (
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
                                    <MessageSquare aria-hidden="true" className="size-4" />
                                </span>
                                <span className="min-w-0 flex-1 leading-snug">
                                    <span className="block break-words font-semibold text-emerald-950">Masukan dari {item.author_name}</span>
                                    <time dateTime={item.created_at} className="mt-0.5 block text-[11px] text-slate-600">
                                        {sentAt.format(new Date(item.created_at))} WIB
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
                </section>
            )}
        </>
    );
}
