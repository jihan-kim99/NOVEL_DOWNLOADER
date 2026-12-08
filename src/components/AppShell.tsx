"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "../context/AppContext";
import { registerBackButtonHandler } from "../lib/back-button";
import { setNativeSystemBarsMode } from "../lib/system-bars";
import type { ReaderTheme } from "../types/library";
import { AuthModal } from "./AuthModal";

interface AppShellProps {
  activeTab: "library" | "downloader";
  children: ReactNode;
}

const THEME_CYCLE: ReaderTheme[] = ["normal", "dark", "super-dark"];
const THEME_LABELS: Record<ReaderTheme, string> = {
  normal: "Normal",
  dark: "Dark",
  "super-dark": "Super Dark",
};

export function AppShell({ activeTab, children }: AppShellProps) {
  const {
    user,
    authLoading,
    syncStatus,
    openAuthModal,
    logout,
    readerSettings,
    updateReaderSettings,
  } = useApp();

  const [menuOpen, setMenuOpen] = useState(false);

  // Show Android top status bar & bottom navigation bar on Library and Downloader
  useEffect(() => {
    void setNativeSystemBarsMode({ visible: true, overlay: false });
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    return registerBackButtonHandler(() => {
      setMenuOpen(false);
      return true;
    });
  }, [menuOpen]);

  const theme = readerSettings.theme;
  const isSuperDark = theme === "super-dark";
  const isDark = theme === "dark" || isSuperDark;

  const pageClass = isSuperDark
    ? "bg-black text-zinc-200"
    : isDark
    ? "bg-[#111318] text-zinc-100"
    : "bg-[#f6f5f0] text-stone-900";

  const headerClass = isSuperDark
    ? "bg-black/90 border-zinc-900"
    : isDark
    ? "bg-[#151820]/90 border-zinc-800/80"
    : "bg-white/90 border-stone-200/90";

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(theme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    updateReaderSettings({ theme: next });
  };

  return (
    <div className={`min-h-screen transition-colors duration-200 ${pageClass}`}>
      <header
        className={`sticky top-0 z-30 border-b backdrop-blur-md transition-colors ${headerClass}`}
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Brand + Primary Tabs */}
          <div className="flex items-center gap-4 sm:gap-6 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2.5 font-bold tracking-tight shrink-0"
            >
              <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-sm">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                  />
                </svg>
              </span>
              <span className="hidden sm:inline text-base">NovelShelf</span>
            </Link>

            <nav
              aria-label="Primary navigation"
              className={`flex items-center p-1 rounded-xl border text-xs sm:text-sm font-medium ${
                isSuperDark
                  ? "bg-[#09090b] border-zinc-900"
                  : isDark
                  ? "bg-[#1c202a] border-zinc-800"
                  : "bg-stone-100 border-stone-200"
              }`}
            >
              <Link
                href="/"
                className={`px-3 sm:px-4 py-1.5 rounded-lg transition-all ${
                  activeTab === "library"
                    ? isDark
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-white text-stone-900 shadow-sm"
                    : isDark
                    ? "text-zinc-400 hover:text-zinc-200"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Library
              </Link>
              <Link
                href="/downloader"
                className={`px-3 sm:px-4 py-1.5 rounded-lg transition-all ${
                  activeTab === "downloader"
                    ? isDark
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-white text-stone-900 shadow-sm"
                    : isDark
                    ? "text-zinc-400 hover:text-zinc-200"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Downloader
              </Link>
            </nav>
          </div>

          {/* Right controls: Theme Quick Toggle + Account */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${THEME_LABELS[theme]} (click to cycle)`}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                isSuperDark
                  ? "bg-[#0a0a0c] border-zinc-800 text-zinc-300 hover:border-zinc-700"
                  : isDark
                  ? "bg-[#1c202a] border-zinc-700 text-zinc-300 hover:border-zinc-600"
                  : "bg-stone-100 border-stone-200 text-stone-700 hover:bg-stone-200/70"
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full border ${
                  theme === "normal"
                    ? "bg-amber-300 border-amber-500"
                    : theme === "dark"
                    ? "bg-slate-600 border-slate-400"
                    : "bg-black border-indigo-400"
                }`}
              />
              <span className="hidden md:inline">{THEME_LABELS[theme]}</span>
            </button>

            {authLoading ? (
              <div
                className={`h-9 w-20 rounded-xl animate-pulse ${
                  isDark ? "bg-zinc-800" : "bg-stone-200"
                }`}
              />
            ) : user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  className={`flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                    isSuperDark
                      ? "bg-[#0a0a0c] border-zinc-800 hover:border-zinc-700"
                      : isDark
                      ? "bg-[#1c202a] border-zinc-700 hover:border-zinc-600"
                      : "bg-white border-stone-200 hover:bg-stone-50"
                  }`}
                >
                  <span className="w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[11px] font-bold uppercase shrink-0">
                    {(user.displayName || user.email || "U").slice(0, 1)}
                  </span>
                  <span className="hidden sm:inline max-w-[120px] truncate">
                    {user.displayName || user.email}
                  </span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      syncStatus === "synced"
                        ? "bg-emerald-500"
                        : syncStatus === "syncing"
                        ? "bg-amber-400 animate-pulse"
                        : syncStatus === "error"
                        ? "bg-red-500"
                        : "bg-zinc-400"
                    }`}
                    title={`Sync status: ${syncStatus}`}
                  />
                </button>

                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMenuOpen(false)}
                    />
                    <div
                      className={`absolute right-0 mt-2 w-60 rounded-2xl border p-3 shadow-xl z-50 text-xs ${
                        isSuperDark
                          ? "bg-[#0a0a0c] border-zinc-800 text-zinc-200"
                          : isDark
                          ? "bg-[#181b22] border-zinc-700 text-zinc-200"
                          : "bg-white border-stone-200 text-stone-800"
                      }`}
                    >
                      <div className="pb-2.5 mb-2.5 border-b border-current/10">
                        <p className="font-semibold truncate">
                          {user.displayName || "Signed in"}
                        </p>
                        <p className="opacity-65 truncate mt-0.5">{user.email}</p>
                        <p className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              syncStatus === "synced"
                                ? "bg-emerald-500"
                                : syncStatus === "syncing"
                                ? "bg-amber-400 animate-pulse"
                                : "bg-red-500"
                            }`}
                          />
                          {syncStatus === "synced"
                            ? "Cloud sync active"
                            : syncStatus === "syncing"
                            ? "Syncing across devices..."
                            : "Sync needs Firestore setup"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          setMenuOpen(false);
                          await logout();
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg text-red-500 hover:bg-red-500/10 font-medium transition-colors"
                      >
                        Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors shadow-sm"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {children}
      </main>

      <AuthModal />
    </div>
  );
}
