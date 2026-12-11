"use client";

import { useId, useMemo, useState } from "react";
import type { DataTren, PeriodeTren } from "@/types/admin";
import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";

interface TitikGrafik {
    label: string;
    tanggal: string;
    tidakHoaks: number;
    hoaks: number;
}

interface TrendChartProps {
    data: DataTren | null;
    isLoading?: boolean;
    error?: string | null;
}

// Nama kategori mengikuti keluaran model.
const WARNA = { tidakHoaks: "#22c55e", hoaks: "#ef4444" } as const;
const NAMA = { tidakHoaks: "Tidak Berpola Hoaks", hoaks: "Berpola Hoaks" } as const;
const OPSI_PERIODE: { nilai: PeriodeTren; teks: string }[] = [
    { nilai: "minggu", teks: "Minggu" },
    { nilai: "bulan", teks: "Bulan" },
    { nilai: "tahun", teks: "Tahun" },
];
// API mengirim tanggal kalender WIB tanpa jam. Gunakan UTC saat memformat tanggal tersebut.
const FORMAT_TANGGAL = new Intl.DateTimeFormat("id-ID", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const FORMAT_LABEL = {
    minggu: new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }),
    tahun: new Intl.DateTimeFormat("id-ID", { month: "short", timeZone: "UTC" }),
};

function tanggalLabel(value: string) {
    return new Date(`${value}T00:00:00Z`);
}

function rentangTanggal(start: string, end: string) {
    const first = FORMAT_TANGGAL.format(tanggalLabel(start));
    return start === end ? first : `${first} – ${FORMAT_TANGGAL.format(tanggalLabel(end))}`;
}

function PolaGaris({ id, warna }: { id: string; warna: string }) {
    return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <rect width="6" height="6" fill={warna} />
            <rect width="2" height="6" fill="#ffffff" fillOpacity={0.45} />
        </pattern>
    );
}

interface IsiTooltipProps {
    active?: boolean;
    payload?: ReadonlyArray<{ payload?: TitikGrafik }>;
}

function IsiTooltip({ active, payload }: IsiTooltipProps) {
    const titik = active ? payload?.[0]?.payload : undefined;
    if (!titik) return null;
    return (
        <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg">
            <p className="mb-1 font-medium">{titik.tanggal}</p>
            {(["tidakHoaks", "hoaks"] as const).map((kunci) => (
                <p key={kunci} className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: WARNA[kunci] }} />
                    <span>{NAMA[kunci]}</span>
                    <span className="ml-auto pl-3 font-semibold tabular-nums">{titik[kunci].toLocaleString("id-ID")}</span>
                </p>
            ))}
        </div>
    );
}

interface TickXProps {
    x?: number;
    y?: number;
    payload?: { value?: string };
    aktif?: string;
}

function TickX({ x = 0, y = 0, payload, aktif }: TickXProps) {
    const dipilih = payload?.value === aktif;
    return (
        <text
            x={x}
            y={y + 14}
            textAnchor="middle"
            fontSize={12}
            fill={dipilih ? "var(--dashboard-chart-active, #0f172a)" : "var(--dashboard-chart-label, #64748b)"}
            fontWeight={dipilih ? 700 : 400}
        >
            {payload?.value}
        </text>
    );
}

function Pesan({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex h-[260px] items-center justify-center text-sm text-slate-500">{children}</div>
    );
}

