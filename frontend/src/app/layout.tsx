import type { Metadata } from "next";
import OpeningScreen  from "@/components/shared/OpeningScreen";
import { UserSidebarProvider } from "@/components/layout/UserSidebarProvider";
import { AuthProvider } from "@/hooks/useAuth";
import "./globals.css";

export const metadata: Metadata = {
    title: "VERIDIX — AI Political Disinformation Intelligence",
    description: "Sistem deteksi disinformasi politik berbasis IndoBERT, LIME XAI, dan PaddleOCR.",
    icons: {
        icon: "/logo.png",
    },
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="id">
            <body className="bg-[#f1f5f5] text-slate-800 antialiased min-h-screen">
                {/* Pasang OpeningScreen di sini */}
                <OpeningScreen>
                    <UserSidebarProvider>
                        <AuthProvider>{children}</AuthProvider>
                    </UserSidebarProvider>
                </OpeningScreen>
            </body>
        </html>
    );
}
