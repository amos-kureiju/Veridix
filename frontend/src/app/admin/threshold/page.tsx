"use client";

import { Loader2, LockKeyhole, RefreshCw } from "lucide-react";
import { useAdminModelRules } from "@/components/layout/AdminModelRulesProvider";

export default function AdminThresholdPage() {
    const { state, reload } = useAdminModelRules();
    const settings = state.status === "ready" ? state.data : null;
    const loading = state.status === "loading";
    const formattedThreshold = settings?.threshold.toLocaleString("id-ID", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 20,
    });

    return (
        <div className="space-y-5 pb-6">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="mt-0.5 h-9 w-1 shrink-0 rounded-full bg-emerald-600" />
                <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900">Aturan Keputusan Model</h2>
                    <p className="mt-1 text-sm text-slate-600">Konfigurasi server untuk menilai klaim dan segmen naskah.</p>
                </div>
            </div>

            <section aria-labelledby="model-config-title" aria-busy={loading}
                className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-2xs sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                        <h3 id="model-config-title" className="font-bold text-slate-900">Konfigurasi model</h3>
                        {settings && (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">
                                <LockKeyhole aria-hidden="true" className="size-3.5" /> Hanya baca
                            </span>
                        )}
                    </div>
                    <button type="button" onClick={reload} disabled={loading}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50">
                        <RefreshCw aria-hidden="true" className="size-4" />
                        {state.status === "error" ? "Coba lagi" : "Muat ulang"}
                    </button>
                </div>

                {loading && (
                    <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-600">
                        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                        Memuat konfigurasi aturan model…
                    </p>
                )}
                {state.status === "error" && (
                    <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                        {state.message}
                    </p>
                )}
                {settings && (
                    <>
                        <p className="mt-4 text-sm font-semibold text-emerald-950">{settings.model_label}</p>
                        <p className="mt-0.5 break-all text-xs text-slate-600">{settings.model_name}</p>
                        <dl className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-emerald-100 bg-emerald-100 md:grid-cols-3">
                            <div className="min-w-0 bg-emerald-50/90 p-4">
                                <dt className="text-xs font-semibold text-emerald-900">Ambang per seed</dt>
                                <dd className="mt-1 break-all font-mono text-2xl font-bold text-emerald-950">
                                    ≥ {formattedThreshold}
                                </dd>
                            </div>
                            <div className="min-w-0 bg-slate-50 p-4">
                                <dt className="text-xs font-semibold text-slate-600">Aturan voting</dt>
                                <dd className="mt-1 text-lg font-bold text-slate-900">
                                    {settings.decision_rule === "unanimous" ? "Suara bulat" : "Mayoritas"}
                                </dd>
                            </div>
                            <div className="min-w-0 bg-slate-50 p-4">
                                <dt className="text-xs font-semibold text-slate-600">Seed model</dt>
                                <dd className="mt-1 text-lg font-bold text-slate-900">{settings.seeds.length} seed</dd>
                                <dd className="mt-0.5 break-words font-mono text-xs text-slate-600">{settings.seeds.join(" · ")}</dd>
                            </div>
                        </dl>
                    </>
                )}
            </section>

            {settings && (
                <section aria-labelledby="model-votes-title" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-2xs sm:p-6">
                    <h3 id="model-votes-title" className="font-bold text-slate-900">Keputusan berdasarkan suara</h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">
                        Seed dengan skor kelas hoaks yang mencapai ambang memberi satu suara berpola hoaks.
                    </p>
                    <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
                        <table className="w-full text-left text-sm" aria-labelledby="model-votes-title">
                            <thead className="bg-slate-50 text-slate-700">
                                <tr>
                                    <th scope="col" className="px-3 py-2.5 text-xs font-semibold sm:px-4">Suara berpola hoaks</th>
                                    <th scope="col" className="px-3 py-2.5 text-xs font-semibold sm:px-4">Keputusan model</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                                {settings.outcomes.map(outcome => (
                                    <tr key={outcome.hoax_votes}>
                                        <th scope="row" className="whitespace-nowrap px-3 py-3 font-mono text-slate-800 sm:px-4">
                                            {outcome.hoax_votes}/{settings.seeds.length}
                                        </th>
                                        <td className="px-3 py-3 sm:px-4">
                                            <span className={`inline-block rounded-lg px-2 py-1 text-xs font-semibold ${outcome.status === "ambigu"
                                                ? "bg-amber-50 text-amber-900"
                                                : "bg-slate-100 text-slate-800"}`}>
                                                {outcome.label}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p className="mt-4 text-xs leading-relaxed text-slate-600">
                        Keputusan menunjukkan kemiripan pola bahasa. Gunakan sumber tepercaya untuk memeriksa kebenaran klaim.
                    </p>
                </section>
            )}
        </div>
    );
}