export default function TrendChart({
    data,
    isLoading = false,
    error = null,
}: TrendChartProps) {
    const idPola = useId().replace(/[^\w-]/g, "");
    const [periode, setPeriode] = useState<PeriodeTren>("minggu");
    const [aktif, setAktif] = useState<number | null>(null);
    const bucket = data?.[periode];
    const titik = useMemo(() => bucket?.map((point, index): TitikGrafik => ({
        label: periode === "bulan" ? `Pekan ${index + 1}` : FORMAT_LABEL[periode].format(tanggalLabel(point.start_date)),
        tanggal: rentangTanggal(point.start_date, point.end_date),
        tidakHoaks: point.non_hoax,
        hoaks: point.hoax,
    })), [bucket, periode]);

    function ubahPeriode(nilai: PeriodeTren) {
        setAktif(null);
        setPeriode(nilai);
    }

    let isi: React.ReactNode;
    if (isLoading) {
        isi = <Pesan>Memuat data tren…</Pesan>;
    } else if (error) {
        isi = <Pesan>{error}</Pesan>;
    } else if (!titik) {
        isi = <Pesan>Data tren belum tersedia.</Pesan>;
    } else if (titik.every((t) => t.tidakHoaks + t.hoaks === 0)) {
        isi = <Pesan>Belum ada keputusan definitif pada periode ini.</Pesan>;
    } else {
        const idHijau = `${idPola}-hijau`;
        const idMerah = `${idPola}-merah`;
        isi = (
            <div className="min-w-0" onMouseLeave={() => setAktif(null)}>
                <ResponsiveContainer width="100%" height={260}>
                    <BarChart accessibilityLayer data={titik} barGap={4} barCategoryGap="18%" margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                        <defs>
                            <PolaGaris id={idHijau} warna={WARNA.tidakHoaks} />
                            <PolaGaris id={idMerah} warna={WARNA.hoaks} />
                        </defs>
                        <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--color-slate-200, #e2e8f0)" />
                        <XAxis
                            dataKey="label"
                            axisLine={false}
                            tickLine={false}
                            tick={(p) => (
                                <TickX x={Number(p.x)} y={Number(p.y)} payload={p.payload} aktif={aktif === null ? undefined : titik[aktif]?.label} />
                            )}
                        />
                        <YAxis
                            allowDecimals={false}
                            domain={[0, "auto"]}
                            axisLine={false}
                            tickLine={false}
                            width={40}
                            tick={{ fontSize: 12, fill: "var(--dashboard-chart-label, #64748b)" }}
                            tickFormatter={(value: number) => value.toLocaleString("id-ID")}
                        />
                        <Tooltip cursor={false} isAnimationActive={false} content={<IsiTooltip />} />
                        <Bar
                            dataKey="tidakHoaks"
                            name={NAMA.tidakHoaks}
                            maxBarSize={36}
                            isAnimationActive={false}
                            radius={[8, 8, 0, 0]}
                            onMouseEnter={(_: unknown, i: number) => setAktif(i)}
                            onClick={(_: unknown, i: number) => setAktif(i)}
                        >
                            {titik.map((t, i) => (
                                <Cell key={t.label} fill={i === aktif ? `url(#${idHijau})` : WARNA.tidakHoaks} />
                            ))}
                        </Bar>
                        <Bar
                            dataKey="hoaks"
                            name={NAMA.hoaks}
                            maxBarSize={36}
                            isAnimationActive={false}
                            radius={[8, 8, 0, 0]}
                            onMouseEnter={(_: unknown, i: number) => setAktif(i)}
                            onClick={(_: unknown, i: number) => setAktif(i)}
                        >
                            {titik.map((t, i) => (
                                <Cell key={t.label} fill={i === aktif ? `url(#${idMerah})` : WARNA.hoaks} />
                            ))}
                        </Bar>
                    </BarChart>
                </ResponsiveContainer>
                <ul className="sr-only">
                    {titik.map((t) => (
                        <li key={t.label}>
                            {t.tanggal}: {NAMA.tidakHoaks} {t.tidakHoaks}, {NAMA.hoaks} {t.hoaks}
                        </li>
                    ))}
                </ul>
            </div>
        );
    }

    return (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm">
            <header className="mb-4 flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2">
                <h2 className="text-base font-semibold text-slate-900">Tren Hasil Deteksi</h2>
                <ul className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    {(["tidakHoaks", "hoaks"] as const).map((kunci) => (
                        <li key={kunci} className="flex items-center gap-1.5">
                            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: WARNA[kunci] }} />
                            {NAMA[kunci]}
                        </li>
                    ))}
                </ul>
                <div className="relative ml-auto">
                    <select
                        aria-label="Pilih periode tren"
                        value={periode}
                        onChange={(e) => ubahPeriode(e.target.value as PeriodeTren)}
                        className="appearance-none rounded-lg border border-slate-200 bg-white py-1.5 pl-3 pr-8 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300"
                    >
                        {OPSI_PERIODE.map((o) => (
                            <option key={o.nilai} value={o.nilai}>
                                {o.teks}
                            </option>
                        ))}
                    </select>
                    <svg
                        aria-hidden="true"
                        viewBox="0 0 20 20"
                        className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                    >
                        <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                </div>
            </header>
            {!isLoading && !error && bucket && bucket.length > 0 && (
                <p className="mb-3 text-xs text-slate-600">
                    {rentangTanggal(bucket[0].start_date, bucket[bucket.length - 1].end_date)} · WIB
                </p>
            )}
            {isi}
            <p className="mt-3 text-xs text-slate-500">
                Hanya keputusan definitif yang dihitung. Hasil ambigu, ditolak, dan di luar domain tidak termasuk.
            </p>
        </section>
    );
}
