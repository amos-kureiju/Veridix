"use client";

import TrendChart from "@/components/admin/TrendChart";
import { useAdminDashboard } from "@/hooks/useAdminDashboard";
import {
    ShieldAlert,
    CheckCircle,
    Clock,
    LockKeyhole,
    RefreshCw,
    Eye,
    Download,
    Users,
} from "lucide-react";
import Link from "@/components/shared/NavigationLink";

/* Gaya bersama: satu warna hijau (emerald) + netral slate */
const CARD = "bg-white border border-slate-200/80 rounded-3xl shadow-2xs";
const CHIP = "w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-100";
const LABEL = "text-[11px] font-bold text-slate-400 uppercase tracking-wider";
const PILL = "text-xs font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60";
const PERCENT = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 1 });
const SECONDS = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const DAY = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });

function formatCount(value: number | null | undefined) {
    return value?.toLocaleString("id-ID") ?? "—";
}

export default function AdminDashboardPage() {
    const { stats, trends, trendError, recentLogs, threshold, loading, logsError, error, reload } = useAdminDashboard();
    const formattedThreshold = threshold?.toLocaleString("id-ID", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 20,
    });

    const totalDetections = stats?.total_detections ?? null;
    const todayDetections = stats?.total_detections_today ?? null;
    const hoaxDetections = stats?.total_hoaxes ?? null;
    const hoaxRatio = totalDetections !== null && totalDetections > 0 && hoaxDetections !== null
        ? PERCENT.format(hoaxDetections / totalDetections) : null;
    const pendingFeedback = stats?.feedbacks.pending_review ?? null;
    const totalFeedback = stats?.feedbacks.total ?? null;
    const averageLatency = stats?.average_latency_seconds ?? null;
    const weekly = trends?.minggu;
    const maxDailyHoax = Math.max(0, ...(weekly?.map(point => point.hoax) ?? []));
    const loadingMetrics = loading && !stats && !error;
    const trendMessage = error || trendError ? "Gagal memuat tren harian." : "Data tren harian belum tersedia.";
    const logs = recentLogs;

    return (
        <div className="space-y-6 pb-6">
            {error && (
                <div role="alert" className="p-4 bg-rose-50 border border-rose-200/80 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-rose-800 text-xs shadow-xs">
                    <div className="flex items-center gap-2 min-w-0">
                        <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>{error}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => void reload()}
                        className="font-bold underline hover:text-rose-950 transition cursor-pointer shrink-0"
                    >
                        Coba Lagi
                    </button>
                </div>
            )}

            {/* 1. HERO BANNER */}
            <div className="dashboard-hero-banner relative overflow-hidden bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-800 rounded-3xl p-5 sm:p-8 text-white shadow-md border border-emerald-900/50">
                <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#6ee7b7_1px,transparent_1px)] [background-size:16px_16px] pointer-events-none" />
                <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-emerald-400/20 blur-3xl pointer-events-none" />

                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5 sm:gap-6">
                    <div>
                        <span className="text-[11px] font-bold tracking-widest text-emerald-300 uppercase">
                            METRIK MONITORING GLOBAL
                        </span>
                        <div className="flex flex-wrap items-baseline gap-2.5 sm:gap-3 mt-1">
                            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight font-sans">
                                {formatCount(totalDetections)}
                            </h2>
                            {todayDetections !== null && (
                                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-white/10 text-emerald-200 border border-white/15">
                                    {formatCount(todayDetections)} deteksi hari ini (WIB)
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-emerald-100/70 mt-2 max-w-md leading-relaxed">
                            {loadingMetrics ? "Memuat metrik…" : "Total deteksi yang tersimpan di riwayat sistem."}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
                        <button type="button" onClick={() => void reload()} disabled={loading}
                            aria-label="Segarkan metrik" title="Segarkan metrik"
                            className="flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold px-4 py-2.5 rounded-xl border border-white/15 transition disabled:opacity-50">
                            <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? "motion-safe:animate-spin" : ""}`} />
                            Segarkan
                        </button>
                        <Link
                            href="/admin/threshold"
                            className="flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold px-4 py-2.5 rounded-xl border border-white/15 backdrop-blur-xs transition"
                        >
                            <LockKeyhole aria-hidden="true" className="w-3.5 h-3.5 text-emerald-300" />
                            <span>{formattedThreshold ? `Ambang ≥ ${formattedThreshold}` : "Aturan Model"}</span>
                        </Link>

                        <Link
                            href="/admin/export"
                            className="flex items-center gap-2 bg-emerald-400 hover:bg-emerald-300 text-emerald-950 text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-lg shadow-emerald-950/30"
                        >
                            <Download className="w-3.5 h-3.5" />
                            <span>Ekspor Rekap</span>
                        </Link>
                    </div>
                </div>
            </div>

            {/* 2. TIGA KARTU METRIK */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">

                {/* Deteksi berpola hoaks */}
                <div className={`${CARD} p-4 sm:p-6 flex flex-col justify-between`}>
                    <div>
                        <div className="flex items-center justify-between gap-2 pb-3">
                            <div className="flex items-center gap-2">
                                <span className={LABEL}>DETEKSI BERPOLA HOAKS</span>
                            </div>
                            <div className={CHIP}><ShieldAlert className="w-4 h-4" /></div>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-2 mt-1">
                            <h3 className="text-2xl font-bold text-slate-900 font-sans">{formatCount(hoaxDetections)}</h3>
                            {hoaxRatio !== null && (
                                <span className={PILL}>{hoaxRatio} dari {formatCount(totalDetections)} deteksi tercatat</span>
                            )}
                        </div>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-100">
                        {weekly ? (
                            <>
                                <p className="mb-2 text-[11px] text-slate-600">Jumlah per hari (WIB)</p>
                                <ul aria-label="Deteksi berpola hoaks per hari" className="dashboard-meter flex gap-1.5">
                                    {weekly.map(point => {
                                        const date = DAY.format(new Date(`${point.start_date}T00:00:00Z`));
                                        const height = maxDailyHoax > 0 ? point.hoax / maxDailyHoax * 100 : 0;
                                        return (
                                            <li key={point.start_date} title={`${date}: ${formatCount(point.hoax)}`}
                                                className="flex min-w-0 flex-1 flex-col items-center gap-1 text-[10px] tabular-nums text-slate-600">
                                                <div className="flex h-8 w-full items-end rounded-sm bg-slate-100" aria-hidden="true">
                                                    <div className="w-full rounded-sm bg-emerald-500" style={{ height: `${height}%` }} />
                                                </div>
                                                <span><span className="sr-only">{date}, </span>{formatCount(point.hoax)}</span>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </>
                        ) : (
                            <p className="text-xs text-slate-500">
                                {loadingMetrics ? "Memuat tren harian…" : trendMessage}
                            </p>
                        )}
                    </div>
                </div>

                {/* Feedback */}
                <div className={`${CARD} p-4 sm:p-6 flex flex-col justify-between`}>
                    <div>
                        <div className="flex items-center justify-between gap-2 pb-3">
                            <span className={LABEL}>MASUKAN PENGGUNA</span>
                            <div className={CHIP}><Clock className="w-4 h-4" /></div>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-2 mt-1">
                            <h3 className="text-2xl font-bold text-slate-900 font-sans">{formatCount(pendingFeedback)}</h3>
                            <span className={PILL}>Menunggu tinjauan</span>
                        </div>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">
                            {totalFeedback === null ? "Total masukan belum tersedia" : `${formatCount(totalFeedback)} masukan tersimpan`}
                        </span>
                        <Link href="/admin/feedback" className="font-bold text-emerald-700 hover:underline">
                            Kelola Sekarang →
                        </Link>
                    </div>
                </div>

                {/* Akun aktif dan latensi deteksi */}
                <div className={`${CARD} p-4 sm:p-6 flex flex-col justify-between`}>
                    <div>
                        <div className="flex items-center justify-between pb-3">
                            <span className={LABEL}>AKUN PENGGUNA AKTIF</span>
                            <div className={CHIP}><Users className="w-4 h-4" /></div>
                        </div>
                        <h3 className="mt-1 text-2xl font-bold text-slate-900 font-sans">{formatCount(stats?.active_users_count)}</h3>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500">
                        {averageLatency === null
                            ? "Latensi analisis belum tersedia"
                            : `Rata-rata latensi analisis ${SECONDS.format(averageLatency)} detik`}
                    </div>
                </div>
            </div>

            <TrendChart data={trends} isLoading={loadingMetrics} error={error || trendError} />

            {/* 4. TABEL LOG */}
            <div className={`${CARD} overflow-hidden`}>

                <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                    <div>
                        <h3 className="text-base font-bold text-slate-900 leading-tight">Log Inferensi Terkini</h3>
                        <p className="text-xs text-slate-400 mt-0.5">Aktivitas deteksi masyarakat yang masuk secara real-time.</p>
                    </div>

                    <Link
                        href="/admin/logs"
                        className="self-start sm:self-auto shrink-0 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-100 rounded-xl transition"
                    >
                        Lihat Semua Log
                    </Link>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                        <thead>
                            <tr className="border-b border-slate-100 bg-emerald-50/60 text-emerald-700 font-bold uppercase tracking-wider text-[10px]">
                                <th className="py-3.5 px-4 sm:px-6">Identitas Pengguna</th>
                                <th className="py-3.5 px-4 sm:px-6">Cuplikan Berita</th>
                                <th className="py-3.5 px-4 sm:px-6">Sub-Topik</th>
                                <th className="py-3.5 px-4 sm:px-6">Vonis IndoBERT</th>
                                <th className="py-3.5 px-4 sm:px-6">Keyakinan</th>
                                <th className="py-3.5 px-4 sm:px-6 text-right">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {/* PERBAIKAN AUDIT: Penanganan transparan status log (Error vs Kosong vs Data) */}
                            {logsError ? (
                                <tr>
                                    <td colSpan={6} className="py-8 px-6 text-center bg-rose-50/60 border-y border-rose-100">
                                        <div className="flex flex-col items-center justify-center gap-1.5 text-rose-800">
                                            <span className="font-semibold text-xs">⚠️ {logsError}</span>
                                            <button
                                                type="button"
                                                onClick={() => reload()}
                                                className="text-[11px] font-bold underline text-rose-900 hover:text-rose-950 cursor-pointer"
                                            >
                                                Coba Muat Ulang Log
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ) : logs.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="py-10 text-center text-slate-400">
                                        {loading ? "Memuat log..." : "Belum ada log inferensi yang tercatat."}
                                    </td>
                                </tr>
                            ) : null}

                            {!logsError && logs.map((log) => {
                                const isHoax = log.prediction === "HOAKS";
                                return (
                                    <tr key={log.id} className="hover:bg-emerald-50/50 transition">
                                        <td className="py-4 px-4 sm:px-6 font-mono text-slate-600 whitespace-nowrap">
                                            {log.user_identifier}
                                        </td>
                                        <td className="py-4 px-4 sm:px-6 font-medium text-slate-800 max-w-xs truncate">
                                            {log.text_snippet}
                                        </td>
                                        <td className="py-4 px-4 sm:px-6 whitespace-nowrap">
                                            <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded-lg text-[11px] font-medium border border-slate-200">
                                                {log.political_topic}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 sm:px-6 whitespace-nowrap">
                                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${isHoax
                                                ? "bg-emerald-900 text-white"
                                                : "bg-emerald-50 text-emerald-700 border border-emerald-200/60"
                                                }`}>
                                                {isHoax ? <ShieldAlert className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                                                {log.prediction}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 sm:px-6">
                                            <div className="flex items-center gap-2.5">
                                                <span className="font-mono font-semibold text-slate-700 w-12">
                                                    {(log.confidence_score * 100).toFixed(1)}%
                                                </span>
                                                <div className="dashboard-meter h-1.5 w-16 rounded-full bg-slate-100 overflow-hidden">
                                                    <div
                                                        className={`h-full rounded-full ${isHoax ? "bg-emerald-800" : "bg-emerald-400"}`}
                                                        style={{ width: `${Math.min(log.confidence_score * 100, 100)}%` }}
                                                    />
                                                </div>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4 sm:px-6 text-right whitespace-nowrap">
                                            <button
                                                type="button"
                                                onClick={() => alert(`Inspeksi Log: ${log.id}`)}
                                                className="p-1.5 text-slate-400 hover:text-emerald-800 hover:bg-emerald-50 rounded-lg transition"
                                                title="Inspeksi LIME"
                                            >
                                                <Eye className="w-4 h-4" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

        </div>
    );
}
