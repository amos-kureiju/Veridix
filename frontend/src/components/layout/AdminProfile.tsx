"use client";

import { useId, useRef, useState } from "react";
import Link from "@/components/shared/NavigationLink";
import {
    ShieldCheck,
    KeyRound,
    Eye,
    EyeOff,
    Mail,
    BadgeCheck,
    UserRound,
    CheckCircle2,
    Circle,
    AlertCircle,
    Loader2,
    Lightbulb,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";

/* ───────────────────────── Helper tampilan ───────────────────────── */

const formatRole = (role?: string) =>
    (role || "admin").replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const getStrength = (pw: string) => {
    if (!pw) return 0;
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    return Math.max(score, 1);
};

const strengthMeta = [
    { label: "Belum diisi", bar: "bg-slate-200", text: "text-slate-400" },
    { label: "Lemah", bar: "bg-rose-400", text: "text-rose-500" },
    { label: "Cukup", bar: "bg-amber-400", text: "text-amber-500" },
    { label: "Kuat", bar: "bg-emerald-400", text: "text-emerald-600" },
    { label: "Sangat kuat", bar: "bg-emerald-600", text: "text-emerald-700" },
];

const cardClass =
    "bg-white/70 backdrop-blur-xl border border-white/80 ring-1 ring-emerald-900/5 rounded-3xl shadow-[0_8px_30px_-16px_rgba(6,78,59,0.35)]";

const inputClass =
    "w-full bg-white/80 border border-emerald-900/10 pl-3.5 pr-11 py-2.5 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-emerald-500/60 focus:bg-white focus:ring-2 focus:ring-emerald-400/20 transition";

function PasswordField({
    name,
    label,
    value,
    onChange,
    autoComplete,
    placeholder,
    disabled,
    hint,
}: {
    name: "old_password" | "new_password" | "confirm_password";
    label: string;
    value: string;
    onChange: (v: string) => void;
    autoComplete: string;
    placeholder?: string;
    disabled: boolean;
    hint?: React.ReactNode;
}) {
    const inputId = useId();
    const [visible, setVisible] = useState(false);
    return (
        <div>
            <label htmlFor={inputId} className="block text-xs font-semibold text-slate-600 mb-1.5">{label}</label>
            <div className="relative">
                <input
                    id={inputId}
                    name={name}
                    type={visible ? "text" : "password"}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    autoComplete={autoComplete}
                    placeholder={placeholder}
                    required
                    disabled={disabled}
                    className={inputClass}
                />
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => setVisible((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-500/10 transition"
                    aria-label={visible ? "Sembunyikan password" : "Tampilkan password"}
                >
                    {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
            </div>
            {hint}
        </div>
    );
}

/* ───────────────────────── Halaman ───────────────────────── */

export default function AdminProfilePage() {
    const { user, ready, isAdmin, sessionError, changePassword } = useAuth();
    const name = user?.name || "Administrator";
    const email = user?.email || "-";
    const role = formatRole(user?.role);
    const adminAccount = ready && isAdmin && !sessionError && user?.email ? user : null;
    const canChangePassword = adminAccount?.has_password === true;
    const accountEmailId = useId();

    const [current, setCurrent] = useState("");
    const [next, setNext] = useState("");
    const [confirm, setConfirm] = useState("");
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);
    const submitting = useRef(false);

    // Validasi langsung saat mengetik
    const checks = [
        { id: "len", label: "Minimal 8 karakter dan bukan hanya spasi", ok: Array.from(next).length >= 8 && next.trim().length > 0 },
        { id: "bytes", label: "Maksimal 72 byte", ok: new TextEncoder().encode(next).length <= 72 },
        { id: "diff", label: "Berbeda dari kata sandi lama", ok: next.length > 0 && next !== current },
        { id: "match", label: "Konfirmasi cocok", ok: confirm.length > 0 && next === confirm },
    ];
    const strength = getStrength(next);
    const meta = strengthMeta[strength];
    const canSubmit = canChangePassword && current.trim().length > 0 && checks.every((c) => c.ok) && !loading;
    const mismatch = confirm.length > 0 && next !== confirm;

    function resetForm() {
        setCurrent("");
        setNext("");
        setConfirm("");
        setMessage(null);
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        if (!adminAccount || !canSubmit || submitting.current) return;

        submitting.current = true;
        setMessage(null);
        setLoading(true);

        try {
            const res = await changePassword({
                old_password: current,
                new_password: next,
                confirm_password: confirm,
            }, { expectedAdminId: adminAccount.id });
            if (res.success) {
                resetForm();
                setMessage({ type: "ok", text: res.message });
            } else {
                setMessage({ type: "error", text: res.message });
            }
        } finally {
            submitting.current = false;
            setLoading(false);
        }
    }

    const infoRows = [
        { icon: UserRound, label: "Nama Lengkap", value: name },
        { icon: Mail, label: "Alamat Email", value: email },
        { icon: BadgeCheck, label: "Peran", value: role },
    ];

    const tips = [
        "Gunakan kombinasi huruf, angka, dan simbol.",
        "Jangan pakai password yang sama dengan akun lain.",
        "Ganti password secara berkala dan jangan dibagikan.",
    ];

    return (
        <div className="max-w-5xl space-y-6">

            {/* ── Kartu profil utama ── */}
            <section className={`${cardClass} relative overflow-hidden p-4 sm:p-6`}>
                <div className="pointer-events-none absolute -top-16 -right-10 h-48 w-72 rounded-full bg-emerald-300/30 blur-3xl" />
                <div className="pointer-events-none absolute -bottom-20 left-1/3 h-40 w-64 rounded-full bg-teal-200/30 blur-3xl" />

                <div className="relative flex flex-wrap items-center gap-4 sm:gap-5">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-3xl bg-gradient-to-br from-emerald-400 to-teal-500 border border-white/80 text-white flex items-center justify-center font-extrabold text-2xl sm:text-3xl shadow-[0_10px_24px_-10px_rgba(16,185,129,0.7)] shrink-0">
                        {name.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1 leading-tight">
                        <h2 className="text-xl font-extrabold text-emerald-950 truncate">{name}</h2>
                        <p className="text-sm text-slate-500 truncate mt-0.5">{email}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-3">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20">
                                <ShieldCheck className="w-3 h-3" />
                                {role}
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-white/70 text-slate-600 ring-1 ring-emerald-900/10">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                Akun Aktif
                            </span>
                        </div>
                    </div>
                </div>
            </section>

            {/* ── Dua kolom: informasi akun | keamanan ── */}
            <div className="grid lg:grid-cols-3 gap-6 items-start">

                {/* Kolom kiri */}
                <div className="space-y-5 sm:space-y-6">
                    <section className={`${cardClass} p-4 sm:p-5`}>
                        <h3 className="text-sm font-extrabold text-emerald-950 mb-4">Informasi Akun</h3>
                        <div className="divide-y divide-emerald-900/10">
                            {infoRows.map(({ icon: Icon, label, value }) => (
                                <div key={label} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                                    <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                                        <Icon className="w-4 h-4" strokeWidth={1.75} />
                                    </div>
                                    <div className="min-w-0 leading-tight">
                                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700/60">{label}</p>
                                        <p className="text-sm font-bold text-emerald-950 truncate mt-0.5">{value}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section className={`${cardClass} p-4 sm:p-5`}>
                        <div className="flex items-center gap-2 mb-3">
                            <Lightbulb className="w-4 h-4 text-emerald-600" strokeWidth={1.75} />
                            <h3 className="text-sm font-extrabold text-emerald-950">Tips Keamanan</h3>
                        </div>
                        <ul className="space-y-2.5">
                            {tips.map((tip) => (
                                <li key={tip} className="flex gap-2 text-xs text-slate-600 leading-relaxed">
                                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                    {tip}
                                </li>
                            ))}
                        </ul>
                    </section>
                </div>

                {/* Kolom kanan: ganti password */}
                <section id="password" className={`${cardClass} scroll-mt-28 p-4 sm:p-6 lg:col-span-2`}>
                    <div className="flex items-center gap-3 pb-4 sm:pb-5 mb-4 sm:mb-5 border-b border-emerald-900/10">
                        <div className="w-10 h-10 shrink-0 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                            <KeyRound className="w-5 h-5" strokeWidth={1.75} />
                        </div>
                        <div className="leading-tight">
                            <h3 className="font-extrabold text-emerald-950">Ganti Kata Sandi Admin</h3>
                            <p className="text-xs text-slate-500 mt-0.5">Gunakan kata sandi saat ini untuk akun admin di bawah.</p>
                        </div>
                    </div>

                    {ready && user?.has_password === false && (
                        <p role="status" className="mb-4 text-sm text-slate-600">Akun ini tidak memiliki kata sandi lokal.</p>
                    )}
                    <form method="post" onSubmit={handleSubmit} aria-busy={loading} className="space-y-5">
                        {adminAccount && (
                            <div>
                                <label htmlFor={accountEmailId} className="block text-xs font-semibold text-slate-600 mb-1.5">
                                    Email Admin
                                </label>
                                <input
                                    id={accountEmailId}
                                    name="username"
                                    type="email"
                                    autoComplete="username"
                                    value={adminAccount.email}
                                    readOnly
                                    className="w-full rounded-xl border border-emerald-900/10 bg-emerald-50/60 px-3.5 py-2.5 text-sm text-slate-800"
                                />
                            </div>
                        )}
                        <PasswordField
                            name="old_password"
                            label="Kata Sandi Admin Saat Ini"
                            value={current}
                            onChange={setCurrent}
                            disabled={!canChangePassword || loading}
                            autoComplete="current-password"
                            placeholder="Masukkan kata sandi admin"
                        />

                        <div className="grid sm:grid-cols-2 gap-4">
                            <PasswordField
                                name="new_password"
                                label="Kata Sandi Baru"
                                value={next}
                                onChange={setNext}
                                disabled={!canChangePassword || loading}
                                autoComplete="new-password"
                                placeholder="Minimal 8 karakter"
                            />
                            <PasswordField
                                name="confirm_password"
                                label="Konfirmasi Kata Sandi Baru"
                                value={confirm}
                                onChange={setConfirm}
                                disabled={!canChangePassword || loading}
                                autoComplete="new-password"
                                placeholder="Ulangi kata sandi baru"
                                hint={
                                    mismatch && (
                                        <p className="mt-1.5 text-[11px] font-medium text-rose-500">Konfirmasi belum sama dengan kata sandi baru.</p>
                                    )
                                }
                            />
                        </div>

                        {/* Indikator kekuatan password */}
                        <div>
                            <div className="flex items-center justify-between mb-1.5">
                                <span className="text-xs font-semibold text-slate-600">Kekuatan kata sandi</span>
                                <span className={`text-xs font-bold ${meta.text}`}>{meta.label}</span>
                            </div>
                            <div className="dashboard-meter grid grid-cols-4 gap-1.5">
                                {[1, 2, 3, 4].map((i) => (
                                    <div
                                        key={i}
                                        className={`h-1.5 rounded-full transition-colors duration-300 ${strength >= i ? meta.bar : "bg-slate-200"}`}
                                    />
                                ))}
                            </div>
                        </div>

                        {/* Daftar syarat */}
                        <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-2 rounded-2xl bg-emerald-50/60 border border-emerald-900/10 p-4">
                            {checks.map((c) => (
                                <li
                                    key={c.id}
                                    className={`flex items-center gap-2 text-xs font-medium transition-colors ${c.ok ? "text-emerald-700" : "text-slate-500"}`}
                                >
                                    {c.ok ? (
                                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                                    ) : (
                                        <Circle className="w-4 h-4 text-slate-300 shrink-0" />
                                    )}
                                    {c.label}
                                </li>
                            ))}
                        </ul>

                        {message && (
                            <div
                                role={message.type === "error" ? "alert" : "status"}
                                className={`flex items-start gap-2.5 text-xs font-medium rounded-xl px-3.5 py-3 ${message.type === "ok"
                                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/20"
                                    : "bg-rose-50 text-rose-600 ring-1 ring-rose-300/40"
                                    }`}
                            >
                                {message.type === "ok" ? (
                                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
                                ) : (
                                    <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
                                )}
                                <span>{message.text}</span>
                            </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                            <button
                                type="button"
                                onClick={resetForm}
                                disabled={loading}
                                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 bg-white/80 border border-emerald-900/10 hover:bg-white hover:text-emerald-800 active:scale-[0.98] disabled:opacity-50 transition-all"
                            >
                                Reset
                            </button>
                            <button
                                type="submit"
                                disabled={!canSubmit}
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-emerald-500 to-teal-500 shadow-[0_6px_16px_-6px_rgba(16,185,129,0.6)] hover:from-emerald-600 hover:to-teal-600 active:scale-[0.98] disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed transition-all"
                            >
                                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                                {loading ? "Menyimpan..." : "Simpan Kata Sandi"}
                            </button>
                        </div>
                    </form>
                    {canChangePassword && !loading && (
                        <Link href="/auth/forgot-password" className="mt-4 inline-block text-xs font-semibold text-emerald-700 hover:underline">
                            Lupa kata sandi saat ini?
                        </Link>
                    )}
                </section>
            </div>
        </div>
    );
}
