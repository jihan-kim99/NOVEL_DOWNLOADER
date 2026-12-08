"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { getLocalBook } from "../lib/local-library-db";
import { sanitizeChapterHtml } from "../lib/sanitize-html";
import type {
  LocalBookRecord,
  ReaderFontFamily,
  ReaderTheme,
} from "../types/library";
import { AuthModal } from "./AuthModal";

const FONT_STACKS: Record<ReaderFontFamily, { label: string; sample: string; stack: string }> = {
  serif: {
    label: "Mincho / Serif",
    sample: "Aa あ",
    stack:
      '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", Georgia, Cambria, serif',
  },
  sans: {
    label: "Gothic / Sans",
    sample: "Aa あ",
    stack:
      'var(--font-geist-sans), "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif',
  },
  georgia: {
    label: "Classic Book",
    sample: "Aa あ",
    stack: 'Georgia, "Palatino Linotype", "Book Antiqua", Palatino, serif',
  },
  mono: {
    label: "Monospace",
    sample: "Aa あ",
    stack: 'var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace',
  },
};

const THEME_STYLES: Record<
  ReaderTheme,
  {
    label: string;
    desc: string;
    bg: string;
    text: string;
    hudBg: string;
    panelBg: string;
    border: string;
    mutedText: string;
    swatchBg: string;
    swatchText: string;
  }
> = {
  normal: {
    label: "Normal",
    desc: "Warm paper",
    bg: "#faf8f4",
    text: "#1f1d1a",
    hudBg: "rgba(250, 248, 244, 0.94)",
    panelBg: "#ffffff",
    border: "#e5e0d5",
    mutedText: "#6b655c",
    swatchBg: "#faf8f4",
    swatchText: "#1f1d1a",
  },
  dark: {
    label: "Dark",
    desc: "Soft slate",
    bg: "#16181e",
    text: "#d8dde6",
    hudBg: "rgba(22, 24, 30, 0.94)",
    panelBg: "#1c1f28",
    border: "#2a2f3d",
    mutedText: "#8b93a6",
    swatchBg: "#16181e",
    swatchText: "#d8dde6",
  },
  "super-dark": {
    label: "Super Dark",
    desc: "True OLED black",
    bg: "#000000",
    text: "#9da3b0",
    hudBg: "rgba(0, 0, 0, 0.96)",
    panelBg: "#0a0a0c",
    border: "#1d1d22",
    mutedText: "#666a75",
    swatchBg: "#000000",
    swatchText: "#9da3b0",
  },
};

