"use client";

import { useEffect, useState } from "react";
import { formatFirebaseAuthError, useApp } from "../context/AppContext";
import { registerBackButtonHandler } from "../lib/back-button";

type AuthMode = "signin" | "signup" | "reset";

export function AuthModal() {
  const {
    authModalOpen,
    closeAuthModal,
    firebaseReady,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    readerSettings,
  } = useApp();

  const [mode, setMode] = useState<AuthMode>("signin");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!authModalOpen) return;
    return registerBackButtonHandler(() => {
      closeAuthModal();
      return true;
    });
  }, [authModalOpen, closeAuthModal]);

  if (!authModalOpen) return null;

  const isDark = readerSettings.theme !== "normal";
  const isSuperDark = readerSettings.theme === "super-dark";

  const cardSurface = isSuperDark
    ? "bg-[#0a0a0c] border-[#222228] text-zinc-100"
    : isDark
    ? "bg-[#181b22] border-zinc-800 text-zinc-100"
    : "bg-white border-stone-200 text-stone-900";

  const inputSurface = isSuperDark
    ? "bg-black border-zinc-800 text-zinc-100 placeholder-zinc-600 focus:border-indigo-500"
    : isDark
    ? "bg-[#111318] border-zinc-700 text-zinc-100 placeholder-zinc-500 focus:border-indigo-400"
    : "bg-stone-50 border-stone-300 text-stone-900 placeholder-stone-400 focus:border-indigo-500";

  const subtleText = isDark ? "text-zinc-400" : "text-stone-500";

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      closeAuthModal();
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === "signup") {
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === "signin") {
        await signInWithEmail(email, password);
        closeAuthModal();
      } else if (mode === "signup") {
        await signUpWithEmail(email, password, displayName);
        closeAuthModal();
      } else {
        await resetPassword(email);
        setNotice("Password reset email sent. Check your inbox.");
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={closeAuthModal}
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl transition-colors ${cardSurface}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              {mode === "signin"
                ? "Sign in to sync"
                : mode === "signup"
                ? "Create your account"
                : "Reset password"}
            </h2>
            <p className={`text-xs mt-1 ${subtleText}`}>
              Keep your library, reading progress, and reader preferences synced
              across all devices.
            </p>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close sign in dialog"
            className={`p-1.5 rounded-lg transition-colors ${
              isDark
                ? "hover:bg-zinc-800 text-zinc-400"
                : "hover:bg-stone-100 text-stone-500"
            }`}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {!firebaseReady && (
          <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-500 leading-relaxed">
            <strong className="font-semibold">Firebase Web App keys not configured yet.</strong>{" "}
            Set the <code>NEXT_PUBLIC_FIREBASE_*</code> environment variables in{" "}
            <code>.env.local</code> (local), Vercel Environment Variables (web),
            or GitHub Actions Secrets (Android APK), then rebuild.
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400">
            {error}
          </div>
        )}

        {notice && (
          <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-400">
            {notice}
          </div>
        )}

        {mode !== "reset" && (
          <>
            <button
              type="button"
              disabled={busy || !firebaseReady}
              onClick={handleGoogle}
              className={`w-full flex items-center justify-center gap-3 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all disabled:opacity-50 ${
                isDark
                  ? "bg-zinc-900 border-zinc-700 text-zinc-100 hover:bg-zinc-800"
                  : "bg-white border-stone-300 text-stone-800 hover:bg-stone-50"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1C6.23 6.88 8.88 4.77 12 4.77z"
                />
              </svg>
              Continue with Google
            </button>

            <div className="my-4 flex items-center gap-3">
              <div className={`h-px flex-1 ${isDark ? "bg-zinc-800" : "bg-stone-200"}`} />
              <span className={`text-[11px] uppercase tracking-wider ${subtleText}`}>
                or with email
              </span>
              <div className={`h-px flex-1 ${isDark ? "bg-zinc-800" : "bg-stone-200"}`} />
            </div>
          </>
        )}

        <form onSubmit={handleEmailSubmit} className="space-y-3.5">
          {mode === "signup" && (
            <div>
              <label className="block text-xs font-medium mb-1">
                Display name <span className={subtleText}>(optional)</span>
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Reader name"
                maxLength={80}
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors ${inputSurface}`}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors ${inputSurface}`}
            />
          </div>

          {mode !== "reset" && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium">Password</label>
                {mode === "signin" && (
                  <button
                    type="button"
                    onClick={() => switchMode("reset")}
                    className="text-xs text-indigo-500 hover:text-indigo-400 font-medium"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={
                  mode === "signin" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors ${inputSurface}`}
              />
            </div>
          )}

          {mode === "signup" && (
            <div>
              <label className="block text-xs font-medium mb-1">
                Confirm password
              </label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat your password"
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors ${inputSurface}`}
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !firebaseReady}
            className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-2.5 px-4 text-sm transition-colors disabled:opacity-50"
          >
            {busy
              ? "Please wait..."
              : mode === "signin"
              ? "Sign In"
              : mode === "signup"
              ? "Create Account"
              : "Send Reset Email"}
          </button>
        </form>

        <div className={`mt-5 pt-4 border-t text-center text-xs ${isDark ? "border-zinc-800" : "border-stone-200"} ${subtleText}`}>
          {mode === "signin" ? (
            <>
              New here?{" "}
              <button
                type="button"
                onClick={() => switchMode("signup")}
                className="font-semibold text-indigo-500 hover:text-indigo-400"
              >
                Create an email account
              </button>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="font-semibold text-indigo-500 hover:text-indigo-400"
              >
                Sign in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
