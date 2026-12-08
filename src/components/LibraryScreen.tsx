"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { registerBackButtonHandler } from "../lib/back-button";
import { isNativeApp } from "../lib/capacitor-native";
import type { MergedLibraryBook } from "../types/library";
import { AppShell } from "./AppShell";
import { CloudBookDownloadModal } from "./CloudBookDownloadModal";

declare global {
  interface Window {
    __SHARED_NOVEL_URL__?: string;
  }
}

type LibraryFilter = "all" | "reading" | "finished" | "cloud";
type LibrarySort = "recent" | "added" | "title";

function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 30) return `${days}d ago`;
  return new Date(epochMs).toLocaleDateString();
}

function platformLabel(platform: MergedLibraryBook["platform"], domain: string): string {
  if (platform === "kakuyomu") return "Kakuyomu";
  if (platform === "narou") {
    return domain.includes("novel18") ? "Narou R18" : "Narou";
  }
  return "EPUB";
}

export function LibraryScreen() {
  const router = useRouter();
  const {
    user,
    books,
    libraryLoading,
    syncStatus,
    syncError,
    openAuthModal,
    importEpubFile,
    exportBookAsEpub,
    deleteBook,
    readerSettings,
  } = useApp();

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sort, setSort] = useState<LibrarySort>("recent");
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(
    null
  );
  const [bookToDelete, setBookToDelete] = useState<MergedLibraryBook | null>(
    null
  );
  const [cloudDownloadTarget, setCloudDownloadTarget] = useState<{
    book: MergedLibraryBook;
    autoStart: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importTargetBookIdRef = useRef<string | null>(null);

  const theme = readerSettings.theme;
  const isSuperDark = theme === "super-dark";
  const isDark = theme === "dark" || isSuperDark;

  const cardClass = isSuperDark
    ? "bg-[#0a0a0c] border-zinc-900 hover:border-zinc-700"
    : isDark
    ? "bg-[#181b22] border-zinc-800 hover:border-zinc-700"
    : "bg-white border-stone-200/90 hover:border-stone-300 shadow-sm";

  const surfaceMuted = isSuperDark
    ? "bg-[#070709] border-zinc-900"
    : isDark
    ? "bg-[#151820] border-zinc-800"
    : "bg-stone-100/80 border-stone-200";

  const subtleText = isDark ? "text-zinc-400" : "text-stone-500";

  useEffect(() => {
    if (!bookToDelete) return;
    return registerBackButtonHandler(() => {
      setBookToDelete(null);
      return true;
    });
  }, [bookToDelete]);

  // Forward Android Capacitor share intents directly to /downloader
  useEffect(() => {
    if (!isNativeApp()) return;
    if (window.__SHARED_NOVEL_URL__) {
      const shared = window.__SHARED_NOVEL_URL__;
      delete window.__SHARED_NOVEL_URL__;
      router.push(`/downloader?url=${encodeURIComponent(shared)}`);
    }
    const onSharedUrl = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail.trim()) {
        router.push(`/downloader?url=${encodeURIComponent(detail.trim())}`);
      }
    };
    window.addEventListener("novel-shared-url", onSharedUrl);
    return () => window.removeEventListener("novel-shared-url", onSharedUrl);
  }, [router]);

  const showToast = (text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  const triggerEpubImport = (targetBookId?: string) => {
    importTargetBookIdRef.current = targetBookId || null;
    fileInputRef.current?.click();
  };

  const handleImportEpub = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const targetBookId = importTargetBookIdRef.current || undefined;
    importTargetBookIdRef.current = null;
    if (!file) return;

    setImporting(true);
    try {
      const meta = await importEpubFile(
        file,
        targetBookId ? { targetBookId } : undefined
      );
      showToast(`Imported "${meta.title}" (${meta.totalChapters} chapters).`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to import EPUB file.",
        true
      );
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async (book: MergedLibraryBook) => {
    try {
      await exportBookAsEpub(book.id);
      showToast(`Exported "${book.title}.epub"`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not export EPUB.",
        true
      );
    }
  };

  const openBook = (book: MergedLibraryBook) => {
    if (book.hasLocalContent) {
      router.push(`/reader?id=${encodeURIComponent(book.id)}`);
    } else {
      setCloudDownloadTarget({
        book,
        autoStart: Boolean(book.sourceUrl),
      });
    }
  };

  const continueBook = useMemo(() => {
    return books[0] || null;
  }, [books]);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = books.filter((b) => {
      if (q) {
        const matches =
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.platform.toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (filter === "reading") return b.overallPercent > 0 && b.overallPercent < 100;
      if (filter === "finished") return b.overallPercent >= 100;
      if (filter === "cloud") return !b.hasLocalContent;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title);
      if (sort === "added") return b.addedAt - a.addedAt;
      return b.lastReadAt - a.lastReadAt;
    });

    return list;
  }, [books, search, filter, sort]);

  return (
    <AppShell activeTab="library">
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,application/epub+zip"
        onChange={handleImportEpub}
        className="hidden"
      />

      {toast && (
        <div
          className={`mb-5 rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            toast.isError
              ? "border-red-500/40 bg-red-500/10 text-red-400"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sync Prompt / Error Banner */}
      {!user ? (
        <div
          className={`mb-6 rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${surfaceMuted}`}
        >
          <div className="flex items-start sm:items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                />
              </svg>
            </span>
            <div>
              <p className="text-sm font-semibold">
                Sync reading progress across devices
              </p>
              <p className={`text-xs mt-0.5 ${subtleText}`}>
                Sign in with Google or email to back up your library, chapter
                progress, and reader settings across web and Android.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAuthModal}
            className="shrink-0 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors"
          >
            Sign In / Sign Up
          </button>
        </div>
      ) : syncStatus === "error" && syncError ? (
        <div className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-400">
          <strong>Cloud Sync Notice:</strong> {syncError}
        </div>
      ) : null}

      {/* Continue Reading Hero */}
      {continueBook && (
        <section className="mb-8">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider opacity-60">
              Continue Reading
            </h2>
            <span className={`text-xs ${subtleText}`}>
              Last opened {formatRelativeTime(continueBook.lastReadAt)}
            </span>
          </div>

          <div
            className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row gap-4 sm:gap-6 items-start sm:items-center transition-colors ${cardClass}`}
          >
            {/* Cover thumbnail */}
            <div
              onClick={() => openBook(continueBook)}
              className="w-20 h-28 sm:w-24 sm:h-36 rounded-xl shrink-0 overflow-hidden shadow-md cursor-pointer relative flex flex-col justify-between p-2.5 text-white select-none"
              style={
                continueBook.coverDataUrl
                  ? undefined
                  : {
                      background: `linear-gradient(145deg, hsl(${continueBook.coverHue}, 58%, 36%), hsl(${
                        (continueBook.coverHue + 38) % 360
                      }, 62%, 22%))`,
                    }
              }
            >
              {continueBook.coverDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={continueBook.coverDataUrl}
                  alt={continueBook.title}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <>
                  <span className="text-[9px] uppercase tracking-wider font-semibold bg-black/25 px-1.5 py-0.5 rounded w-fit">
                    {platformLabel(continueBook.platform, continueBook.domain)}
                  </span>
                  <span className="text-[11px] font-bold leading-tight line-clamp-4">
                    {continueBook.title}
                  </span>
                </>
              )}
            </div>

            <div className="flex-1 min-w-0 w-full">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                    isDark
                      ? "bg-indigo-500/15 text-indigo-300"
                      : "bg-indigo-50 text-indigo-700"
                  }`}
                >
                  {platformLabel(continueBook.platform, continueBook.domain)}
                </span>
                {continueBook.isSynced && (
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                      isDark
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    Synced
                  </span>
                )}
                {!continueBook.hasLocalContent && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-500">
                    Cloud only — download from website to continue
                  </span>
                )}
              </div>

              <h3 className="text-lg sm:text-xl font-bold truncate">
                {continueBook.title}
              </h3>
              {continueBook.author && (
                <p className={`text-xs sm:text-sm truncate mt-0.5 ${subtleText}`}>
                  {continueBook.author}
                </p>
              )}

              <p className={`text-xs mt-2.5 truncate ${subtleText}`}>
                Chapter {continueBook.currentChapterIndex + 1} of{" "}
                {continueBook.totalChapters}
                {continueBook.currentChapterTitle
                  ? ` — ${continueBook.currentChapterTitle}`
                  : ""}
              </p>

              <div className="mt-2 flex items-center gap-3">
                <div
                  className={`flex-1 h-2 rounded-full overflow-hidden ${
                    isDark ? "bg-zinc-800" : "bg-stone-200"
                  }`}
                >
                  <div
                    className="h-full bg-indigo-500 rounded-full transition-all"
                    style={{ width: `${continueBook.overallPercent}%` }}
                  />
                </div>
                <span className="text-xs font-semibold tabular-nums">
                  {continueBook.overallPercent}%
                </span>
              </div>

              <div className="mt-4 flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => openBook(continueBook)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors shadow-sm"
                >
                  {continueBook.hasLocalContent
                    ? "Continue Reading"
                    : continueBook.sourceUrl
                    ? "Download & Continue"
                    : "Download from Website"}
                </button>
                {!continueBook.hasLocalContent && (
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => triggerEpubImport(continueBook.id)}
                    className={`px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50 ${
                      isSuperDark
                        ? "bg-[#0a0a0c] border-zinc-800 hover:border-zinc-700"
                        : isDark
                        ? "bg-[#1c202a] border-zinc-700 hover:border-zinc-600"
                        : "bg-white border-stone-300 hover:bg-stone-50"
                    }`}
                  >
                    Import EPUB
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Library Header & Controls */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Your Library</h1>
            <p className={`text-xs mt-0.5 ${subtleText}`}>
              {books.length} {books.length === 1 ? "book" : "books"}
              {user && syncStatus === "synced" ? " • Account sync active" : " • Stored on this device"}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Link
              href="/downloader?tab=updates"
              className={`px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                isSuperDark
                  ? "bg-[#0a0a0c] border-zinc-800 hover:border-zinc-700"
                  : isDark
                  ? "bg-[#1c202a] border-zinc-700 hover:border-zinc-600"
                  : "bg-white border-stone-300 hover:bg-stone-50"
              }`}
            >
              Check Updates
            </Link>
            <button
              type="button"
              disabled={importing}
              onClick={() => triggerEpubImport()}
              className={`px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50 ${
                isSuperDark
                  ? "bg-[#0a0a0c] border-zinc-800 hover:border-zinc-700"
                  : isDark
                  ? "bg-[#1c202a] border-zinc-700 hover:border-zinc-600"
                  : "bg-white border-stone-300 hover:bg-stone-50"
              }`}
            >
              {importing ? "Importing..." : "+ Import EPUB"}
            </button>
            <Link
              href="/downloader"
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors shadow-sm"
            >
              + Download Novel
            </Link>
          </div>
        </div>

        {/* Search, Filter, Sort bar */}
        {books.length > 0 && (
          <div className="flex flex-col md:flex-row gap-3 mb-5">
            <div className="relative flex-1">
              <svg
                className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${subtleText}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                />
              </svg>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title or author..."
                className={`w-full pl-10 pr-4 py-2 rounded-xl border text-sm outline-none transition-colors ${
                  isSuperDark
                    ? "bg-[#0a0a0c] border-zinc-800 placeholder-zinc-600 focus:border-indigo-500"
                    : isDark
                    ? "bg-[#181b22] border-zinc-800 placeholder-zinc-500 focus:border-indigo-400"
                    : "bg-white border-stone-200 placeholder-stone-400 focus:border-indigo-500"
                }`}
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  ["all", "All"],
                  ["reading", "Reading"],
                  ["finished", "Finished"],
                  ["cloud", "Cloud Only"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                    filter === key
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : isSuperDark
                      ? "bg-[#0a0a0c] border-zinc-900 text-zinc-400 hover:text-zinc-200"
                      : isDark
                      ? "bg-[#181b22] border-zinc-800 text-zinc-400 hover:text-zinc-200"
                      : "bg-white border-stone-200 text-stone-600 hover:text-stone-900"
                  }`}
                >
                  {label}
                </button>
              ))}

              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as LibrarySort)}
                aria-label="Sort library"
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium outline-none ${
                  isSuperDark
                    ? "bg-[#0a0a0c] border-zinc-800 text-zinc-300"
                    : isDark
                    ? "bg-[#181b22] border-zinc-800 text-zinc-300"
                    : "bg-white border-stone-200 text-stone-700"
                }`}
              >
                <option value="recent">Sort: Last Read</option>
                <option value="added">Sort: Recently Added</option>
                <option value="title">Sort: Title</option>
              </select>
            </div>
          </div>
        )}

        {/* Loading skeleton */}
        {libraryLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className={`h-44 rounded-2xl border animate-pulse ${surfaceMuted}`}
              />
            ))}
          </div>
        ) : books.length === 0 ? (
          /* Empty Library State */
          <div
            className={`rounded-3xl border border-dashed p-10 sm:p-14 text-center ${surfaceMuted}`}
          >
            <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center mb-4">
              <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.8}
                  d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                />
              </svg>
            </div>
            <h2 className="text-lg font-bold">Your library is empty</h2>
            <p className={`text-sm mt-1.5 max-w-md mx-auto ${subtleText}`}>
              Download a web novel from Kakuyomu, Shosetsuka ni Narou, or Narou
              R18 — or import an existing <code>.epub</code> file to start
              reading right away.
            </p>
            <div className="mt-6 flex items-center justify-center gap-3 flex-wrap">
              <Link
                href="/downloader"
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors shadow-sm"
              >
                Open Downloader
              </Link>
              <button
                type="button"
                onClick={() => triggerEpubImport()}
                className={`px-5 py-2.5 rounded-xl border text-sm font-semibold transition-colors ${
                  isDark
                    ? "border-zinc-700 hover:bg-zinc-800"
                    : "border-stone-300 bg-white hover:bg-stone-50"
                }`}
              >
                Import EPUB File
              </button>
            </div>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className={`rounded-2xl border p-8 text-center ${surfaceMuted}`}>
            <p className="text-sm font-medium">No books match your filter.</p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
              className="mt-2 text-xs text-indigo-500 font-semibold hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : (
          /* Books Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredBooks.map((book) => (
              <article
                key={book.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 transition-all ${cardClass}`}
              >
                <div className="flex gap-3.5 min-w-0">
                  {/* Cover */}
                  <div
                    onClick={() => openBook(book)}
                    className="w-16 h-24 rounded-xl shrink-0 overflow-hidden shadow cursor-pointer relative flex flex-col justify-between p-2 text-white select-none"
                    style={
                      book.coverDataUrl
                        ? undefined
                        : {
                            background: `linear-gradient(145deg, hsl(${book.coverHue}, 56%, 36%), hsl(${
                              (book.coverHue + 38) % 360
                            }, 60%, 22%))`,
                          }
                    }
                  >
                    {book.coverDataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={book.coverDataUrl}
                        alt={book.title}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <>
                        <span className="text-[8px] uppercase font-bold tracking-wide bg-black/25 px-1 py-0.5 rounded w-fit">
                          {platformLabel(book.platform, book.domain)}
                        </span>
                        <span className="text-[10px] font-bold leading-tight line-clamp-3">
                          {book.title}
                        </span>
                      </>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap mb-1">
                      {book.hasLocalContent ? (
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            isDark
                              ? "bg-zinc-800 text-zinc-300"
                              : "bg-stone-100 text-stone-600"
                          }`}
                        >
                          On Device
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                          Cloud Only
                        </span>
                      )}
                      {book.isSynced && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500">
                          Synced
                        </span>
                      )}
                    </div>

                    <h3
                      onClick={() => openBook(book)}
                      className="font-bold text-sm leading-snug line-clamp-2 cursor-pointer hover:text-indigo-500 transition-colors"
                    >
                      {book.title}
                    </h3>
                    {book.author && (
                      <p className={`text-xs truncate mt-0.5 ${subtleText}`}>
                        {book.author}
                      </p>
                    )}

                    <p className={`text-[11px] mt-2 truncate ${subtleText}`}>
                      Ch. {book.currentChapterIndex + 1} / {book.totalChapters} •{" "}
                      {book.overallPercent}%
                    </p>
                    <div
                      className={`mt-1.5 h-1.5 rounded-full overflow-hidden ${
                        isDark ? "bg-zinc-800" : "bg-stone-200"
                      }`}
                    >
                      <div
                        className="h-full bg-indigo-500 rounded-full"
                        style={{ width: `${book.overallPercent}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Card Footer Actions */}
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-current/10">
                  <button
                    type="button"
                    onClick={() => openBook(book)}
                    className="flex-1 py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
                  >
                    {book.hasLocalContent
                      ? book.overallPercent > 0
                        ? "Continue"
                        : "Read"
                      : book.sourceUrl
                      ? "Download & Continue"
                      : "Download from Site"}
                  </button>

                  {book.hasLocalContent ? (
                    <button
                      type="button"
                      onClick={() => void handleExport(book)}
                      title="Export as EPUB file"
                      className={`p-1.5 rounded-lg border text-xs transition-colors ${
                        isDark
                          ? "border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                          : "border-stone-200 text-stone-500 hover:text-stone-900 hover:bg-stone-100"
                      }`}
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                        />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => triggerEpubImport(book.id)}
                      title="Import local .epub file instead"
                      className={`p-1.5 rounded-lg border text-xs transition-colors disabled:opacity-50 ${
                        isDark
                          ? "border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                          : "border-stone-200 text-stone-500 hover:text-stone-900 hover:bg-stone-100"
                      }`}
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                        />
                      </svg>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setBookToDelete(book)}
                    title="Remove book"
                    className={`p-1.5 rounded-lg border text-xs transition-colors ${
                      isDark
                        ? "border-zinc-800 text-zinc-400 hover:text-red-400 hover:border-red-500/40"
                        : "border-stone-200 text-stone-500 hover:text-red-600 hover:border-red-300"
                    }`}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Delete Confirmation Modal */}
      {bookToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setBookToDelete(null)}
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl ${
              isSuperDark
                ? "bg-[#0a0a0c] border-zinc-800 text-zinc-100"
                : isDark
                ? "bg-[#181b22] border-zinc-700 text-zinc-100"
                : "bg-white border-stone-200 text-stone-900"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold">Remove from Library?</h3>
            <p className={`text-xs mt-1.5 leading-relaxed ${subtleText}`}>
              <strong className="font-semibold">{bookToDelete.title}</strong>
              {bookToDelete.isSynced && user
                ? " is synced to your account. Choose whether to clear only this device's cached chapters or delete it across all devices."
                : " will be removed from this device."}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {bookToDelete.hasLocalContent && bookToDelete.isSynced && user && (
                <button
                  type="button"
                  onClick={async () => {
                    const target = bookToDelete;
                    setBookToDelete(null);
                    await deleteBook(target.id, { removeFromCloud: false });
                    showToast(`Removed local copy of "${target.title}".`);
                  }}
                  className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    isDark
                      ? "border-zinc-700 hover:bg-zinc-800"
                      : "border-stone-300 hover:bg-stone-100"
                  }`}
                >
                  Remove local cache only (keep cloud progress)
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const target = bookToDelete;
                  setBookToDelete(null);
                  await deleteBook(target.id, { removeFromCloud: true });
                  showToast(`Deleted "${target.title}" from library.`);
                }}
                className="w-full py-2 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors"
              >
                {bookToDelete.isSynced && user
                  ? "Delete everywhere (this device & cloud)"
                  : "Delete from this device"}
              </button>
              <button
                type="button"
                onClick={() => setBookToDelete(null)}
                className={`w-full py-2 px-3 rounded-xl text-xs font-medium ${subtleText}`}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Cloud-Only Book Direct Website Download Modal */}
      {cloudDownloadTarget && (
        <CloudBookDownloadModal
          book={cloudDownloadTarget.book}
          autoStart={cloudDownloadTarget.autoStart}
          onClose={() => setCloudDownloadTarget(null)}
          onReadyToRead={(readyBookId, autoOpen) => {
            setCloudDownloadTarget(null);
            if (autoOpen) {
              router.push(`/reader?id=${encodeURIComponent(readyBookId)}`);
            } else {
              showToast(`"${cloudDownloadTarget.book.title}" is ready to read.`);
            }
          }}
        />
      )}
    </AppShell>
  );
}