export function ReaderScreen() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const bookId = searchParams.get("id") || "";

  const {
    books,
    user,
    syncStatus,
    openAuthModal,
    updateBookProgress,
    readerSettings,
    updateReaderSettings,
    resetReaderSettings,
  } = useApp();

  const [record, setRecord] = useState<LocalBookRecord | null>(null);
  const [loadedBookId, setLoadedBookId] = useState<string>("");
  const [chapterIndex, setChapterIndex] = useState(0);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocSearch, setTocSearch] = useState("");
  const [dismissedRemoteAt, setDismissedRemoteAt] = useState<number>(0);
  const [localProgressAt, setLocalProgressAt] = useState<number>(0);

  const loading = Boolean(bookId) && loadedBookId !== bookId;

  const pendingRestoreScrollRef = useRef<number | null>(null);
  const currentStateRef = useRef({
    bookId: "",
    chapterIndex: 0,
    chapterTitle: "",
    scrollPercent: 0,
    totalChapters: 0,
  });

  const mergedBook = useMemo(
    () => books.find((b) => b.id === bookId) || null,
    [books, bookId]
  );

  // Load book chapters from IndexedDB
  useEffect(() => {
    let active = true;
    if (!bookId) {
      return;
    }

    getLocalBook(bookId)
      .then((loaded) => {
        if (!active) return;
        setRecord(loaded);
        if (loaded && loaded.chapters.length > 0) {
          const initialChapter = Math.max(
            0,
            Math.min(
              loaded.meta.currentChapterIndex,
              loaded.chapters.length - 1
            )
          );
          setChapterIndex(initialChapter);
          setScrollPercent(loaded.meta.scrollPercent || 0);
          pendingRestoreScrollRef.current = loaded.meta.scrollPercent || 0;
          setLocalProgressAt(loaded.meta.lastReadAt);
        }
      })
      .catch((err) => {
        console.error("Failed to load book:", err);
        if (active) setRecord(null);
      })
      .finally(() => {
        if (active) setLoadedBookId(bookId);
      });

    return () => {
      active = false;
    };
  }, [bookId]);

  // Detect newer reading progress pushed from another device via Firestore
  const remoteUpdateBanner = useMemo(() => {
    if (!mergedBook || !record || loading) return null;
    if (mergedBook.lastReadAt <= dismissedRemoteAt) return null;
    if (
      mergedBook.lastReadAt > localProgressAt + 3000 &&
      (mergedBook.currentChapterIndex !== chapterIndex ||
        Math.abs(mergedBook.scrollPercent - scrollPercent) > 10)
    ) {
      const targetChapter = Math.min(
        mergedBook.currentChapterIndex,
        Math.max(0, record.chapters.length - 1)
      );
      return {
        lastReadAt: mergedBook.lastReadAt,
        chapterIndex: targetChapter,
        scrollPercent: mergedBook.scrollPercent,
        chapterTitle:
          mergedBook.currentChapterTitle ||
          record.chapters[targetChapter]?.title ||
          `Chapter ${targetChapter + 1}`,
      };
    }
    return null;
  }, [
    mergedBook,
    record,
    loading,
    dismissedRemoteAt,
    localProgressAt,
    chapterIndex,
    scrollPercent,
  ]);

  const currentChapter = useMemo(() => {
    if (!record || record.chapters.length === 0) return null;
    return record.chapters[chapterIndex] || record.chapters[0];
  }, [record, chapterIndex]);

  const sanitizedHtml = useMemo(() => {
    if (!currentChapter) return "";
    return sanitizeChapterHtml(currentChapter.content);
  }, [currentChapter]);

  // Keep latest reading position in ref for flush on unmount / pagehide
  useEffect(() => {
    if (!record || !currentChapter) return;
    currentStateRef.current = {
      bookId: record.meta.id,
      chapterIndex,
      chapterTitle: currentChapter.title,
      scrollPercent,
      totalChapters: record.chapters.length,
    };
  }, [record, currentChapter, chapterIndex, scrollPercent]);

  // Restore scroll position after chapter renders
  useEffect(() => {
    if (loading || !currentChapter) return;
    const targetPct = pendingRestoreScrollRef.current;
    if (targetPct === null) return;
    pendingRestoreScrollRef.current = null;

    requestAnimationFrame(() => {
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const targetY = targetPct > 0 ? Math.round((targetPct / 100) * maxScroll) : 0;
      window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
    });
  }, [loading, chapterIndex, currentChapter]);

  // Track scroll progress and persist locally + sync debounced to Firestore
  useEffect(() => {
    if (loading || !record || !currentChapter) return;

    let rafId: number | null = null;
    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const maxScroll = Math.max(
          1,
          document.documentElement.scrollHeight - window.innerHeight
        );
        const pct = Math.max(
          0,
          Math.min(100, Math.round((window.scrollY / maxScroll) * 100))
        );
        setScrollPercent(pct);
        setLocalProgressAt(Date.now());
        void updateBookProgress(record.meta.id, {
          currentChapterIndex: chapterIndex,
          currentChapterTitle: currentChapter.title,
          scrollPercent: pct,
          totalChapters: record.chapters.length,
        });
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [loading, record, currentChapter, chapterIndex, updateBookProgress]);

  // Flush reading progress immediately when hiding tab or leaving reader
  useEffect(() => {
    const flush = () => {
      const s = currentStateRef.current;
      if (!s.bookId || s.totalChapters <= 0) return;
      void updateBookProgress(
        s.bookId,
        {
          currentChapterIndex: s.chapterIndex,
          currentChapterTitle: s.chapterTitle,
          scrollPercent: s.scrollPercent,
          totalChapters: s.totalChapters,
        },
        { immediateCloud: true }
      );
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };

    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [updateBookProgress]);

  const goToChapter = useCallback(
    (nextIndex: number, targetScrollPct = 0) => {
      if (!record) return;
      const clamped = Math.max(
        0,
        Math.min(nextIndex, record.chapters.length - 1)
      );
      const nextChapter = record.chapters[clamped];
      if (!nextChapter) return;

      pendingRestoreScrollRef.current = targetScrollPct;
      setChapterIndex(clamped);
      setScrollPercent(targetScrollPct);
      setTocOpen(false);
      setLocalProgressAt(Date.now());

      void updateBookProgress(
        record.meta.id,
        {
          currentChapterIndex: clamped,
          currentChapterTitle: nextChapter.title,
          scrollPercent: targetScrollPct,
          totalChapters: record.chapters.length,
        },
        { immediateCloud: true }
      );
    },
    [record, updateBookProgress]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === "Escape") {
        setTocOpen(false);
        setSettingsOpen(false);
      } else if (e.key === "ArrowLeft" && !tocOpen && !settingsOpen) {
        if (chapterIndex > 0) goToChapter(chapterIndex - 1, 0);
      } else if (e.key === "ArrowRight" && !tocOpen && !settingsOpen) {
        if (record && chapterIndex < record.chapters.length - 1) {
          goToChapter(chapterIndex + 1, 0);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chapterIndex, record, tocOpen, settingsOpen, goToChapter]);

  const themeStyle = THEME_STYLES[readerSettings.theme];
  const fontStack = FONT_STACKS[readerSettings.fontFamily].stack;

  const filteredChapters = useMemo(() => {
    if (!record) return [];
    const q = tocSearch.trim().toLowerCase();
    if (!q) return record.chapters;
    return record.chapters.filter(
      (ch, idx) =>
        ch.title.toLowerCase().includes(q) || String(idx + 1).includes(q)
    );
  }, [record, tocSearch]);

  const overallPercent = useMemo(() => {
    if (!record || record.chapters.length === 0) return 0;
    return Math.round(
      ((chapterIndex + scrollPercent / 100) / record.chapters.length) * 100
    );
  }, [record, chapterIndex, scrollPercent]);

  const handleCanvasClick = (e: React.MouseEvent) => {
    // Don't toggle HUD if user is selecting text or clicking interactive elements
    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) return;
    if ((e.target as HTMLElement).closest("button, a, input, select")) return;
    if (tocOpen || settingsOpen) {
      setTocOpen(false);
      setSettingsOpen(false);
      return;
    }
    setHudVisible((v) => !v);
  };

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center p-6"
        style={{ backgroundColor: themeStyle.bg, color: themeStyle.text }}
      >
        <div className="text-center space-y-2">
          <div className="w-8 h-8 mx-auto rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
          <p className="text-sm opacity-75">Opening book...</p>
        </div>
      </div>
    );
  }

  if (!record || !currentChapter) {
    return (
      <div
        className="min-h-screen flex items-center justify-center p-6"
        style={{ backgroundColor: themeStyle.bg, color: themeStyle.text }}
      >
        <div
          className="max-w-md w-full rounded-2xl border p-6 text-center space-y-4"
          style={{
            backgroundColor: themeStyle.panelBg,
            borderColor: themeStyle.border,
          }}
        >
          <h1 className="text-lg font-bold">Book not found on this device</h1>
          <p className="text-xs leading-relaxed" style={{ color: themeStyle.mutedText }}>
            {mergedBook?.sourceUrl
              ? `"${mergedBook.title}" is in your synced library, but its chapters haven't been downloaded to this device yet.`
              : "This book is not cached locally yet. Return to your Library to open or download it."}
          </p>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <Link
              href="/"
              className="px-4 py-2 rounded-xl border text-xs font-semibold"
              style={{ borderColor: themeStyle.border }}
            >
              Back to Library
            </Link>
            {mergedBook?.sourceUrl && (
              <button
                type="button"
                onClick={() =>
                  router.push(
                    `/downloader?url=${encodeURIComponent(mergedBook.sourceUrl)}`
                  )
                }
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Download Now
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const hasPrev = chapterIndex > 0;
  const hasNext = chapterIndex < record.chapters.length - 1;

  return (
    <div
      className="min-h-screen transition-colors duration-200 selection:bg-indigo-500/30"
      style={{
        backgroundColor: themeStyle.bg,
        color: themeStyle.text,
      }}
    >
      {/* Top Floating HUD */}
      <header
        className={`fixed top-0 left-0 right-0 z-30 border-b backdrop-blur-md transition-transform duration-200 ${
          hudVisible ? "translate-y-0" : "-translate-y-full"
        }`}
        style={{
          backgroundColor: themeStyle.hudBg,
          borderColor: themeStyle.border,
        }}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href="/"
              aria-label="Back to Library"
              className="p-2 rounded-xl hover:bg-current/10 transition-colors shrink-0"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 19l-7-7 7-7"
                />
              </svg>
            </Link>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold truncate">
                {record.meta.title}
              </p>
              <p
                className="text-[11px] truncate"
                style={{ color: themeStyle.mutedText }}
              >
                Ch. {chapterIndex + 1} / {record.chapters.length} •{" "}
                {currentChapter.title}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Sync indicator / Sign in */}
            {user ? (
              <span
                title={
                  syncStatus === "synced"
                    ? `Progress synced to ${user.email}`
                    : `Sync status: ${syncStatus}`
                }
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium"
                style={{ color: themeStyle.mutedText }}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    syncStatus === "synced"
                      ? "bg-emerald-500"
                      : syncStatus === "syncing"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-red-500"
                  }`}
                />
                Synced
              </span>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="hidden sm:inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold text-indigo-400 hover:bg-indigo-500/10 transition-colors"
              >
                Sign in to sync
              </button>
            )}

            {/* TOC button */}
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                setTocOpen((v) => !v);
              }}
              aria-label="Table of contents"
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                tocOpen ? "bg-indigo-600 text-white" : "hover:bg-current/10"
              }`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h10"
                />
              </svg>
              <span className="hidden sm:inline">Chapters</span>
            </button>

            {/* Reader Settings (Aa) button */}
            <button
              type="button"
              onClick={() => {
                setTocOpen(false);
                setSettingsOpen((v) => !v);
              }}
              aria-label="Appearance and typography settings"
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors ${
                settingsOpen ? "bg-indigo-600 text-white" : "hover:bg-current/10"
              }`}
            >
              <span>Aa</span>
            </button>
          </div>
        </div>
      </header>

      {/* Remote Progress Sync Notification Banner */}
      {remoteUpdateBanner && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 px-4 w-full max-w-md">
          <div
            className="rounded-xl border px-3.5 py-2.5 shadow-xl flex items-center justify-between gap-3 text-xs"
            style={{
              backgroundColor: themeStyle.panelBg,
              borderColor: themeStyle.border,
            }}
          >
            <div className="min-w-0">
              <p className="font-semibold">Progress updated on another device</p>
              <p className="truncate opacity-75">
                Ch. {remoteUpdateBanner.chapterIndex + 1}:{" "}
                {remoteUpdateBanner.chapterTitle} ({remoteUpdateBanner.scrollPercent}%)
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  goToChapter(
                    remoteUpdateBanner.chapterIndex,
                    remoteUpdateBanner.scrollPercent
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-semibold"
              >
                Jump
              </button>
              <button
                type="button"
                onClick={() => setDismissedRemoteAt(remoteUpdateBanner.lastReadAt)}
                className="px-2 py-1 rounded-lg opacity-70 hover:opacity-100"
              >
                Stay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Reading Canvas */}
      <article
        onClick={handleCanvasClick}
        className="min-h-screen cursor-pointer"
        style={{
          paddingTop: `${Math.max(72, readerSettings.marginY + 48)}px`,
          paddingBottom: `${Math.max(100, readerSettings.marginY + 72)}px`,
          paddingLeft: `${readerSettings.marginX}px`,
          paddingRight: `${readerSettings.marginX}px`,
        }}
      >
        <div
          className="mx-auto transition-all duration-150"
          style={{
            maxWidth: `${readerSettings.maxWidth}px`,
            opacity: readerSettings.brightness / 100,
          }}
        >
          {/* Chapter Heading */}
          <div
            className="mb-8 pb-5 border-b"
            style={{ borderColor: themeStyle.border }}
          >
            <p
              className="text-xs font-medium uppercase tracking-wider mb-1.5"
              style={{ color: themeStyle.mutedText }}
            >
              Chapter {chapterIndex + 1} of {record.chapters.length}
            </p>
            <h1
              className="font-bold leading-snug"
              style={{
                fontFamily: fontStack,
                fontSize: `${Math.min(34, readerSettings.fontSize + 6)}px`,
              }}
            >
              {currentChapter.title}
            </h1>
          </div>

          {/* Chapter Body */}
          <div
            className="reader-prose cursor-text"
            style={
              {
                fontFamily: fontStack,
                fontSize: `${readerSettings.fontSize}px`,
                lineHeight: readerSettings.lineHeight,
                textAlign: readerSettings.textAlign,
                "--reader-paragraph-spacing": `${readerSettings.paragraphSpacing}em`,
              } as React.CSSProperties
            }
            dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
          />

          {/* End-of-Chapter Inline Navigation */}
          <div
            className="mt-14 pt-8 border-t flex items-center justify-between gap-3"
            style={{ borderColor: themeStyle.border }}
          >
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => goToChapter(chapterIndex - 1, 0)}
              className="flex-1 py-3 px-4 rounded-xl border text-xs sm:text-sm font-semibold transition-colors disabled:opacity-35 hover:bg-current/5"
              style={{ borderColor: themeStyle.border }}
            >
              ← Previous Chapter
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => goToChapter(chapterIndex + 1, 0)}
              className="flex-1 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-35"
            >
              {hasNext ? "Next Chapter →" : "End of Book"}
            </button>
          </div>
        </div>
      </article>

      {/* Bottom Floating HUD */}
      <footer
        className={`fixed bottom-0 left-0 right-0 z-30 border-t backdrop-blur-md transition-transform duration-200 ${
          hudVisible ? "translate-y-0" : "translate-y-full"
        }`}
        style={{
          backgroundColor: themeStyle.hudBg,
          borderColor: themeStyle.border,
        }}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-5 py-2.5 flex items-center gap-3">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => goToChapter(chapterIndex - 1, 0)}
            className="px-3 py-1.5 rounded-lg border text-xs font-semibold disabled:opacity-35 hover:bg-current/10 transition-colors shrink-0"
            style={{ borderColor: themeStyle.border }}
          >
            Prev
          </button>

          <div className="flex-1 min-w-0">
            <div
              className="flex items-center justify-between text-[11px] mb-1"
              style={{ color: themeStyle.mutedText }}
            >
              <span className="truncate">
                Ch. {chapterIndex + 1}/{record.chapters.length} ({scrollPercent}%)
              </span>
              <span className="font-semibold tabular-nums shrink-0 ml-2">
                {overallPercent}% total
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, record.chapters.length - 1)}
              value={chapterIndex}
              onChange={(e) => goToChapter(Number(e.target.value), 0)}
              aria-label="Chapter scrubber"
              className="w-full accent-indigo-500 h-1.5 cursor-pointer"
            />
          </div>

          <button
            type="button"
            disabled={!hasNext}
            onClick={() => goToChapter(chapterIndex + 1, 0)}
            className="px-3 py-1.5 rounded-lg border text-xs font-semibold disabled:opacity-35 hover:bg-current/10 transition-colors shrink-0"
            style={{ borderColor: themeStyle.border }}
          >
            Next
          </button>
        </div>
      </footer>

      {/* Table of Contents Slide-Over Drawer */}
      {tocOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] flex justify-start"
          onClick={() => setTocOpen(false)}
        >
          <aside
            className="w-full max-w-sm h-full border-r flex flex-col shadow-2xl"
            style={{
              backgroundColor: themeStyle.panelBg,
              borderColor: themeStyle.border,
              color: themeStyle.text,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="p-4 border-b flex items-center justify-between gap-2"
              style={{ borderColor: themeStyle.border }}
            >
              <div>
                <h2 className="text-sm font-bold">Table of Contents</h2>
                <p className="text-[11px]" style={{ color: themeStyle.mutedText }}>
                  {record.chapters.length} chapters
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTocOpen(false)}
                className="p-1.5 rounded-lg hover:bg-current/10"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-3 border-b" style={{ borderColor: themeStyle.border }}>
              <input
                type="search"
                value={tocSearch}
                onChange={(e) => setTocSearch(e.target.value)}
                placeholder="Filter chapters..."
                className="w-full px-3 py-2 rounded-xl border text-xs outline-none bg-transparent"
                style={{ borderColor: themeStyle.border }}
              />
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filteredChapters.map((ch) => {
                const isActive = ch.index === chapterIndex;
                return (
                  <button
                    key={ch.index}
                    type="button"
                    onClick={() => goToChapter(ch.index, 0)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors flex items-center gap-2.5 ${
                      isActive
                        ? "bg-indigo-600 text-white font-semibold"
                        : "hover:bg-current/10"
                    }`}
                  >
                    <span
                      className={`tabular-nums text-[11px] shrink-0 w-8 ${
                        isActive ? "text-indigo-200" : "opacity-55"
                      }`}
                    >
                      #{ch.index + 1}
                    </span>
                    <span className="truncate">{ch.title}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Appearance & Typography Settings Drawer */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] flex justify-end items-end sm:items-stretch"
          onClick={() => setSettingsOpen(false)}
        >
          <aside
            className="w-full sm:max-w-sm max-h-[85vh] sm:max-h-full sm:h-full rounded-t-3xl sm:rounded-none border-t sm:border-t-0 sm:border-l flex flex-col shadow-2xl overflow-hidden"
            style={{
              backgroundColor: themeStyle.panelBg,
              borderColor: themeStyle.border,
              color: themeStyle.text,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-4 border-b flex items-center justify-between"
              style={{ borderColor: themeStyle.border }}
            >
              <div>
                <h2 className="text-sm font-bold">Reader Display Settings</h2>
                <p className="text-[11px]" style={{ color: themeStyle.mutedText }}>
                  {user
                    ? "Changes sync automatically to your account"
                    : "Saved on this device"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 rounded-lg hover:bg-current/10"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6 text-xs">
              {/* Theme Mode: Normal / Dark / Super Dark */}
              <div>
                <label className="block font-semibold uppercase tracking-wider text-[11px] opacity-70 mb-2.5">
                  Theme Mode
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["normal", "dark", "super-dark"] as ReaderTheme[]).map(
                    (t) => {
                      const st = THEME_STYLES[t];
                      const active = readerSettings.theme === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => updateReaderSettings({ theme: t })}
                          className={`rounded-xl p-2.5 text-left border-2 transition-all ${
                            active
                              ? "border-indigo-500 ring-2 ring-indigo-500/25"
                              : "border-transparent"
                          }`}
                          style={{
                            backgroundColor: st.swatchBg,
                            color: st.swatchText,
                            boxShadow: active
                              ? undefined
                              : `inset 0 0 0 1px ${st.border}`,
                          }}
                        >
                          <div className="font-bold text-xs">{st.label}</div>
                          <div className="text-[10px] opacity-70 mt-0.5">
                            {st.desc}
                          </div>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {/* Font Family */}
              <div>
                <label className="block font-semibold uppercase tracking-wider text-[11px] opacity-70 mb-2.5">
                  Font Family
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(FONT_STACKS) as ReaderFontFamily[]).map((f) => {
                    const info = FONT_STACKS[f];
                    const active = readerSettings.fontFamily === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => updateReaderSettings({ fontFamily: f })}
                        className={`rounded-xl p-2.5 border text-left transition-all ${
                          active
                            ? "border-indigo-500 bg-indigo-500/15"
                            : "hover:bg-current/5"
                        }`}
                        style={{
                          borderColor: active ? undefined : themeStyle.border,
                        }}
                      >
                        <div
                          className="text-base font-semibold leading-none mb-1"
                          style={{ fontFamily: info.stack }}
                        >
                          {info.sample}
                        </div>
                        <div className="text-[11px] opacity-80">{info.label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Size */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Font Size
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.fontSize}px
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateReaderSettings({
                        fontSize: Math.max(13, readerSettings.fontSize - 1),
                      })
                    }
                    className="w-9 h-8 rounded-lg border font-bold hover:bg-current/10"
                    style={{ borderColor: themeStyle.border }}
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={13}
                    max={30}
                    step={1}
                    value={readerSettings.fontSize}
                    onChange={(e) =>
                      updateReaderSettings({ fontSize: Number(e.target.value) })
                    }
                    className="flex-1 accent-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateReaderSettings({
                        fontSize: Math.min(30, readerSettings.fontSize + 1),
                      })
                    }
                    className="w-9 h-8 rounded-lg border font-bold hover:bg-current/10"
                    style={{ borderColor: themeStyle.border }}
                  >
                    A+
                  </button>
                </div>
              </div>

              {/* Line Height */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Line Spacing
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.lineHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.3}
                  max={2.4}
                  step={0.05}
                  value={readerSettings.lineHeight}
                  onChange={(e) =>
                    updateReaderSettings({ lineHeight: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Paragraph Spacing */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Paragraph Spacing
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.paragraphSpacing.toFixed(1)}em
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.8}
                  step={0.1}
                  value={readerSettings.paragraphSpacing}
                  onChange={(e) =>
                    updateReaderSettings({
                      paragraphSpacing: Number(e.target.value),
                    })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Horizontal Margins */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Side Margins
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.marginX}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={96}
                  step={4}
                  value={readerSettings.marginX}
                  onChange={(e) =>
                    updateReaderSettings({ marginX: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Vertical Margins */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Top &amp; Bottom Margins
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.marginY}px
                  </span>
                </div>
                <input
                  type="range"
                  min={16}
                  max={96}
                  step={8}
                  value={readerSettings.marginY}
                  onChange={(e) =>
                    updateReaderSettings({ marginY: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Content Column Width */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Reading Column Width
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.maxWidth}px
                  </span>
                </div>
                <input
                  type="range"
                  min={480}
                  max={1040}
                  step={20}
                  value={readerSettings.maxWidth}
                  onChange={(e) =>
                    updateReaderSettings({ maxWidth: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Text Alignment */}
              <div>
                <label className="block font-semibold uppercase tracking-wider text-[11px] opacity-70 mb-2">
                  Text Alignment
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["left", "Left Aligned"],
                      ["justify", "Justified"],
                    ] as const
                  ).map(([val, label]) => {
                    const active = readerSettings.textAlign === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => updateReaderSettings({ textAlign: val })}
                        className={`py-2 px-3 rounded-xl border font-semibold transition-colors ${
                          active
                            ? "border-indigo-500 bg-indigo-500/15"
                            : "hover:bg-current/5"
                        }`}
                        style={{
                          borderColor: active ? undefined : themeStyle.border,
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Text Brightness (Night Dimmer) */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                    Text Brightness
                  </label>
                  <span className="font-mono font-semibold">
                    {readerSettings.brightness}%
                  </span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={5}
                  value={readerSettings.brightness}
                  onChange={(e) =>
                    updateReaderSettings({ brightness: Number(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Reset Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={resetReaderSettings}
                  className="w-full py-2.5 rounded-xl border font-semibold hover:bg-current/5 transition-colors"
                  style={{ borderColor: themeStyle.border }}
                >
                  Reset to Default Settings
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      <AuthModal />
    </div>
  );
}
