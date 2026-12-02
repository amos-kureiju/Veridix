"use client";

import NextLink, { useLinkStatus } from "next/link";
import { useEffect, useState } from "react";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";

function NavigationPending() {
    const { pending } = useLinkStatus();
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        setVisible(false);
        if (!pending) return;

        let cancelled = false;
        const timer = window.setTimeout(() => {
            if (!cancelled) setVisible(true);
        }, 800);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [pending]);

    if (!pending || !visible) return null;

    return createPortal(
        <div
            role="status"
            onClick={(event) => event.stopPropagation()}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-white p-6"
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon_loading/load_hijau.svg" alt="" width={192} height={192} aria-hidden="true" />
            <span className="sr-only">Memuat halaman</span>
        </div>,
        document.body,
    );
}

export default function NavigationLink({ children, ...props }: ComponentProps<typeof NextLink>) {
    return (
        <NextLink {...props}>
            {children}
            <NavigationPending />
        </NextLink>
    );
}
