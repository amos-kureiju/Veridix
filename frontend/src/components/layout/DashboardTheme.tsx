"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";

const storageKey = "veridix_dashboard_theme";
const changeEvent = "veridix:dashboard-theme";
let unsavedPreference: boolean | undefined;

function isDark() {
    if (unsavedPreference !== undefined) return unsavedPreference;
    try {
        return window.localStorage.getItem(storageKey) === "dark";
    } catch {
        return false;
    }
}

function subscribe(onChange: () => void) {
    const onStorage = (event: StorageEvent) => {
        if (event.key === storageKey || event.key === null) {
            unsavedPreference = undefined;
            onChange();
        }
    };
    window.addEventListener(changeEvent, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
        window.removeEventListener(changeEvent, onChange);
        window.removeEventListener("storage", onStorage);
    };
}

function toggleTheme() {
    const nextDark = !isDark();
    try {
        window.localStorage.setItem(storageKey, nextDark ? "dark" : "light");
        unsavedPreference = undefined;
    } catch {
        // Browser yang membatasi storage tetap bisa mengganti tema selama tab terbuka.
        unsavedPreference = nextDark;
    }
    window.dispatchEvent(new Event(changeEvent));
}

function useDarkTheme() {
    return useSyncExternalStore(subscribe, isDark, () => false);
}

export function DashboardFrame({ children, className }: { children: ReactNode; className: string }) {
    const dark = useDarkTheme();
    return (
        <div data-dashboard-theme={dark ? "dark" : "light"} className={className}>
            {children}
        </div>
    );
}

export function DashboardThemeToggle() {
    const dark = useDarkTheme();
    return (
        <button
            type="button"
            onClick={toggleTheme}
            aria-label="Tema gelap"
            aria-pressed={dark}
            title={dark ? "Gunakan tema terang" : "Gunakan tema gelap"}
            className="dashboard-theme-toggle group inline-grid shrink-0 place-items-center rounded-xl border border-white/60 bg-white/40 p-2 text-slate-600 backdrop-blur-md hover:bg-white/70 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 motion-safe:transition-[background-color,border-color,color,box-shadow]"
        >
            <Moon aria-hidden="true" className="col-start-1 row-start-1 size-4 group-aria-pressed:scale-75 group-aria-pressed:opacity-0 motion-safe:transition-[opacity,scale]" />
            <Sun aria-hidden="true" className="col-start-1 row-start-1 size-4 scale-75 opacity-0 group-aria-pressed:scale-100 group-aria-pressed:opacity-100 motion-safe:transition-[opacity,scale]" />
        </button>
    );
}
