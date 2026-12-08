"use client";

import { saveAs } from "file-saver";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { registerBackButtonHandler } from "../lib/back-button";
import {
  isNativeApp,
  nativeBrowseCatalog,
  nativeSaveEpub,
  nativeShareEpub,
  type NativeSavedFile,
} from "../lib/capacitor-native";
import type { GeneratedEpub } from "../lib/epub";
import { AgeAuthError, CloudBlockError } from "../lib/narou-client";
import {
  downloadNovelFromWebsite,
  type NovelDownloadProgress,
} from "../lib/novel-downloader";
import { SUPPORTED_SITES } from "../lib/sites";
import type { BrowseNovelItem, BrowseSiteId } from "../types";
import type { MergedLibraryBook } from "../types/library";

interface CloudBookDownloadModalProps {
  book: MergedLibraryBook;
  autoStart?: boolean;
  onClose: () => void;
  onReadyToRead: (bookId: string, autoOpen: boolean) => void;
}

function defaultSearchSiteForBook(book: MergedLibraryBook): BrowseSiteId {
  if (book.platform === "kakuyomu") return "kakuyomu";
  if (book.domain.includes("novel18")) return "nocturne";
  return "narou";
}

export function CloudBookDownloadModal({
  book,
  autoStart = false,
  onClose,
  onReadyToRead,
}: CloudBookDownloadModalProps) {
  const { saveBookToLibrary, importEpubFile, readerSettings } = useApp();

  const nativeMode = isNativeApp();
  const theme = readerSettings.theme;
  const isSuperDark = theme === "super-dark";
  const isDark = theme === "dark" || isSuperDark;

  const [urlInput, setUrlInput] = useState(book.sourceUrl || "");
  const [concurrency, setConcurrency] = useState(5);
  const [autoExportEpub, setAutoExportEpub] = useState(false);
  const [autoOpenReader, setAutoOpenReader] = useState(true);

  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<NovelDownloadProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cloudBlocked, setCloudBlocked] = useState(false);
  const [ageAuthUrl, setAgeAuthUrl] = useState<string | null>(null);

  const [completedInfo, setCompletedInfo] = useState<{
    chaptersCount: number;
    chapterToResume: number;
    epub: GeneratedEpub;
    nativeSaved?: NativeSavedFile;
  } | null>(null);

  // Built-in website search state (helps find URL when book was imported from EPUB)
  const [showSearch, setShowSearch] = useState(!book.sourceUrl);
  const [searchSite, setSearchSite] = useState<BrowseSiteId>(() =>
    defaultSearchSiteForBook(book)
  );
  const [searchQuery, setSearchQuery] = useState(book.title || "");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<BrowseNovelItem[] | null>(
    null
  );

  // Local EPUB import fallback state
  const [importingLocal, setImportingLocal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const downloadAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const autoStartTriggeredRef = useRef(false);
  const autoSearchTriggeredRef = useRef(false);
  const autoOpenReaderRef = useRef(autoOpenReader);

  useEffect(() => {
    autoOpenReaderRef.current = autoOpenReader;
  }, [autoOpenReader]);

  const handleClose = useCallback(() => {
    downloadAbortRef.current?.abort();
    searchAbortRef.current?.abort();
    onClose();
  }, [onClose]);

  useEffect(() => {
    return registerBackButtonHandler(() => {
      handleClose();
      return true;
    });
  }, [handleClose]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
  }, []);

  const runSearch = useCallback(
    async (site: BrowseSiteId, query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setSearching(true);
      setSearchError(null);

      try {
        let items: BrowseNovelItem[] = [];
        if (nativeMode) {
          const res = await nativeBrowseCatalog(
            {
              site,
              query: trimmed,
              sort: "popular",
              status: "all",
              page: 1,
            },
            controller.signal
          );
          items = res.items || [];
        } else {
          const qs = new URLSearchParams({
            site,
            query: trimmed,
            sort: "popular",
            status: "all",
            page: "1",
          });
          const res = await fetch(`/api/browse?${qs.toString()}`, {
            signal: controller.signal,
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            throw new Error(
              errJson?.error || `Search failed (HTTP ${res.status})`
            );
          }
          const data = (await res.json()) as { items?: BrowseNovelItem[] };
          items = data.items || [];
        }

        if (!controller.signal.aborted) {
          setSearchResults(items.slice(0, 8));
        }
      } catch (err) {
        if (
          (err instanceof DOMException || err instanceof Error) &&
          err.name === "AbortError"
        ) {
          return;
        }
        if (!controller.signal.aborted) {
          setSearchError(
            err instanceof Error
              ? err.message
              : "Could not search websites right now."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    },
    [nativeMode]
  );

  const startDownload = useCallback(
    async (rawTargetUrl: string) => {
      const trimmed = rawTargetUrl.trim();
      if (!trimmed) {
        setErrorMsg("Please enter a novel URL or ID from Narou or Kakuyomu.");
        return;
      }

      downloadAbortRef.current?.abort();
      const controller = new AbortController();
      downloadAbortRef.current = controller;

      setUrlInput(trimmed);
      setDownloading(true);
      setErrorMsg(null);
      setCloudBlocked(false);
      setAgeAuthUrl(null);
      setCompletedInfo(null);
      setProgress({
        status: "Starting download...",
        downloadedCount: 0,
        totalEpisodes: null,
      });

      try {
        const result = await downloadNovelFromWebsite({
          rawUrl: trimmed,
          signal: controller.signal,
          concurrency,
          autoExportEpub,
          onProgress: (p) => {
            if (!controller.signal.aborted) {
              setProgress(p);
            }
          },
        });

        if (controller.signal.aborted) return;

        setProgress({
          status: "Saving chapters & syncing source link...",
          title: result.title,
          author: result.author,
          downloadedCount: result.chapters.length,
          totalEpisodes: result.chapters.length,
        });

        const now = Date.now();
        // Keep the existing cloud book ID, addedAt, coverHue, and reading progress
        // while linking platform / sourceBookId / domain / sourceUrl so other devices
        // can download directly in 1 click next time.
        const savedMeta = await saveBookToLibrary({
          meta: {
            id: book.id,
            title: result.title || book.title,
            author: result.author || book.author,
            platform: result.platform,
            sourceBookId: result.bookId,
            domain: result.domain,
            sourceUrl: result.canonicalUrl,
            totalChapters: result.chapters.length,
            currentChapterIndex: book.currentChapterIndex,
            currentChapterTitle:
              result.chapters[
                Math.min(book.currentChapterIndex, result.chapters.length - 1)
              ]?.title || book.currentChapterTitle,
            scrollPercent: book.scrollPercent,
            overallPercent: book.overallPercent,
            coverHue: book.coverHue,
            addedAt: book.addedAt,
            lastReadAt: Math.max(book.lastReadAt, now),
          },
          chapters: result.chapters,
          coverDataUrl: book.coverDataUrl,
        });

        setCompletedInfo({
          chaptersCount: result.chapters.length,
          chapterToResume: savedMeta.currentChapterIndex + 1,
          epub: result.epub,
          nativeSaved: result.nativeSaved,
        });
        setProgress({
          status: `EPUB ready (${result.chapters.length} chapters)`,
          title: result.title,
          author: result.author,
          downloadedCount: result.chapters.length,
          totalEpisodes: result.chapters.length,
        });

        if (autoOpenReaderRef.current) {
          onReadyToRead(savedMeta.id, true);
        }
      } catch (err) {
        if (
          (err instanceof DOMException || err instanceof Error) &&
          err.name === "AbortError"
        ) {
          setProgress(null);
          return;
        }
        const message =
          err instanceof Error ? err.message : "Failed to download novel.";
        if (err instanceof CloudBlockError) {
          setCloudBlocked(true);
        } else if (
          err instanceof AgeAuthError ||
          /age verification/i.test(message)
        ) {
          const fallbackTarget =
            err instanceof AgeAuthError && err.targetUrl
              ? err.targetUrl
              : /^https?:\/\//i.test(trimmed)
              ? trimmed
              : "https://novel18.syosetu.com/";
          setAgeAuthUrl(fallbackTarget);
        }
        setErrorMsg(message);
      } finally {
        if (downloadAbortRef.current === controller) {
          downloadAbortRef.current = null;
        }
        setDownloading(false);
      }
    },
    [
      autoExportEpub,
      book,
      concurrency,
      onReadyToRead,
      saveBookToLibrary,
    ]
  );

  // Auto-start download if sourceUrl is already known and autoStart was requested
  useEffect(() => {
    if (autoStart && book.sourceUrl && !autoStartTriggeredRef.current) {
      autoStartTriggeredRef.current = true;
      void startDownload(book.sourceUrl);
    }
  }, [autoStart, book.sourceUrl, startDownload]);

  // Auto-search websites by title when sourceUrl is missing so user can pick in 1 tap
  useEffect(() => {
    if (!book.sourceUrl && book.title && !autoSearchTriggeredRef.current) {
      autoSearchTriggeredRef.current = true;
      void runSearch(searchSite, book.title);
    }
  }, [book.sourceUrl, book.title, runSearch, searchSite]);

  const handleSaveGeneratedEpub = async () => {
    if (!completedInfo) return;
    try {
      if (nativeMode) {
        const saved =
          completedInfo.nativeSaved ||
          (await nativeSaveEpub(
            completedInfo.epub.blob,
            completedInfo.epub.fileName
          ));
        await nativeShareEpub(saved);
      } else {
        saveAs(completedInfo.epub.blob, completedInfo.epub.fileName);
      }
    } catch {
      // User cancelled share sheet
    }
  };

  const handleLocalImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setImportingLocal(true);
    setErrorMsg(null);
    try {
      const meta = await importEpubFile(file, { targetBookId: book.id });
      onReadyToRead(meta.id, true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to import EPUB file."
      );
    } finally {
      setImportingLocal(false);
    }
  };

  const progressPercent =
    progress && progress.totalEpisodes && progress.totalEpisodes > 0
      ? Math.min(
          100,
          Math.round((progress.downloadedCount / progress.totalEpisodes) * 100)
        )
      : null;

  const panelClass = isSuperDark
    ? "bg-[#0a0a0c] border-zinc-800 text-zinc-100"
    : isDark
    ? "bg-[#181b22] border-zinc-700 text-zinc-100"
    : "bg-white border-stone-200 text-stone-900";

  const surfaceSub = isSuperDark
    ? "bg-[#050507] border-zinc-900"
    : isDark
    ? "bg-[#12151c] border-zinc-800"
    : "bg-stone-50 border-stone-200";

  const inputClass = isSuperDark
    ? "bg-black border-zinc-800 text-zinc-100 placeholder-zinc-600 focus:border-indigo-500"
    : isDark
    ? "bg-[#111318] border-zinc-700 text-zinc-100 placeholder-zinc-500 focus:border-indigo-400"
    : "bg-white border-stone-300 text-stone-900 placeholder-stone-400 focus:border-indigo-500";

  const subtleText = isDark ? "text-zinc-400" : "text-stone-500";

  const fullDownloaderHref = `/downloader?url=${encodeURIComponent(
    urlInput.trim() || book.sourceUrl || ""
  )}&targetBookId=${encodeURIComponent(book.id)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!downloading) handleClose();
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,application/epub+zip"
        onChange={handleLocalImport}
        className="hidden"
      />

      <div
        className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-current/10 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-400">
                Download from Website
              </span>
              <span className={`text-[11px] font-medium ${subtleText}`}>
                Synced at Ch. {book.currentChapterIndex + 1} /{" "}
                {book.totalChapters} ({book.overallPercent}%)
              </span>
            </div>
            <h2 className="text-base font-bold mt-1.5 leading-snug line-clamp-2">
              {book.title}
            </h2>
            {book.author && (
              <p className={`text-xs truncate mt-0.5 ${subtleText}`}>
                {book.author}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close download modal"
            className={`p-1.5 rounded-lg transition-colors shrink-0 ${
              isDark
                ? "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                : "text-stone-500 hover:bg-stone-100 hover:text-stone-900"
            }`}
          >
            <svg
              className="w-5 h-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 space-y-4 overflow-y-auto">
          <p className={`text-xs leading-relaxed ${subtleText}`}>
            Download chapters directly from Kakuyomu, Shosetsuka ni Narou, or
            Narou R18 to build the EPUB on this device and continue reading from{" "}
            <strong className={isDark ? "text-zinc-200" : "text-stone-800"}>
              Chapter {book.currentChapterIndex + 1}
            </strong>
            .
          </p>

          {/* Direct Website URL Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void startDownload(urlInput);
            }}
            className="space-y-3"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="cloud-book-source-url"
                className="text-xs font-semibold block"
              >
                Novel Website URL or ID
              </label>
              <div className="flex gap-2">
                <input
                  id="cloud-book-source-url"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  disabled={downloading}
                  placeholder="ncode.syosetu.com/n..., novel18.syosetu.com/n..., kakuyomu.jp/works/..."
                  className={`flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm border rounded-xl outline-none disabled:opacity-50 ${inputClass}`}
                />
                {downloading ? (
                  <button
                    type="button"
                    onClick={() => downloadAbortRef.current?.abort()}
                    className="shrink-0 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!urlInput.trim()}
                    className="shrink-0 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    Download
                  </button>
                )}
              </div>
            </div>

            {/* Compact Options */}
            <div
              className={`rounded-xl border p-3 space-y-2 text-xs ${surfaceSub}`}
            >
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoOpenReader}
                    onChange={(e) => setAutoOpenReader(e.target.checked)}
                    disabled={downloading}
                    className="w-3.5 h-3.5 accent-indigo-600 rounded"
                  />
                  <span>Continue reading automatically when finished</span>
                </label>
                <select
                  aria-label="Download speed"
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  disabled={downloading}
                  className={`px-2 py-1 text-[11px] border rounded-lg outline-none ${inputClass}`}
                >
                  <option value={1}>1x</option>
                  <option value={3}>3x</option>
                  <option value={5}>5x</option>
                  <option value={8}>8x</option>
                </select>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoExportEpub}
                  onChange={(e) => setAutoExportEpub(e.target.checked)}
                  disabled={downloading}
                  className="w-3.5 h-3.5 accent-indigo-600 rounded"
                />
                <span className={subtleText}>
                  Also save generated <code>.epub</code> file to device storage
                </span>
              </label>
            </div>
          </form>

          {/* Download Progress */}
          {progress && (downloading || completedInfo) && (
            <div className={`rounded-xl border p-3.5 space-y-2 ${surfaceSub}`}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-indigo-400 truncate">
                  {progress.status}
                </span>
                {progress.downloadedCount > 0 && (
                  <span className={`shrink-0 tabular-nums ${subtleText}`}>
                    {progress.totalEpisodes
                      ? `${progress.downloadedCount} / ${progress.totalEpisodes}`
                      : `${progress.downloadedCount} eps`}
                    {progressPercent !== null ? ` (${progressPercent}%)` : ""}
                  </span>
                )}
              </div>
              <div
                className={`w-full h-2 rounded-full overflow-hidden ${
                  isDark ? "bg-zinc-800" : "bg-stone-200"
                }`}
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    completedInfo ? "bg-emerald-500" : "bg-indigo-500"
                  }`}
                  style={{
                    width:
                      completedInfo
                        ? "100%"
                        : progressPercent !== null
                        ? `${Math.max(4, progressPercent)}%`
                        : "35%",
                  }}
                />
              </div>
            </div>
          )}

          {/* Error Banner + Actionable Bypass Helpers */}
          {errorMsg && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 space-y-2.5 text-xs">
              <p className="font-semibold text-red-400 leading-relaxed">
                {errorMsg}
              </p>
              {!nativeMode && (cloudBlocked || ageAuthUrl) && (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {cloudBlocked && (
                    <a
                      href="/novel-downloader.user.js"
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-500"
                    >
                      Install Helper Userscript
                    </a>
                  )}
                  {ageAuthUrl && (
                    <a
                      href={ageAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-500"
                    >
                      Open novel18.syosetu.com (18+ Cookie)
                    </a>
                  )}
                  <Link
                    href={fullDownloaderHref}
                    onClick={handleClose}
                    className={`px-3 py-1.5 rounded-lg border font-semibold ${
                      isDark
                        ? "border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                        : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                    }`}
                  >
                    Open Downloader Setup
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Completion Actions */}
          {completedInfo && !downloading && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 space-y-3">
              <p className="text-xs font-semibold text-emerald-400">
                EPUB created ({completedInfo.chaptersCount} chapters). Ready to
                continue from Chapter {completedInfo.chapterToResume}.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onReadyToRead(book.id, true)}
                  className="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  Continue Reading (Ch. {completedInfo.chapterToResume})
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveGeneratedEpub()}
                  className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  {nativeMode ? "Share / Save EPUB" : "Save EPUB File"}
                </button>
              </div>
            </div>
          )}

          {/* Find on Websites Search Section */}
          {!downloading && !completedInfo && (
            <div className={`rounded-xl border p-3.5 space-y-3 ${surfaceSub}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">
                  Find this novel on websites
                </span>
                <button
                  type="button"
                  onClick={() => setShowSearch((v) => !v)}
                  className="text-[11px] font-semibold text-indigo-400 hover:underline cursor-pointer"
                >
                  {showSearch ? "Hide Search" : "Search by Title"}
                </button>
              </div>

              {showSearch && (
                <div className="space-y-2.5">
                  {/* Site Selector Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {SUPPORTED_SITES.map((s) => {
                      const active = searchSite === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSearchSite(s.id);
                            if (searchQuery.trim()) {
                              void runSearch(s.id, searchQuery);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                            active
                              ? "bg-indigo-600 border-indigo-600 text-white"
                              : isDark
                              ? "bg-[#181b22] border-zinc-800 text-zinc-400 hover:text-zinc-200"
                              : "bg-white border-stone-200 text-stone-600 hover:text-stone-900"
                          }`}
                        >
                          {s.shortName}
                          {s.isR18 ? " R18" : ""}
                        </button>
                      );
                    })}
                  </div>

                  {/* Search Input */}
                  <div className="flex gap-2">
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void runSearch(searchSite, searchQuery);
                        }
                      }}
                      placeholder="Search novel title..."
                      className={`flex-1 min-w-0 px-3 py-1.5 text-xs border rounded-lg outline-none ${inputClass}`}
                    />
                    <button
                      type="button"
                      disabled={searching || !searchQuery.trim()}
                      onClick={() => void runSearch(searchSite, searchQuery)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {searching ? "Searching..." : "Search"}
                    </button>
                  </div>

                  {/* Search Error */}
                  {searchError && (
                    <p className="text-[11px] text-red-400">{searchError}</p>
                  )}

                  {/* Search Results */}
                  {searching && (
                    <div className={`text-xs py-3 text-center ${subtleText}`}>
                      Searching{" "}
                      {SUPPORTED_SITES.find((s) => s.id === searchSite)?.name}...
                    </div>
                  )}

                  {!searching && searchResults && searchResults.length === 0 && (
                    <p className={`text-xs py-2 text-center ${subtleText}`}>
                      No matches found on{" "}
                      {SUPPORTED_SITES.find((s) => s.id === searchSite)?.shortName}
                      . Try another site tab above or paste the URL directly.
                    </p>
                  )}

                  {!searching && searchResults && searchResults.length > 0 && (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                      {searchResults.map((item) => (
                        <div
                          key={`${item.site}-${item.id}`}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 ${
                            isSuperDark
                              ? "bg-[#0a0a0c] border-zinc-800"
                              : isDark
                              ? "bg-[#181b22] border-zinc-800"
                              : "bg-white border-stone-200"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold leading-snug line-clamp-2">
                              {item.title}
                            </p>
                            <p className={`text-[11px] truncate mt-0.5 ${subtleText}`}>
                              {item.author ? `${item.author} • ` : ""}
                              {typeof item.episodeCount === "number"
                                ? `${item.episodeCount} eps • `
                                : ""}
                              {item.id}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void startDownload(item.url)}
                            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            Download
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Local EPUB import alternative */}
        <div className="px-5 py-3 border-t border-current/10 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <span className={`text-[11px] ${subtleText}`}>
            Already have the <code>.epub</code> file?
          </span>
          <button
            type="button"
            disabled={downloading || importingLocal}
            onClick={() => fileInputRef.current?.click()}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
              isDark
                ? "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            {importingLocal ? "Importing..." : "Import Local EPUB"}
          </button>
        </div>
      </div>
    </div>
  );
}
