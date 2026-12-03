"use client";

import { useEffect, useState, type ReactNode } from "react";

export default function OpeningScreen({
    children,
}: {
    children: ReactNode;
}) {
    const [visible, setVisible] = useState(true);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setVisible(false);
        }, 1500);

        return () => window.clearTimeout(timer);
    }, []);

    return (
        <>
            {visible && (
                <div
                    role="status"
                    className="fixed inset-0 z-[9999] flex items-center justify-center bg-gradient-to-br from-emerald-200 via-white to-emerald-50"
                >
                    <div className="flex flex-col items-center p-6 text-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src="/icon_loading/load_hijau.svg"
                            alt=""
                            aria-hidden="true"
                            width={224}
                            height={224}
                            className="h-48 w-48 object-contain sm:h-56 sm:w-56"
                            draggable={false}
                        />
                    </div>
                </div>
            )}

            <div
                inert={visible}
                aria-hidden={visible ? true : undefined}
            >
                {children}
            </div>
        </>
    );
}