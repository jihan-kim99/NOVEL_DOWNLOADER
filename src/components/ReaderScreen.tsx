"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useApp } from "../context/AppContext";
import { getLocalBook } from "../lib/local-library-db";
import { sanitizeChapterHtml } from "../lib/sanitize-html";
import {
  setNativeVolumeKeysEnabled,
  subscribeVolumeKeys,
} from "../lib/volume-keys";
import { registerBackButtonHandler } from "../lib/back-button";
import { setNativeSystemBarsMode } from "../lib/system-bars";
import type {
  LocalBookRecord,
  ReaderFontFamily,
  ReaderMode,
  ReaderTheme,
} from "../types/library";
import { AuthModal } from "./AuthModal";
import { CloudBookDownloadModal } from "./CloudBookDownloadModal";

const PAGE_COLUMN_GAP = 40;
const PAGED_FOOTER_HEIGHT = 30;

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
  const bookId = searchParams.get("id") || "";

  const {
    books,
    user,
    syncStatus,
    authModalOpen,
    openAuthModal,
    updateBookProgress,
    readerSettings,
    updateReaderSettings,
    resetReaderSettings,
  } = useApp();

  const [record, setRecord] = useState<LocalBookRecord | null>(null);
  const [loadedBookKey, setLoadedBookKey] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocSearch, setTocSearch] = useState("");
  const [dismissedRemoteAt, setDismissedRemoteAt] = useState<number>(0);
  const [localProgressAt, setLocalProgressAt] = useState<number>(0);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [currentPage, setCurrentPage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const expectedBookKey = `${bookId}:${reloadNonce}`;
  const loading = Boolean(bookId) && loadedBookKey !== expectedBookKey;
  const isPaged = readerSettings.readingMode === "paged";

  const pagedStageRef = useRef<HTMLDivElement | null>(null);
  const pageViewportRef = useRef<HTMLDivElement | null>(null);
  const pageTrackRef = useRef<HTMLDivElement | null>(null);
  const pageColumnsRef = useRef<HTMLDivElement | null>(null);
  const pendingRestoreTargetRef = useRef<number | "last" | null>(null);
  const currentPageRef = useRef(0);
  const totalPagesRef = useRef(1);
  const scrollPercentRef = useRef(0);
  const touchStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    multiTouch: boolean;
  } | null>(null);
  const lastSwipeAtRef = useRef(0);
  const lastWheelTurnAtRef = useRef(0);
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

  // Compute exact pixel dimensions for side-by-side book pages
  const pageMetrics = useMemo(() => {
    const padX = readerSettings.marginX;
    const padTop = Math.max(16, Math.min(readerSettings.marginY, 72));
    const padBottom = Math.max(
      12,
      Math.min(Math.round(readerSettings.marginY * 0.5), 48)
    );
    const pageWidth =
      stageSize.width > 0
        ? Math.max(
            220,
            Math.floor(Math.min(stageSize.width - padX * 2, readerSettings.maxWidth))
          )
        : 320;
    const pageHeight =
      stageSize.height > 0
        ? Math.max(
            180,
            Math.floor(
              stageSize.height - padTop - padBottom - PAGED_FOOTER_HEIGHT
            )
          )
        : 520;
    return {
      padX,
      padTop,
      padBottom,
      pageWidth,
      pageHeight,
      pageStride: pageWidth + PAGE_COLUMN_GAP,
    };
  }, [
    stageSize.width,
    stageSize.height,
    readerSettings.marginX,
    readerSettings.marginY,
    readerSettings.maxWidth,
  ]);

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
          const initialPct = loaded.meta.scrollPercent || 0;
          setChapterIndex(initialChapter);
          setScrollPercent(initialPct);
          scrollPercentRef.current = initialPct;
          pendingRestoreTargetRef.current = initialPct;
          setLocalProgressAt(loaded.meta.lastReadAt);
        }
      })
      .catch((err) => {
        console.error("Failed to load book:", err);
        if (active) setRecord(null);
      })
      .finally(() => {
        if (active) setLoadedBookKey(expectedBookKey);
      });

    return () => {
      active = false;
    };
  }, [bookId, expectedBookKey]);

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
    scrollPercentRef.current = scrollPercent;
    currentStateRef.current = {
      bookId: record.meta.id,
      chapterIndex,
      chapterTitle: currentChapter.title,
      scrollPercent,
      totalChapters: record.chapters.length,
    };
  }, [record, currentChapter, chapterIndex, scrollPercent]);

  // Measure paged reading stage viewport via ResizeObserver
  useEffect(() => {
    if (!isPaged || loading || !record || !currentChapter) return;
    const el = pagedStageRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setStageSize((prev) =>
          prev.width === w && prev.height === h ? prev : { width: w, height: h }
        );
      }
    };

    const rafId = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isPaged, loading, record, currentChapter]);

  // Recalculate total pages and restore/preserve reading position in paged mode
  useEffect(() => {
    if (
      !isPaged ||
      loading ||
      !record ||
      !currentChapter ||
      stageSize.width <= 0 ||
      stageSize.height <= 0
    ) {
      return;
    }

    let cancelled = false;
    let rafId: number | null = null;
    const stride = pageMetrics.pageStride;

    const recalculatePages = () => {
      if (cancelled) return;
      const colsEl = pageColumnsRef.current;
      if (!colsEl || stride <= 0) return;

      const sw = colsEl.scrollWidth;
      const nextTotal = Math.max(1, Math.ceil((sw - 2) / stride));

      let nextPage = currentPageRef.current;
      const pending = pendingRestoreTargetRef.current;
      let restoredFromLast = false;

      if (pending !== null) {
        pendingRestoreTargetRef.current = null;
        if (pending === "last") {
          nextPage = nextTotal - 1;
          restoredFromLast = true;
        } else {
          nextPage =
            nextTotal <= 1
              ? 0
              : Math.max(
                  0,
                  Math.min(
                    nextTotal - 1,
                    Math.round((pending / 100) * (nextTotal - 1))
                  )
                );
        }
      } else if (nextTotal !== totalPagesRef.current && nextTotal > 1) {
        // Preserve approximate reading position on resize / font size change
        nextPage = Math.max(
          0,
          Math.min(
            nextTotal - 1,
            Math.round((scrollPercentRef.current / 100) * (nextTotal - 1))
          )
        );
      } else {
        nextPage = Math.max(0, Math.min(nextPage, nextTotal - 1));
      }

      totalPagesRef.current = nextTotal;
      currentPageRef.current = nextPage;
      setTotalPages(nextTotal);
      setCurrentPage(nextPage);

      if (restoredFromLast) {
        const pct = nextTotal <= 1 ? 0 : 100;
        scrollPercentRef.current = pct;
        setScrollPercent(pct);
      }
    };

    rafId = requestAnimationFrame(recalculatePages);

    // Re-measure when web fonts finish loading
    let fontDone = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled && !fontDone) {
          fontDone = true;
          requestAnimationFrame(recalculatePages);
        }
      });
    }

    // Re-measure when any embedded chapter image finishes loading
    const colsEl = pageColumnsRef.current;
    const imgs = colsEl ? Array.from(colsEl.querySelectorAll("img")) : [];
    const onImgLoad = () => {
      if (!cancelled) requestAnimationFrame(recalculatePages);
    };
    imgs.forEach((img) => {
      if (!img.complete) {
        img.addEventListener("load", onImgLoad, { once: true });
        img.addEventListener("error", onImgLoad, { once: true });
      }
    });

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      imgs.forEach((img) => {
        img.removeEventListener("load", onImgLoad);
        img.removeEventListener("error", onImgLoad);
      });
    };
  }, [
    isPaged,
    loading,
    record,
    currentChapter,
    sanitizedHtml,
    stageSize.width,
    stageSize.height,
    pageMetrics.pageStride,
    pageMetrics.pageWidth,
    pageMetrics.pageHeight,
    readerSettings.fontFamily,
    readerSettings.fontSize,
    readerSettings.lineHeight,
    readerSettings.paragraphSpacing,
    readerSettings.textAlign,
  ]);

  // Snap viewport scrollLeft synchronously before paint (zero animation, zero flicker)
  useLayoutEffect(() => {
    if (!isPaged || !pageViewportRef.current) return;
    const stride = pageMetrics.pageStride;
    let targetPage = currentPage;

    if (
      pageColumnsRef.current &&
      pageTrackRef.current &&
      stageSize.width > 0 &&
      pendingRestoreTargetRef.current !== null
    ) {
      const measuredTotal = Math.max(
        1,
        Math.ceil((pageColumnsRef.current.scrollWidth - 2) / stride)
      );
      const pending = pendingRestoreTargetRef.current;
      targetPage =
        pending === "last"
          ? measuredTotal - 1
          : measuredTotal <= 1
          ? 0
          : Math.max(
              0,
              Math.min(
                measuredTotal - 1,
                Math.round((pending / 100) * (measuredTotal - 1))
              )
            );
      pageTrackRef.current.style.width = `${Math.max(
        pageMetrics.pageWidth,
        measuredTotal * stride - PAGE_COLUMN_GAP
      )}px`;
    }

    pageViewportRef.current.scrollLeft = targetPage * stride;
  }, [
    isPaged,
    currentPage,
    totalPages,
    sanitizedHtml,
    stageSize.width,
    pageMetrics.pageWidth,
    pageMetrics.pageStride,
  ]);

  // Restore scroll position after chapter renders (Vertical Scroll mode)
  useEffect(() => {
    if (isPaged || loading || !currentChapter) return;
    const target = pendingRestoreTargetRef.current;
    if (target === null) return;
    pendingRestoreTargetRef.current = null;
    const targetPct = target === "last" ? 100 : target;

    requestAnimationFrame(() => {
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const targetY =
        targetPct > 0 ? Math.round((targetPct / 100) * maxScroll) : 0;
      window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
    });
  }, [isPaged, loading, chapterIndex, currentChapter]);

  // Track vertical scroll progress (Vertical Scroll mode only)
  useEffect(() => {
    if (isPaged || loading || !record || !currentChapter) return;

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
        scrollPercentRef.current = pct;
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
  }, [isPaged, loading, record, currentChapter, chapterIndex, updateBookProgress]);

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
    (nextIndex: number, target: number | "last" = 0) => {
      if (!record) return;
      const clamped = Math.max(
        0,
        Math.min(nextIndex, record.chapters.length - 1)
      );
      const nextChapter = record.chapters[clamped];
      if (!nextChapter) return;

      const initialPct = target === "last" ? 100 : target;
      pendingRestoreTargetRef.current = target;
      if (target === 0) {
        currentPageRef.current = 0;
        setCurrentPage(0);
      }
      setChapterIndex(clamped);
      scrollPercentRef.current = initialPct;
      setScrollPercent(initialPct);
      setTocOpen(false);
      setLocalProgressAt(Date.now());

      void updateBookProgress(
        record.meta.id,
        {
          currentChapterIndex: clamped,
          currentChapterTitle: nextChapter.title,
          scrollPercent: initialPct,
          totalChapters: record.chapters.length,
        },
        { immediateCloud: true }
      );
    },
    [record, updateBookProgress]
  );

  // Instant page turn (no animation) — works for tap zones, side swipe, volume buttons, wheel & keys
  const turnPage = useCallback(
    (delta: 1 | -1) => {
      if (!record || !currentChapter) return;

      if (isPaged) {
        const nextPage = currentPageRef.current + delta;
        if (nextPage >= 0 && nextPage < totalPagesRef.current) {
          currentPageRef.current = nextPage;
          setCurrentPage(nextPage);
          if (pageViewportRef.current) {
            pageViewportRef.current.scrollLeft =
              nextPage * pageMetrics.pageStride;
          }
          const pct =
            totalPagesRef.current <= 1
              ? 0
              : Math.round((nextPage / (totalPagesRef.current - 1)) * 100);
          scrollPercentRef.current = pct;
          setScrollPercent(pct);
          setLocalProgressAt(Date.now());
          setHudVisible(false);
          void updateBookProgress(record.meta.id, {
            currentChapterIndex: chapterIndex,
            currentChapterTitle: currentChapter.title,
            scrollPercent: pct,
            totalChapters: record.chapters.length,
          });
        } else if (delta > 0 && chapterIndex < record.chapters.length - 1) {
          setHudVisible(false);
          goToChapter(chapterIndex + 1, 0);
        } else if (delta < 0 && chapterIndex > 0) {
          setHudVisible(false);
          goToChapter(chapterIndex - 1, "last");
        }
        return;
      }

      // Vertical scroll mode: instant screen-by-screen jump
      const step = Math.max(120, Math.round(window.innerHeight * 0.85));
      if (delta > 0) {
        const atBottom =
          window.scrollY + window.innerHeight >=
          document.documentElement.scrollHeight - 8;
        if (atBottom && chapterIndex < record.chapters.length - 1) {
          setHudVisible(false);
          goToChapter(chapterIndex + 1, 0);
        } else {
          setHudVisible(false);
          window.scrollBy({ top: step, behavior: "instant" as ScrollBehavior });
        }
      } else {
        const atTop = window.scrollY <= 8;
        if (atTop && chapterIndex > 0) {
          setHudVisible(false);
          goToChapter(chapterIndex - 1, 100);
        } else {
          setHudVisible(false);
          window.scrollBy({ top: -step, behavior: "instant" as ScrollBehavior });
        }
      }
    },
    [
      record,
      currentChapter,
      isPaged,
      pageMetrics.pageStride,
      chapterIndex,
      updateBookProgress,
      goToChapter,
    ]
  );

  // Switch between Book Pages (side) and Vertical Scroll while preserving reading position
  const switchReadingMode = useCallback(
    (mode: ReaderMode) => {
      if (mode === readerSettings.readingMode) return;
      pendingRestoreTargetRef.current = scrollPercentRef.current;
      updateReaderSettings({ readingMode: mode });
    },
    [readerSettings.readingMode, updateReaderSettings]
  );

  // Show Android top & bottom system bars whenever HUD/settings/TOC/loading is shown;
  // hide them ONLY while actively reading so the reading canvas stays distraction-free.
  const showAndroidSystemBars =
    loading ||
    !record ||
    !currentChapter ||
    hudVisible ||
    tocOpen ||
    settingsOpen ||
    authModalOpen;

  useEffect(() => {
    void setNativeSystemBarsMode({
      visible: showAndroidSystemBars,
      overlay: true,
    });
  }, [showAndroidSystemBars]);

  // Always restore visible, natively inset system bars when leaving the Reader
  useEffect(() => {
    return () => {
      void setNativeSystemBarsMode({ visible: true, overlay: false });
    };
  }, []);

  // Close open TOC / Settings drawer on Android Back button before navigating away
  useEffect(() => {
    if (!tocOpen && !settingsOpen) return;
    return registerBackButtonHandler(() => {
      setTocOpen(false);
      setSettingsOpen(false);
      return true;
    });
  }, [tocOpen, settingsOpen]);

  // Enable native Android hardware volume key capture while in Reader
  useEffect(() => {
    const shouldCapture =
      !loading && Boolean(record) && readerSettings.volumeKeyNavigation;
    void setNativeVolumeKeysEnabled(shouldCapture);
    return () => {
      void setNativeVolumeKeysEnabled(false);
    };
  }, [loading, record, readerSettings.volumeKeyNavigation]);

  // Listen for hardware volume buttons (Android native + Web/Bluetooth media keys)
  useEffect(() => {
    if (loading || !record || !readerSettings.volumeKeyNavigation) return;

    return subscribeVolumeKeys((direction) => {
      if (tocOpen || settingsOpen) return;
      const goNext = readerSettings.invertVolumeKeys
        ? direction === "up"
        : direction === "down";
      turnPage(goNext ? 1 : -1);
    });
  }, [
    loading,
    record,
    readerSettings.volumeKeyNavigation,
    readerSettings.invertVolumeKeys,
    tocOpen,
    settingsOpen,
    turnPage,
  ]);

  // Non-passive horizontal/vertical wheel listener for instant side page turns in paged mode
  useEffect(() => {
    if (!isPaged || loading || !record || !currentChapter) return;
    const stageEl = pagedStageRef.current;
    if (!stageEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (tocOpen || settingsOpen) return;
      const primary =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(primary) < 8) return;
      e.preventDefault();

      const now = Date.now();
      if (now - lastWheelTurnAtRef.current < 180) return;
      lastWheelTurnAtRef.current = now;
      turnPage(primary > 0 ? 1 : -1);
    };

    stageEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      stageEl.removeEventListener("wheel", handleWheel);
    };
  }, [isPaged, loading, record, currentChapter, tocOpen, settingsOpen, turnPage]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Escape") {
        setTocOpen(false);
        setSettingsOpen(false);
        return;
      }
      if (tocOpen || settingsOpen) return;

      if (isPaged) {
        if (e.shiftKey && e.key === "ArrowLeft") {
          e.preventDefault();
          if (chapterIndex > 0) goToChapter(chapterIndex - 1, 0);
        } else if (e.shiftKey && e.key === "ArrowRight") {
          e.preventDefault();
          if (record && chapterIndex < record.chapters.length - 1) {
            goToChapter(chapterIndex + 1, 0);
          }
        } else if (
          e.key === "ArrowRight" ||
          e.key === "PageDown" ||
          e.key === " "
        ) {
          e.preventDefault();
          turnPage(1);
        } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
          e.preventDefault();
          turnPage(-1);
        }
      } else {
        if (e.key === "ArrowLeft") {
          if (chapterIndex > 0) goToChapter(chapterIndex - 1, 0);
        } else if (e.key === "ArrowRight") {
          if (record && chapterIndex < record.chapters.length - 1) {
            goToChapter(chapterIndex + 1, 0);
          }
        } else if (e.key === "PageDown") {
          e.preventDefault();
          turnPage(1);
        } else if (e.key === "PageUp") {
          e.preventDefault();
          turnPage(-1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPaged, chapterIndex, record, tocOpen, settingsOpen, goToChapter, turnPage]);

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

  // Horizontal swipe gesture for instant side page turns
  const handleTouchStart = (e: React.TouchEvent) => {
    if (tocOpen || settingsOpen) return;
    if (e.touches.length !== 1) {
      touchStartRef.current = {
        x: 0,
        y: 0,
        time: Date.now(),
        multiTouch: true,
      };
      return;
    }
    const t = e.touches[0];
    touchStartRef.current = {
      x: t.clientX,
      y: t.clientY,
      time: Date.now(),
      multiTouch: false,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || start.multiTouch || tocOpen || settingsOpen) return;
    if (!isPaged) return;

    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) return;

    const changed = e.changedTouches[0];
    if (!changed) return;

    const dx = changed.clientX - start.x;
    const dy = changed.clientY - start.y;

    // Deliberate horizontal swipe -> instant page turn (no animation)
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      lastSwipeAtRef.current = Date.now();
      turnPage(dx < 0 ? 1 : -1);
    }
  };

  const handleCanvasClick = (e: React.MouseEvent) => {
    // Ignore synthetic click fired immediately after a horizontal swipe
    if (Date.now() - lastSwipeAtRef.current < 350) return;
    // Don't turn page or toggle HUD if user is selecting text or clicking interactive elements
    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) return;
    if ((e.target as HTMLElement).closest("button, a, input, select")) return;
    if (tocOpen || settingsOpen) {
      setTocOpen(false);
      setSettingsOpen(false);
      return;
    }

    if (readerSettings.tapToTurn) {
      const ratio = e.clientX / Math.max(1, window.innerWidth);
      if (ratio < 0.3) {
        turnPage(-1);
        return;
      }
      if (ratio > 0.7) {
        turnPage(1);
        return;
      }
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
          <h1 className="text-lg font-bold">
            {mergedBook
              ? `"${mergedBook.title}" is not on this device yet`
              : "Book not found on this device"}
          </h1>
          <p className="text-xs leading-relaxed" style={{ color: themeStyle.mutedText }}>
            {mergedBook
              ? `Synced at Chapter ${mergedBook.currentChapterIndex + 1} of ${mergedBook.totalChapters} (${mergedBook.overallPercent}%). Download directly from the website to build the EPUB on this device and continue reading.`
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
            {mergedBook && (
              <button
                type="button"
                onClick={() => setDownloadModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
              >
                {mergedBook.sourceUrl
                  ? "Download & Continue"
                  : "Download from Website"}
              </button>
            )}
          </div>
        </div>

        {mergedBook && downloadModalOpen && (
          <CloudBookDownloadModal
            book={mergedBook}
            autoStart={Boolean(mergedBook.sourceUrl)}
            onClose={() => setDownloadModalOpen(false)}
            onReadyToRead={() => {
              setDownloadModalOpen(false);
              setReloadNonce((n) => n + 1);
            }}
          />
        )}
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
          paddingTop: "var(--android-safe-top, env(safe-area-inset-top, 0px))",
          paddingLeft: "var(--android-safe-left, env(safe-area-inset-left, 0px))",
          paddingRight: "var(--android-safe-right, env(safe-area-inset-right, 0px))",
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

            {/* Quick Reading Mode toggle (Book Pages / Vertical Scroll) */}
            <button
              type="button"
              onClick={() => switchReadingMode(isPaged ? "scroll" : "paged")}
              title={
                isPaged
                  ? "Book Pages (side-by-side) — click to switch to Vertical Scroll"
                  : "Vertical Scroll — click to switch to Book Pages"
              }
              aria-label={
                isPaged ? "Switch to vertical scroll mode" : "Switch to book page mode"
              }
              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 hover:bg-current/10 transition-colors"
            >
              {isPaged ? (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                  />
                </svg>
              ) : (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4"
                  />
                </svg>
              )}
              <span className="hidden sm:inline">{isPaged ? "Pages" : "Scroll"}</span>
            </button>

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
        <div
          className="fixed left-1/2 -translate-x-1/2 z-30 px-4 w-full max-w-md"
          style={{
            top: "calc(4rem + var(--android-safe-top, env(safe-area-inset-top, 0px)))",
          }}
        >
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
      {isPaged ? (
        <main
          ref={pagedStageRef}
          onClick={handleCanvasClick}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="reader-paged-stage fixed inset-0 flex flex-col justify-between overflow-hidden select-text cursor-pointer"
          style={{
            backgroundColor: themeStyle.bg,
            color: themeStyle.text,
            paddingTop: `${pageMetrics.padTop}px`,
            paddingLeft: `${pageMetrics.padX}px`,
            paddingRight: `${pageMetrics.padX}px`,
          }}
        >
          {/* Single-Page Clipping Viewport (instant side page turns, zero animation) */}
          <div className="flex-1 flex items-start justify-center min-h-0 overflow-hidden">
            <div
              ref={pageViewportRef}
              onScroll={() => {
                // Keep exact page alignment if browser focus nudges scrollLeft
                const el = pageViewportRef.current;
                if (!el) return;
                const expected = currentPageRef.current * pageMetrics.pageStride;
                if (Math.abs(el.scrollLeft - expected) > 1) {
                  el.scrollLeft = expected;
                }
              }}
              className="overflow-hidden relative"
              style={{
                width: `${pageMetrics.pageWidth}px`,
                height: `${pageMetrics.pageHeight}px`,
                opacity: readerSettings.brightness / 100,
              }}
            >
              <div
                ref={pageTrackRef}
                style={{
                  width: `${Math.max(
                    pageMetrics.pageWidth,
                    totalPages * pageMetrics.pageStride - PAGE_COLUMN_GAP
                  )}px`,
                  height: `${pageMetrics.pageHeight}px`,
                }}
              >
                <div
                  ref={pageColumnsRef}
                  className="reader-paged-columns"
                  style={
                    {
                      width: `${pageMetrics.pageWidth}px`,
                      height: `${pageMetrics.pageHeight}px`,
                      columnWidth: `${pageMetrics.pageWidth}px`,
                      columnGap: `${PAGE_COLUMN_GAP}px`,
                      columnFill: "auto",
                      "--reader-page-height": `${pageMetrics.pageHeight}px`,
                    } as React.CSSProperties
                  }
                >
                  {/* Chapter Heading */}
                  <div
                    className="mb-6 pb-4 border-b"
                    style={{
                      borderColor: themeStyle.border,
                      breakInside: "avoid",
                    }}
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

                  {!hasNext && (
                    <div
                      className="mt-8 pt-4 border-t text-center text-xs"
                      style={{
                        borderColor: themeStyle.border,
                        color: themeStyle.mutedText,
                        breakInside: "avoid",
                      }}
                    >
                      — End of Book —
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Subtle Book-Style Page Footer */}
          <div
            className="mx-auto w-full flex items-center justify-between gap-3 text-[11px] select-none shrink-0"
            style={{
              maxWidth: `${pageMetrics.pageWidth}px`,
              height: `${PAGED_FOOTER_HEIGHT}px`,
              marginBottom: `${pageMetrics.padBottom}px`,
              color: themeStyle.mutedText,
            }}
          >
            <span className="truncate opacity-80">{currentChapter.title}</span>
            <span className="tabular-nums shrink-0 opacity-85">
              Page {currentPage + 1} / {totalPages} • {overallPercent}%
            </span>
          </div>

          {/* Subtle Left/Right One-Touch Hints (visible only while HUD is open) */}
          {hudVisible && readerSettings.tapToTurn && (
            <>
              <button
                type="button"
                aria-label="Previous page"
                disabled={!hasPrev && currentPage <= 0}
                onClick={(e) => {
                  e.stopPropagation();
                  turnPage(-1);
                }}
                className="fixed top-1/2 -translate-y-1/2 z-20 w-9 h-14 rounded-2xl border flex items-center justify-center backdrop-blur-sm disabled:opacity-20 hover:bg-current/10"
                style={{
                  left: "calc(0.5rem + var(--android-safe-left, env(safe-area-inset-left, 0px)))",
                  backgroundColor: themeStyle.hudBg,
                  borderColor: themeStyle.border,
                  color: themeStyle.mutedText,
                }}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Next page"
                disabled={!hasNext && currentPage >= totalPages - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  turnPage(1);
                }}
                className="fixed top-1/2 -translate-y-1/2 z-20 w-9 h-14 rounded-2xl border flex items-center justify-center backdrop-blur-sm disabled:opacity-20 hover:bg-current/10"
                style={{
                  right: "calc(0.5rem + var(--android-safe-right, env(safe-area-inset-right, 0px)))",
                  backgroundColor: themeStyle.hudBg,
                  borderColor: themeStyle.border,
                  color: themeStyle.mutedText,
                }}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </>
          )}
        </main>
      ) : (
        <article
          onClick={handleCanvasClick}
          className="min-h-screen cursor-pointer"
          style={{
            paddingTop: `calc(${Math.max(72, readerSettings.marginY + 48)}px + var(--android-safe-top, env(safe-area-inset-top, 0px)))`,
            paddingBottom: `calc(${Math.max(100, readerSettings.marginY + 72)}px + var(--android-safe-bottom, env(safe-area-inset-bottom, 0px)))`,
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
      )}

      {/* Bottom Floating HUD */}
      <footer
        className={`fixed bottom-0 left-0 right-0 z-30 border-t backdrop-blur-md transition-transform duration-200 ${
          hudVisible ? "translate-y-0" : "translate-y-full"
        }`}
        style={{
          backgroundColor: themeStyle.hudBg,
          borderColor: themeStyle.border,
          paddingBottom: "var(--android-safe-bottom, env(safe-area-inset-bottom, 0px))",
          paddingLeft: "var(--android-safe-left, env(safe-area-inset-left, 0px))",
          paddingRight: "var(--android-safe-right, env(safe-area-inset-right, 0px))",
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
                {isPaged
                  ? `Page ${currentPage + 1}/${totalPages} • Ch. ${chapterIndex + 1}/${record.chapters.length}`
                  : `Ch. ${chapterIndex + 1}/${record.chapters.length} (${scrollPercent}%)`}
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
              paddingTop: "var(--android-safe-top, env(safe-area-inset-top, 0px))",
              paddingBottom: "var(--android-safe-bottom, env(safe-area-inset-bottom, 0px))",
              paddingLeft: "var(--android-safe-left, env(safe-area-inset-left, 0px))",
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
            className="reader-settings-drawer w-full sm:max-w-sm sm:h-full rounded-t-3xl sm:rounded-none border-t sm:border-t-0 sm:border-l flex flex-col shadow-2xl overflow-hidden"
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
              {/* Reading Mode: Book Pages (Side) vs Vertical Scroll */}
              <div>
                <label className="block font-semibold uppercase tracking-wider text-[11px] opacity-70 mb-2.5">
                  Reading Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["paged", "Book Pages", "Side-by-side · Instant turn"],
                      ["scroll", "Vertical Scroll", "Continuous scrolling"],
                    ] as const
                  ).map(([mode, title, subtitle]) => {
                    const active = readerSettings.readingMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => switchReadingMode(mode)}
                        className={`rounded-xl p-2.5 border text-left transition-all ${
                          active
                            ? "border-indigo-500 bg-indigo-500/15"
                            : "hover:bg-current/5"
                        }`}
                        style={{
                          borderColor: active ? undefined : themeStyle.border,
                        }}
                      >
                        <div className="font-bold text-xs">{title}</div>
                        <div className="text-[10px] opacity-70 mt-0.5">
                          {subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Page Turn Controls: One-Touch Side Tap & Volume Buttons */}
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ borderColor: themeStyle.border }}
              >
                <div className="font-semibold uppercase tracking-wider text-[11px] opacity-70">
                  Page Turn Controls
                </div>

                {/* One-Touch Side Tap */}
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="font-semibold text-xs">
                      One-Touch Side Tap
                    </div>
                    <div
                      className="text-[11px]"
                      style={{ color: themeStyle.mutedText }}
                    >
                      Tap left = Prev · Center = Menu · Right = Next
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={readerSettings.tapToTurn}
                    onChange={(e) =>
                      updateReaderSettings({ tapToTurn: e.target.checked })
                    }
                    className="w-4 h-4 accent-indigo-500 shrink-0 cursor-pointer"
                  />
                </label>

                {/* Hardware Volume Buttons */}
                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2 border-t" style={{ borderColor: themeStyle.border }}>
                  <div>
                    <div className="font-semibold text-xs">
                      Volume Button Controls
                    </div>
                    <div
                      className="text-[11px]"
                      style={{ color: themeStyle.mutedText }}
                    >
                      {readerSettings.invertVolumeKeys
                        ? "Volume Up = Next · Volume Down = Prev"
                        : "Volume Down = Next · Volume Up = Prev"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={readerSettings.volumeKeyNavigation}
                    onChange={(e) =>
                      updateReaderSettings({
                        volumeKeyNavigation: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-indigo-500 shrink-0 cursor-pointer"
                  />
                </label>

                {readerSettings.volumeKeyNavigation && (
                  <label className="flex items-center justify-between gap-3 cursor-pointer pl-2">
                    <span
                      className="text-[11px]"
                      style={{ color: themeStyle.mutedText }}
                    >
                      Swap Volume Up / Down direction
                    </span>
                    <input
                      type="checkbox"
                      checked={readerSettings.invertVolumeKeys}
                      onChange={(e) =>
                        updateReaderSettings({
                          invertVolumeKeys: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-indigo-500 shrink-0 cursor-pointer"
                    />
                  </label>
                )}
              </div>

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
