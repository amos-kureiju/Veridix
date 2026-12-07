import Link from "@/components/shared/NavigationLink";

export default function GuestBanner() {
    return (
        <div className="bg-emerald-950 border border-emerald-800/70 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
                <span className="bg-emerald-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 whitespace-nowrap">
                    MODE TAMU
                </span>
                <p className="text-xs sm:text-sm text-emerald-100 leading-relaxed">
                    Anda dapat menjelajahi tampilan web. Masuk untuk menjalankan deteksi dan menyimpan riwayat pribadi.
                </p>
            </div>
            <Link href="/auth/login" className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-4 py-2 rounded-xl transition shrink-0 whitespace-nowrap self-end sm:self-auto">
                Masuk Akun
            </Link>
        </div>
    );
}
