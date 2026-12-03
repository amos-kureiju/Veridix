"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { isAxiosError } from "axios";
import { apiClient } from "@/lib/apiClient";
import type { AdminModelRules } from "@/types/admin";

type RulesState =
    | { status: "loading" }
    | { status: "ready"; data: AdminModelRules }
    | { status: "error"; message: string };

interface ModelRulesContextValue {
    state: RulesState;
    reload: () => void;
}

const ModelRulesContext = createContext<ModelRulesContextValue | null>(null);

function readRules(payload: unknown): AdminModelRules {
    const response = payload as { status?: unknown; data?: Partial<AdminModelRules> } | null;
    const data = response?.data;
    if (
        response?.status !== "success" || !data ||
        typeof data.threshold !== "number" || !Number.isFinite(data.threshold) ||
        data.threshold < 0 || data.threshold > 1 || data.comparison !== ">=" ||
        data.editable !== false ||
        (data.decision_rule !== "unanimous" && data.decision_rule !== "majority") ||
        typeof data.model_name !== "string" || !data.model_name.trim() ||
        typeof data.model_label !== "string" || !data.model_label.trim() ||
        !Array.isArray(data.seeds) || !data.seeds.length ||
        !data.seeds.every(seed => Number.isSafeInteger(seed) && seed >= 0) ||
        new Set(data.seeds).size !== data.seeds.length ||
        !Array.isArray(data.outcomes) || data.outcomes.length !== data.seeds.length + 1 ||
        !data.outcomes.every((outcome, votes) =>
            outcome?.hoax_votes === votes &&
            (outcome.status === "dinilai" || outcome.status === "ambigu") &&
            typeof outcome.label === "string" && outcome.label.trim()
        )
    ) {
        throw new Error("Format aturan model tidak valid");
    }
    return data as AdminModelRules;
}

export function AdminModelRulesProvider({ children }: { children: ReactNode }) {
    const [state, setState] = useState<RulesState>({ status: "loading" });
    const [reloadVersion, setReloadVersion] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                const response = await apiClient.get<unknown>("/api/v1/admin/threshold", {
                    signal: controller.signal,
                });
                if (!controller.signal.aborted) {
                    setState({ status: "ready", data: readRules(response.data) });
                }
            } catch (error: unknown) {
                if (controller.signal.aborted) return;
                const detail = isAxiosError<{ detail?: unknown }>(error)
                    ? error.response?.data?.detail
                    : undefined;
                setState({
                    status: "error",
                    message: typeof detail === "string" && detail.trim()
                        ? detail
                        : "Konfigurasi aturan model belum dapat dimuat. Coba lagi.",
                });
            }
        }

        void load();
        return () => controller.abort();
    }, [reloadVersion]);

    const reload = () => {
        setState({ status: "loading" });
        setReloadVersion(version => version + 1);
    };

    return <ModelRulesContext.Provider value={{ state, reload }}>{children}</ModelRulesContext.Provider>;
}

export function useAdminModelRules() {
    const rules = useContext(ModelRulesContext);
    if (!rules) throw new Error("AdminModelRulesProvider belum dipasang");
    return rules;
}
