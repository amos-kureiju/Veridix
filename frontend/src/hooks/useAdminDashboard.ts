"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { isAxiosError } from "axios";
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

function countOrNull(value: unknown, total: number | null = null) {
    return isCount(value) && (total === null || value <= total) ? value : null;
}

function readStats(payload: unknown): GlobalStats | null {
    const response = payload as { status?: unknown; data?: Partial<GlobalStats> } | null;
    const data = response?.data;
    if (response?.status !== "success" || !data || typeof data !== "object" || Array.isArray(data)) return null;

    const totalDetections = countOrNull(data.total_detections);
    const totalFeedback = countOrNull(data.feedbacks?.total);
    const threshold = data.active_threshold;
    const latency = data.average_latency_seconds;
    return {
        total_detections: totalDetections,
        total_detections_today: countOrNull(data.total_detections_today, totalDetections),
        total_hoaxes: countOrNull(data.total_hoaxes, totalDetections),
        feedbacks: {
            total: totalFeedback,
            pending_review: countOrNull(data.feedbacks?.pending_review, totalFeedback),
        },
        active_threshold: typeof threshold === "number" && Number.isFinite(threshold) && threshold >= 0 && threshold <= 1
            ? threshold : null,
        active_users_count: countOrNull(data.active_users_count),
        average_latency_seconds: typeof latency === "number" && Number.isFinite(latency) && latency >= 0
            ? latency : null,
        detection_trends: data.detection_trends,
    };
}

function errorMessage(error: unknown, fallback: string) {
    const detail = isAxiosError<{ detail?: unknown }>(error) ? error.response?.data?.detail : undefined;
    return typeof detail === "string" && detail.trim() ? detail : fallback;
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
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [logsError, setLogsError] = useState<string | null>(null);
    const request = useRef<AbortController | null>(null);

    const fetchDashboardData = useCallback(async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setLoading(true);
        setStats(null);
        setError(null);
        setLogsError(null);

        async function loadStats() {
            try {
                const response = await apiClient.get<unknown>("/api/v1/admin/stats", { signal });
                if (signal.aborted) return;
                const data = readStats(response.data);
                setStats(data);
                if (!data) setError("Format statistik dari server tidak valid.");
            } catch (error) {
                if (!signal.aborted) setError(errorMessage(error, "Gagal memuat data statistik dari server."));
            }
        }

        async function loadLogs() {
            try {
                const response = await apiClient.get<unknown>("/api/v1/admin/logs/recent", { signal });
                if (signal.aborted) return;
                const payload = response.data;
                const logs = (payload as { data?: unknown } | null)?.data ?? payload;
                if (!Array.isArray(logs)) {
                    setLogsError("Format data log dari server tidak valid (diharapkan array).");
                    setRecentLogs([]);
                    return;
                }
                setRecentLogs(logs);
            } catch (error) {
                if (signal.aborted) return;
                setLogsError(errorMessage(error, "Gagal memuat log aktivitas terkini dari server."));
                setRecentLogs([]);
            }
        }

        await Promise.all([loadStats(), loadLogs()]);
        if (!signal.aborted) setLoading(false);
    }, []);

    useEffect(() => {
        void fetchDashboardData();
        return () => request.current?.abort();
    }, [fetchDashboardData]);

    const rawTrends = stats?.detection_trends;
    const trends = isDataTren(rawTrends) ? rawTrends : null;
    const trendError = rawTrends !== undefined && !trends ? "Format data tren dari server tidak valid." : null;

    return {
        stats,
        trends,
        trendError,
        recentLogs,
        threshold: stats?.active_threshold ?? null,
        loading,
        error,
        logsError,
        reload: fetchDashboardData,
    };
}
