/** @type {import('next').NextConfig} */
const nextConfig = {
    experimental: {
        // Beri ruang untuk OCR (3 menit) dan penjelasan naskah (5 menit).
        // Batas waktu pada masing-masing request frontend tetap berlaku.
        proxyTimeout: 330000,
    },
    // Browser memakai origin frontend; hanya Next.js yang menghubungi backend lokal.
    async rewrites() {
        return [
            {
                source: "/api/:path*",
                destination: "http://127.0.0.1:8000/api/:path*",
            },
        ];
    },
};

export default nextConfig;
