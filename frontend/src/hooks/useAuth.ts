"use client";

import { Fragment, createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { isAxiosError } from "axios";
import { usePathname } from "next/navigation";
import { apiClient, getApiConnectionMessage } from "@/lib/apiClient";
import type { UserProfile, UpdateProfilePayload, ChangePasswordPayload } from "@/types/user";

const AUTH_EP = {
    login: "/api/v1/auth/login",
    register: "/api/v1/auth/register",
    me: "/api/v1/auth/me",
    forgot: "/api/v1/auth/forgot-password",
    reset: "/api/v1/auth/reset-password",
    profile: "/api/v1/users/profile",
    changePassword: "/api/v1/users/change-password",
    changeAdminPassword: "/api/v1/admin/profile/change-password",
    googleChallenge: "/api/v1/auth/google/challenge",
    googleLogin: "/api/v1/auth/google",
    googleLink: "/api/v1/auth/google/link",
};

const parseErrorMessage = (err: any, fallback: string): string => {
    const detail = err?.response?.data?.detail;
    if (typeof detail === "string" && detail) return detail;
    if (Array.isArray(detail)) {
        const msg = detail
            .map((d: any) => (d && typeof d.msg === "string" ? d.msg : ""))
            .filter(Boolean)
            .join(", ");
        if (msg) return msg;
    }
    return fallback;
};

function readUserProfile(raw: unknown): UserProfile | null {
    if (!raw || typeof raw !== "object") return null;
    const profile = raw as Partial<UserProfile> & { full_name?: string };
    const role = typeof profile.role === "string" ? profile.role.toUpperCase() : null;
    if (typeof profile.id !== "string" || !profile.id.trim() || typeof profile.email !== "string" ||
        !profile.email.trim() || (role !== "USER" && role !== "ADMIN") || profile.is_active !== true) {
        return null;
    }
    const name = profile.name ?? profile.full_name;
    const hoaxCount = profile.total_hoaxes;
    const totalDetections = profile.total_detections;
    return {
        id: profile.id,
        name: typeof name === "string" ? name : "",
        email: profile.email,
        role,
        avatar_url: profile.avatar_url || "",
        has_password: profile.has_password ?? true,
        google_linked: Boolean(profile.google_linked),
        email_verified_at: profile.email_verified_at ?? null,
        total_detections: totalDetections ?? 0,
        total_hoaxes: typeof hoaxCount === "number" && Number.isSafeInteger(hoaxCount) &&
            hoaxCount >= 0 && typeof totalDetections === "number" && Number.isSafeInteger(totalDetections) &&
            hoaxCount <= totalDetections ? hoaxCount : null,
        total_feedbacks: profile.total_feedbacks ?? 0,
        is_active: true,
        created_at: profile.created_at ?? "",
    };
}

type SessionScope = { token: string | null; revision: number };
type SessionAttempt = SessionScope & { attempt: number };
type SessionState = {
    user: UserProfile | null;
    ready: boolean;
    sessionError: string | null;
    revision: number;
};

const readToken = () => typeof window === "undefined" ? null : localStorage.getItem("token");
const sessionHeaders = (token: string) => ({ Authorization: `Bearer ${token}` });
const AuthContext = createContext<ReturnType<typeof useAuthSession> | null>(null);

function useAuthSession() {
    const pathname = usePathname();
    const [session, setSession] = useState<SessionState>({ user: null, ready: false, sessionError: null, revision: 0 });
    const scope = useRef<{ token: string | null | undefined; revision: number }>({ token: undefined, revision: 0 });
    const verification = useRef<AbortController | null>(null);
    const loginAttempt = useRef(0);

    const cancelVerification = useCallback(() => {
        verification.current?.abort();
        verification.current = null;
    }, []);

    const adoptToken = useCallback((token: string | null) => {
        const previous = scope.current;
        if (token !== previous.token) {
            const revision = previous.token === undefined ? previous.revision : previous.revision + 1;
            scope.current = { token, revision };
        }
        return scope.current.revision;
    }, []);

    const clearSession = useCallback(() => {
        ++loginAttempt.current;
        cancelVerification();
        localStorage.removeItem("token");
        document.cookie = "token=; Max-Age=0; path=/";
        document.cookie = "role=; Max-Age=0; path=/";
        const revision = adoptToken(null);
        setSession({ user: null, ready: true, sessionError: null, revision });
    }, [adoptToken, cancelVerification]);

    const isCurrentScope = (expected: SessionScope) => (
        expected.revision === scope.current.revision && expected.token === readToken()
    );

    const captureScope = (): SessionScope => ({
        token: session.user && scope.current.revision === session.revision ? scope.current.token ?? null : null,
        revision: session.revision,
    });
    const beginSessionAttempt = (expected: SessionScope = { token: readToken(), revision: scope.current.revision }): SessionAttempt => ({
        ...expected,
        attempt: ++loginAttempt.current,
    });

    // Jalur tunggal penerimaan sesi (dipakai login sandi, login Google, dan penautan Google)
    const acceptSession = (payload: { access_token: string; user: unknown }, expected: SessionAttempt) => {
        if (expected.attempt !== loginAttempt.current || !isCurrentScope(expected)) return null;
        const token = payload?.access_token;
        const user = readUserProfile(payload?.user);
        if (typeof token !== "string" || !token.trim() || !user) {
            throw new Error("Format respons sesi server tidak valid.");
        }

        cancelVerification();
        localStorage.setItem("token", token);
        document.cookie = `token=${token}; path=/; max-age=604800; SameSite=Lax`;
        document.cookie = `role=${user.role}; path=/; max-age=604800; SameSite=Lax`;
        const revision = adoptToken(token);
        setSession({ user, ready: true, sessionError: null, revision });
        return user;
    };

    const refreshUser = useCallback(async () => {
        cancelVerification();
        const token = readToken();
        const changed = token !== scope.current.token;
        const revision = adoptToken(token);
        if (!token) {
            setSession({ user: null, ready: true, sessionError: null, revision });
            return;
        }
        // Pertahankan identitas terverifikasi ketika profil dari token yang sama dimuat ulang.
        setSession(previous => changed || !previous.user
            ? { user: null, ready: false, sessionError: null, revision }
            : previous);

        const controller = new AbortController();
        verification.current = controller;
        const isCurrent = () => verification.current === controller && readToken() === token;
        const showError = (message: string) => setSession(previous => (
            previous.user && previous.revision === revision ? previous :
                { user: null, ready: true, sessionError: message, revision }
        ));
        try {
            const { data } = await apiClient.get<unknown>(AUTH_EP.me, {
                signal: controller.signal,
                headers: sessionHeaders(token),
            });
            if (!isCurrent()) return;
            const user = readUserProfile(data);
            if (user) {
                setSession({ user, ready: true, sessionError: null, revision });
            } else {
                showError("Respons profil sesi tidak valid. Silakan coba lagi.");
            }
        } catch (error) {
            if (!isCurrent()) return;
            if (isAxiosError(error) && error.response?.status === 401) clearSession();
            else showError("Tidak dapat memverifikasi sesi. Pastikan backend aktif lalu coba lagi.");
        } finally {
            if (verification.current === controller) verification.current = null;
        }
    }, [adoptToken, cancelVerification, clearSession]);

    useEffect(() => {
        const syncStorage = (event: StorageEvent) => {
            if (event.storageArea === localStorage && (event.key === "token" || event.key === null) &&
                readToken() !== scope.current.token) {
                void refreshUser();
            }
        };
        const syncRestoredPage = (event: PageTransitionEvent) => {
            if (event.persisted) void refreshUser();
        };
        const handleSessionExpired = () => void refreshUser();
        window.addEventListener("storage", syncStorage);
        window.addEventListener("pageshow", syncRestoredPage);
        window.addEventListener("auth:session-expired", handleSessionExpired);
        return () => {
            cancelVerification();
            window.removeEventListener("storage", syncStorage);
            window.removeEventListener("pageshow", syncRestoredPage);
            window.removeEventListener("auth:session-expired", handleSessionExpired);
        };
    }, [cancelVerification, refreshUser]);

    useEffect(() => {
        void refreshUser();
    }, [pathname, refreshUser]);

    return { ...session, refreshUser, captureScope, isCurrentScope, beginSessionAttempt, acceptSession, clearSession };
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const session = useAuthSession();
    // Reset state halaman yang dimiliki akun saat pemiliknya berganti.
    return createElement(AuthContext.Provider, { value: session },
        createElement(Fragment, { key: session.user?.id ?? "guest" }, children));
}

export function useAuth() {
    const session = useContext(AuthContext);
    if (!session) throw new Error("useAuth must be used within AuthProvider");
    const [loading, setLoading] = useState(false);
    const { user, ready, sessionError, refreshUser } = session;

    const login = async (email: string, password: string) => {
        const attempt = session.beginSessionAttempt();
        setLoading(true);
        try {
            const res = await apiClient.post<{ access_token: string; user: unknown }>(
                AUTH_EP.login,
                { email, password }
            );
            const userData = session.acceptSession(res.data, attempt);
            if (!userData) {
                return { success: false, message: "Percobaan masuk dibatalkan oleh sesi yang lebih baru." };
            }
            return { success: true, user: userData };
        } catch (err: any) {
            return {
                success: false,
                message: getApiConnectionMessage(err) ?? parseErrorMessage(
                    err,
                    err?.response?.status === 401
                        ? "Email atau kata sandi salah."
                        : "Gagal masuk. Silakan coba lagi."
                ),
            };
        } finally {
            setLoading(false);
        }
    };

    const requestGoogleChallenge = async (purpose: "login" | "link") => {
        try {
            const res = await apiClient.post<{ challenge_id: string; nonce: string; expires_at: string }>(
                AUTH_EP.googleChallenge,
                { purpose },
                { withCredentials: true }
            );
            return { success: true as const, ...res.data };
        } catch (err: any) {
            return {
                success: false as const,
                message: getApiConnectionMessage(err) ?? parseErrorMessage(err, "Gagal memulai verifikasi Google."),
            };
        }
    };

    const loginWithGoogle = async (challengeId: string, credential: string) => {
        const attempt = session.beginSessionAttempt();
        setLoading(true);
        try {
            const res = await apiClient.post<{ access_token: string; user: unknown }>(
                AUTH_EP.googleLogin,
                { challenge_id: challengeId, credential },
                { withCredentials: true }
            );
            const userData = session.acceptSession(res.data, attempt);
            if (!userData) {
                return { success: false, message: "Percobaan masuk dibatalkan oleh sesi yang lebih baru." };
            }
            return { success: true, user: userData };
        } catch (err: any) {
            return {
                success: false,
                status: err?.response?.status,
                message: getApiConnectionMessage(err) ?? parseErrorMessage(err, "Gagal masuk menggunakan Google."),
            };
        } finally {
            setLoading(false);
        }
    };

    const linkGoogleAccount = async (challengeId: string, credential: string, currentPassword: string) => {
        const scope = session.captureScope();
        if (!scope.token || !session.isCurrentScope(scope)) {
            return { success: false, message: "Sesi berubah. Silakan masuk kembali." };
        }
        const attempt = session.beginSessionAttempt(scope);
        setLoading(true);
        try {
            const res = await apiClient.post<{ access_token: string; user: unknown }>(
                AUTH_EP.googleLink,
                { challenge_id: challengeId, credential, current_password: currentPassword },
                { withCredentials: true, headers: sessionHeaders(scope.token) }
            );
            const userData = session.acceptSession(res.data, attempt);
            if (!userData) {
                return { success: false, message: "Sesi berubah saat proses penautan." };
            }
            return { success: true, user: userData, message: "Akun Google berhasil ditautkan." };
        } catch (err: any) {
            return {
                success: false,
                message: getApiConnectionMessage(err) ?? parseErrorMessage(err, "Gagal menautkan akun Google."),
            };
        } finally {
            setLoading(false);
        }
    };

    const register = async (name: string, email: string, password: string) => {
        setLoading(true);
        try {
            const res = await apiClient.post<{ status: string; message: string }>(
                AUTH_EP.register,
                { name: name.trim(), email: email.trim().toLowerCase(), password }
            );
            return { success: true, message: res.data.message };
        } catch (err: unknown) {
            const detail = isAxiosError<{ detail?: string | { msg: string }[] }>(err)
                ? err.response?.data?.detail
                : undefined;
            const message = typeof detail === "string"
                ? detail
                : Array.isArray(detail) ? detail.map(issue => issue.msg).join(" ") : "";
            return { success: false, message: message || "Pendaftaran gagal. Silakan coba lagi." };
        } finally {
            setLoading(false);
        }
    };

    const forgotPassword = async (email: string) => {
        setLoading(true);
        try {
            const res = await apiClient.post(AUTH_EP.forgot, {
                email: email.trim().toLowerCase()
            });
            return {
                success: true,
                message: res.data?.message || "Tautan pemulihan kata sandi telah dikirim ke email Anda."
            };
        } catch (err: any) {
            return {
                success: false,
                message: parseErrorMessage(err, "Gagal memproses permintaan lupa kata sandi.")
            };
        } finally {
            setLoading(false);
        }
    };

    const resetPassword = async (token: string, password: string, confirmPassword?: string) => {
        setLoading(true);
        try {
            const res = await apiClient.post(AUTH_EP.reset, {
                token: token.trim(),
                new_password: password,
                confirm_password: confirmPassword || password,
            });
            return {
                success: true,
                message: res.data?.message || "Kata sandi berhasil diperbarui. Silakan login."
            };
        } catch (err: any) {
            return {
                success: false,
                message: parseErrorMessage(err, "Tautan reset tidak valid atau sudah kedaluwarsa.")
            };
        } finally {
            setLoading(false);
        }
    };

    const changePassword = async (payload: ChangePasswordPayload, adminScope?: { expectedAdminId: string }) => {
        if (payload.confirm_password && payload.new_password !== payload.confirm_password) {
            return { success: false, message: "Konfirmasi kata sandi baru tidak cocok." };
        }

        const scope = session.captureScope();
        if (!scope.token || !session.isCurrentScope(scope)) {
            return { success: false, message: "Sesi berubah. Silakan masuk kembali." };
        }
        setLoading(true);

        try {
            const endpoint = adminScope ? AUTH_EP.changeAdminPassword : AUTH_EP.changePassword;
            const res = await apiClient.post(endpoint, {
                old_password: payload.old_password,
                new_password: payload.new_password,
                confirm_password: payload.confirm_password,
                ...(adminScope && { expected_admin_id: adminScope.expectedAdminId }),
            }, { headers: sessionHeaders(scope.token) });
            if (res.data?.status !== "success") {
                return { success: false, message: "Server belum mengonfirmasi perubahan kata sandi. Coba masuk kembali untuk memeriksa hasilnya." };
            }

            if (session.isCurrentScope(scope)) {
                session.clearSession();
                window.location.href = "/auth/login?status=password_changed";
            }
            return {
                success: true,
                message: typeof res.data.message === "string" && res.data.message.trim()
                    ? res.data.message
                    : "Kata sandi berhasil diperbarui. Silakan masuk kembali."
            };
        } catch (err: any) {
            return {
                success: false,
                message: getApiConnectionMessage(err) ?? parseErrorMessage(err, "Gagal mengganti kata sandi.")
            };
        } finally {
            setLoading(false);
        }
    };

    const updateProfile = async (payload: UpdateProfilePayload) => {
        const scope = session.captureScope();
        if (!scope.token || !session.isCurrentScope(scope)) {
            return { success: false, message: "Sesi berubah. Silakan masuk kembali." };
        }
        setLoading(true);
        try {
            const fullName = payload.full_name || payload.name;
            const res = await apiClient.put(AUTH_EP.profile, {
                full_name: fullName,
                avatar_url: payload.avatar_url,
            }, { headers: sessionHeaders(scope.token) });
            if (res.data?.status !== "success") {
                return { success: false, message: "Server belum mengonfirmasi perubahan profil." };
            }
            if (session.isCurrentScope(scope)) await refreshUser();

            return { success: true, message: res.data?.message || "Profil berhasil diperbarui." };
        } catch (err: any) {
            return {
                success: false,
                message: parseErrorMessage(err, "Gagal memperbarui profil.")
            };
        } finally {
            setLoading(false);
        }
    };

    const logout = () => {
        session.clearSession();
        window.location.href = "/";
    };

    return {
        user,
        ready,
        sessionRevision: session.revision,
        sessionError,
        retrySession: refreshUser,
        isGuest: ready && !user && !sessionError,
        isAdmin: user?.role === "ADMIN",
        loading,
        login,
        requestGoogleChallenge,
        loginWithGoogle,
        linkGoogleAccount,
        register,
        forgotPassword,
        forgot: forgotPassword,
        resetPassword,
        reset: resetPassword,
        changePassword,
        updateProfile,
        logout,
        refreshUser,
    };
}
