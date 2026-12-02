"use client";

import { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/apiClient";
import type { GlobalStats, AdminLogItem, DataTren, PeriodeTren } from "@/types/admin";

const PERIODE_TREN: readonly PeriodeTren[] = ["minggu", "bulan", "tahun"];

function isDateKey(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isDataTren(value: unknown): value is DataTren {
    if (!value || typeof value !== "object") return false;
    const periods = value as Record<string, unknown>;
    return PERIODE_TREN.every((period) => {
        const series = periods[period];
        if (!Array.isArray(series) || series.length === 0) return false;
        let lastEnd = "";
        for (const point of series) {
            if (!isDateKey(point?.start_date) || !isDateKey(point?.end_date) ||
                point.start_date > point.end_date || point.start_date <= lastEnd ||
                !isCount(point.non_hoax) || !isCount(point.hoax)) return false;
            lastEnd = point.end_date;
        }
        return true;
    });
}

export function useAdminDashboard() {
    const [stats, setStats] = useState<GlobalStats | null>(null);
    const [recentLogs, setRecentLogs] = useState<AdminLogItem[]>([]);
    const [threshold, setThreshold] = useState<number | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    // --- PERBAIKAN AUDIT: Pisahkan status error pengambilan log ---
    const [logsError, setLogsError] = useState<string | null>(null);

    const fetchDashboardData = useCallback(async () => {
        setLoading(true);
        setError(null);
        setLogsError(null);

        try {
            // 1. Ambil Statistik Utama
            const resStats = await apiClient.get<any>("/api/v1/admin/stats");
            const statsData = resStats.data?.data || resStats.data;
            setStats(statsData);

            const activeThreshold = statsData?.active_threshold;
            setThreshold(
                typeof activeThreshold === "number" &&
                    Number.isFinite(activeThreshold) &&
                    activeThreshold >= 0 &&
                    activeThreshold <= 1
                    ? activeThreshold
                    : null
            );

            // 2. Ambil Log Terkini (Validasi kontrak array ketat & pesan error jaringan riil)
            try {
                const resLogs = await apiClient.get<any>("/api/v1/admin/logs/recent");
                const logsData = resLogs.data?.data ?? resLogs.data;

                if (Array.isArray(logsData)) {
                    setRecentLogs(logsData);
                } else {
                    // Jangan samarkan sebagai data kosong jika format server keliru
                    setLogsError("Format data log dari server tidak valid (diharapkan array).");
                    setRecentLogs([]);
                }
            } catch (err: any) {
                // Tangkap detail backend atau pesan jaringan (misal: "Network Error" jika server mati)
                const logErrMessage =
                    err.response?.data?.detail ||
                    err.message ||
                    "Gagal memuat log aktivitas terkini dari server.";
                setLogsError(logErrMessage);
                setRecentLogs([]);
            }

        } catch (err: any) {
            const message = err.response?.data?.detail || "Gagal memuat data statistik dari server.";
            setError(message);
            setRecentLogs([]);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchDashboardData();
    }, [fetchDashboardData]);

    const updateThreshold = async (newValue: number) => {
        try {
            await apiClient.put("/api/v1/admin/threshold", { new_threshold: newValue });
            setThreshold(newValue);
            setStats((prev: any) => (prev ? { ...prev, active_threshold: newValue } : null));
            return { success: true, message: "Threshold AI berhasil diperbarui ke server." };
        } catch (err: any) {
            const message = err.response?.data?.detail || "Gagal menyimpan perubahan threshold ke server.";
            return { success: false, message };
        }
    };

    const rawTrends = stats?.detection_trends;
    const trends = isDataTren(rawTrends) ? rawTrends : null;
    const trendError = rawTrends !== undefined && !trends ? "Format data tren dari server tidak valid." : null;

    return {
        stats,
        trends,
        trendError,
        recentLogs,
        threshold,
        loading,
        error,
        logsError, // Ditampilkan ke UI agar kegagalan log transparan
        updateThreshold,
        reload: fetchDashboardData,
    };
}
