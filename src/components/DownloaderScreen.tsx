"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import {
  isNativeApp,
  nativeFetchKakuyomuEpisode,
  nativeFetchKakuyomuInfo,
  nativeFetchNarouEpisode,
  nativeFetchNarouInfo,
  nativeSaveEpub,
  nativeShareEpub,
  type NativeSavedFile,
} from "../lib/capacitor-native";
import {
  buildChapterXhtml,
  Chapter,
  generateEpub,
  initializeEpub,
} from "../lib/epub";
import {
  CloudBlockError,
  fetchWithFallback,
  probeBrowserBridge,
} from "../lib/narou-client";
import { parseNovelInput } from "../lib/url-parser";
import type { Episode, NovelInfo } from "../types";
import {
  computeBookId,
  computeCoverHue,
  type StoredChapter,
} from "../types/library";
import { AppShell } from "./AppShell";

declare global {
  interface Window {
    __SHARED_NOVEL_URL__?: string;
  }
}

export function DownloaderScreen() {
  const searchParams = useSearchParams();
  const initialUrlParam = searchParams.get("url") || "";

  const { saveBookToLibrary, readerSettings, user } = useApp();

  const [input, setInput] = useState(initialUrlParam);
  const [appliedUrlParam, setAppliedUrlParam] = useState(initialUrlParam);
  if (initialUrlParam !== appliedUrlParam) {
    setAppliedUrlParam(initialUrlParam);
    if (initialUrlParam) {
      setInput(initialUrlParam);
    }
  }
  const [status, setStatus] = useState("");
  const [isError, setIsError] = useState(false);
  const [cloudBlocked, setCloudBlocked] = useState(false);
  const [novelTitle, setNovelTitle] = useState("");
  const [novelAuthor, setNovelAuthor] = useState("");
  const [downloadedCount, setDownloadedCount] = useState(0);
  const [totalEpisodes, setTotalEpisodes] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [concurrency, setConcurrency] = useState(5);
  const [saveToLibrary, setSaveToLibrary] = useState(true);
  const [autoSaveFile, setAutoSaveFile] = useState(false);
  const [nativeMode, setNativeMode] = useState(false);
  const [bridgeVersion, setBridgeVersion] = useState<string | null>(null);
  const [useBridgeForAll, setUseBridgeForAll] = useState(false);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [showBypassHelp, setShowBypassHelp] = useState(false);
  const [savedLibraryBookId, setSavedLibraryBookId] = useState<string | null>(
    null
  );
  const [readyEpub, setReadyEpub] = useState<{
    url: string;
    blob: Blob;
    fileName: string;
  } | null>(null);
  const [nativeSaved, setNativeSaved] = useState<NativeSavedFile | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  const theme = readerSettings.theme;
  const isSuperDark = theme === "super-dark";
  const isDark = theme === "dark" || isSuperDark;

  const cardClass = isSuperDark
    ? "bg-[#0a0a0c] border-zinc-900 text-zinc-100"
    : isDark
    ? "bg-[#181b22] border-zinc-800 text-zinc-100"
    : "bg-white border-stone-200 text-stone-900 shadow-sm";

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

  const attachBookmarkletHref = (el: HTMLAnchorElement | null) => {
    if (!el || typeof window === "undefined") return;
    const code = `javascript:(function(){var s=document.createElement('script');s.src='${window.location.origin}/bookmarklet.js?t='+Date.now();document.head.appendChild(s);})();`;
    el.setAttribute("href", code);
  };

  useEffect(() => {
    let active = true;
    const isNative = isNativeApp();

    if (isNative) {
      queueMicrotask(() => {
        if (!active) return;
        setNativeMode(true);
        if (window.__SHARED_NOVEL_URL__) {
          setInput(window.__SHARED_NOVEL_URL__);
          delete window.__SHARED_NOVEL_URL__;
        }
      });

      const onSharedUrl = (event: Event) => {
        const detail = (event as CustomEvent<string>).detail;
        if (typeof detail === "string" && detail.trim()) {
          setInput(detail.trim());
        }
      };

      window.addEventListener("novel-shared-url", onSharedUrl);
      return () => {
        active = false;
        window.removeEventListener("novel-shared-url", onSharedUrl);
      };
    }

    const onMessage = (event: MessageEvent) => {
      if (
        event.source === window &&
        event.data &&
        event.data.type === "NOVEL_DL_PONG"
      ) {
        setBridgeVersion(String(event.data.version || "2.0.0"));
      }
    };

    window.addEventListener("message", onMessage);
    probeBrowserBridge(600).then((ver) => {
      if (active && ver) setBridgeVersion(ver);
    });

    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (readyEpub) {
        URL.revokeObjectURL(readyEpub.url);
      }
    };
  }, [readyEpub]);

  const handleShareEpub = async () => {
    if (nativeSaved) {
      try {
        await nativeShareEpub(nativeSaved);
      } catch {
        // User cancelled share sheet
      }
      return;
    }

    if (!readyEpub || typeof navigator === "undefined" || !navigator.share) {
      return;
    }
    try {
      const file = new File([readyEpub.blob], readyEpub.fileName, {
        type: "application/epub+zip",
      });
      await navigator.share({ files: [file], title: readyEpub.fileName });
    } catch {
      // User cancelled share sheet
    }
  };

  const handleCopyBookmarklet = async () => {
    const code = `javascript:(function(){var s=document.createElement('script');s.src='${window.location.origin}/bookmarklet.js?t='+Date.now();document.head.appendChild(s);})();`;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedBookmarklet(true);
      setTimeout(() => setCopiedBookmarklet(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
  };

  const handleDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setIsError(false);
    setCloudBlocked(false);
    setStatus("Initializing...");
    setNovelTitle("");
    setNovelAuthor("");
    setDownloadedCount(0);
    setTotalEpisodes(null);
    setNativeSaved(null);
    setSavedLibraryBookId(null);
    setReadyEpub((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const parsed = parseNovelInput(input);
      const { platform, bookId, explicitDomain, siteLabel } = parsed;
      let domain = parsed.domain;

      const apiEndpoint = platform === "narou" ? "/api/narou" : "/api/kakuyomu";
      const bridgeAvailable = Boolean(bridgeVersion);
      const preferBridge =
        bridgeAvailable && (platform === "narou" || useBridgeForAll);

      setStatus(
        nativeMode
          ? `Fetching novel info from ${siteLabel} directly...`
          : preferBridge
          ? `Fetching novel info from ${siteLabel} via Browser Helper...`
          : `Fetching novel info from ${siteLabel}...`
      );

      let info: NovelInfo;
      if (nativeMode) {
        info =
          platform === "narou"
            ? await nativeFetchNarouInfo(bookId, domain, controller.signal)
            : await nativeFetchKakuyomuInfo(bookId, controller.signal);
      } else {
        const targetUrlForInfo =
          platform === "narou"
            ? `https://${domain}/${bookId}/`
            : `https://kakuyomu.jp/works/${bookId}`;

        info = await fetchWithFallback<NovelInfo>(
          apiEndpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              type: "info",
              bookId,
              platform,
              domain,
              explicitDomain,
            }),
          },
          "parse-info",
          targetUrlForInfo,
          setStatus,
          preferBridge,
          bridgeAvailable
        );
      }

      if (info.domain) {
        domain = info.domain;
      }

      const canonicalUrl =
        platform === "narou"
          ? `https://${domain}/${bookId}/`
          : `https://kakuyomu.jp/works/${bookId}`;

      setNovelTitle(info.title);
      if (info.author) setNovelAuthor(info.author);
      if (info.totalEpisodes) setTotalEpisodes(info.totalEpisodes);
      setStatus(`Found novel: ${info.title}`);

      const { zip, oebps } = initializeEpub();
      const chapters: Chapter[] = [];
      const storedChapters: StoredChapter[] = [];

      const fetchSingleEpisode = async (epUrl: string): Promise<Episode> => {
        if (nativeMode) {
          return platform === "narou"
            ? nativeFetchNarouEpisode(epUrl, controller.signal)
            : nativeFetchKakuyomuEpisode(epUrl, controller.signal);
        }
        return fetchWithFallback<Episode>(
          apiEndpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              type: "episode",
              url: epUrl,
              userAgent: info.userAgent,
              platform,
              domain,
            }),
          },
          "parse-episode",
          epUrl,
          setStatus,
          preferBridge,
          bridgeAvailable
        );
      };

      const episodeUrls = info.episodeUrls;
      if (episodeUrls && episodeUrls.length > 0) {
        const total = episodeUrls.length;
        setTotalEpisodes(total);
        const workerCount = Math.max(1, Math.min(concurrency, total));
        const orderedEpisodes: Array<Episode | null> = new Array(total).fill(
          null
        );
        let nextIndex = 0;
        let completed = 0;

        setStatus(
          `Downloading ${total} episodes (${workerCount}x concurrent)...`
        );

        const worker = async (workerId: number) => {
          if (workerId > 0) {
            await new Promise((r) => setTimeout(r, workerId * 60));
          }
          while (true) {
            if (controller.signal.aborted) {
              throw new DOMException("Download cancelled", "AbortError");
            }
            const idx = nextIndex++;
            if (idx >= total) return;

            const ep = await fetchSingleEpisode(episodeUrls[idx]);
            orderedEpisodes[idx] = ep;
            completed++;
            setDownloadedCount(completed);
            setStatus(
              `Downloading ${completed} / ${total} episodes (${workerCount}x)...`
            );
          }
        };

        await Promise.all(
          Array.from({ length: workerCount }, (_, wIdx) => worker(wIdx))
        );

        let chapterNum = 1;
        for (const ep of orderedEpisodes) {
          if (!ep || !ep.content) continue;
          const fileName = `chapter_${chapterNum}.xhtml`;
          const epTitle = ep.title || `Episode ${chapterNum}`;
          oebps.file(fileName, buildChapterXhtml(epTitle, ep.content));
          chapters.push({ title: epTitle, fileName });
          storedChapters.push({
            index: storedChapters.length,
            title: epTitle,
            content: ep.content,
          });
          chapterNum++;
        }
      } else {
        const visitedUrls = new Set<string>();
        let currentUrl: string | null = info.firstUrl;
        let episodeNum = 1;

        while (currentUrl) {
          if (controller.signal.aborted) {
            throw new DOMException("Download cancelled", "AbortError");
          }
          if (visitedUrls.has(currentUrl)) {
            break;
          }
          visitedUrls.add(currentUrl);

          setStatus(
            info.totalEpisodes
              ? `Downloading episode ${episodeNum} of ${info.totalEpisodes}...`
              : `Downloading episode ${episodeNum}...`
          );

          const ep = await fetchSingleEpisode(currentUrl);
          if (!ep.content) {
            break;
          }

          const fileName = `chapter_${episodeNum}.xhtml`;
          const epTitle = ep.title || `Episode ${episodeNum}`;
          oebps.file(fileName, buildChapterXhtml(epTitle, ep.content));
          chapters.push({ title: epTitle, fileName });
          storedChapters.push({
            index: storedChapters.length,
            title: epTitle,
            content: ep.content,
          });

          setDownloadedCount(episodeNum);
          currentUrl = ep.nextUrl;
          episodeNum++;

          if (currentUrl) {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, 150);
              controller.signal.addEventListener(
                "abort",
                () => {
                  clearTimeout(timer);
                  reject(new DOMException("Download cancelled", "AbortError"));
                },
                { once: true }
              );
            });
          }
        }
      }

      if (chapters.length === 0) {
        throw new Error(
          "No readable episode content was found for this novel."
        );
      }

      // Save directly to in-app Library (and sync metadata to user's cloud account)
      let libraryId: string | null = null;
      if (saveToLibrary) {
        setStatus("Saving novel to Library...");
        const now = Date.now();
        libraryId = computeBookId(platform, bookId);
        await saveBookToLibrary({
          meta: {
            id: libraryId,
            title: info.title,
            author: info.author || "",
            platform,
            sourceBookId: bookId,
            domain,
            sourceUrl: canonicalUrl,
            totalChapters: storedChapters.length,
            currentChapterIndex: 0,
            currentChapterTitle: storedChapters[0]?.title || "",
            scrollPercent: 0,
            overallPercent: 0,
            coverHue: computeCoverHue(info.title),
            addedAt: now,
            lastReadAt: now,
          },
          chapters: storedChapters,
        });
        setSavedLibraryBookId(libraryId);
      }

      setStatus("Generating EPUB...");
      const generated = await generateEpub(
        info.title,
        bookId,
        chapters,
        zip,
        info.author,
        !nativeMode && autoSaveFile
      );

      if (nativeMode) {
        if (autoSaveFile || !saveToLibrary) {
          setStatus("Saving EPUB to device...");
          const saved = await nativeSaveEpub(generated.blob, generated.fileName);
          setNativeSaved(saved);
          setStatus(
            `Saved to Library & ${saved.documentsPath} (${chapters.length} episodes)`
          );
        } else {
          setReadyEpub({
            url: URL.createObjectURL(generated.blob),
            blob: generated.blob,
            fileName: generated.fileName,
          });
          setStatus(
            `Added to Library! (${chapters.length} episodes ready to read)`
          );
        }
      } else {
        setReadyEpub({
          url: URL.createObjectURL(generated.blob),
          blob: generated.blob,
          fileName: generated.fileName,
        });
        setStatus(
          saveToLibrary
            ? `Added to Library${user ? " & synced to your account" : ""}! (${chapters.length} episodes)`
            : `Download complete! (${chapters.length} episodes saved)`
        );
      }
    } catch (error: unknown) {
      if (
        (error instanceof DOMException || error instanceof Error) &&
        error.name === "AbortError"
      ) {
        setStatus("Download cancelled.");
        setIsError(false);
      } else {
        console.error(error);
        if (error instanceof CloudBlockError) {
          setCloudBlocked(true);
          setShowBypassHelp(true);
        }
        const message =
          error instanceof Error ? error.message : "Unknown error occurred";
        setStatus(`Error: ${message}`);
        setIsError(true);
      }
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
    }
  };

  const progressPercent =
    totalEpisodes && totalEpisodes > 0
      ? Math.min(100, Math.round((downloadedCount / totalEpisodes) * 100))
      : null;

  return (
    <AppShell activeTab="downloader">
      <div className="max-w-2xl mx-auto">
        <div className="mb-6 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Novel Downloader
            </h1>
            <p className={`text-xs mt-1 ${subtleText}`}>
              Download from Kakuyomu, Shosetsuka ni Narou (ncode), and Narou R18
              (Nocturne / Moonlight / Midnight) into your Library or as EPUB.
            </p>
          </div>
          <Link
            href="/"
            className={`text-xs font-semibold px-3 py-1.5 rounded-xl border transition-colors ${
              isDark
                ? "border-zinc-800 hover:bg-zinc-800 text-zinc-300"
                : "border-stone-200 bg-white hover:bg-stone-50 text-stone-700"
            }`}
          >
            ← Back to Library
          </Link>
        </div>

        <div className={`rounded-2xl border p-5 sm:p-7 transition-colors ${cardClass}`}>
          {/* Connection Mode Banner */}
          <div
            className={`mb-5 px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
              nativeMode || bridgeVersion
                ? isDark
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                  : "bg-emerald-50 border-emerald-200 text-emerald-800"
                : isDark
                ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  nativeMode || bridgeVersion
                    ? "bg-emerald-500"
                    : "bg-amber-500"
                }`}
              />
              {nativeMode ? (
                <span>
                  <strong>Native Android Mode</strong> — Direct device fetch (no
                  cloud IP blocks, R18 <code>over18=yes</code> enabled)
                </span>
              ) : bridgeVersion ? (
                <span>
                  <strong>Browser Helper Active (v{bridgeVersion})</strong> —
                  Narou &amp; R18 fetch directly via your browser IP &amp; over18
                  cookie
                </span>
              ) : (
                <span>
                  <strong>Server Mode</strong> — Syosetu blocks Vercel/cloud
                  IPs. For Narou &amp; R18, enable the helper or Android app.
                </span>
              )}
            </div>
            {!nativeMode && !bridgeVersion && (
              <button
                type="button"
                onClick={() => setShowBypassHelp((v) => !v)}
                className="shrink-0 font-semibold text-indigo-500 underline hover:text-indigo-400"
              >
                {showBypassHelp ? "Hide" : "Setup"}
              </button>
            )}
          </div>

          <form onSubmit={handleDownload} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <label htmlFor="url" className="text-sm font-semibold">
                Novel URL or ID
              </label>
              <input
                id="url"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="kakuyomu.jp/works/..., ncode.syosetu.com/..., novel18.syosetu.com/..."
                className={`w-full p-3 border rounded-xl outline-none transition-all text-sm ${inputClass}`}
                required
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="concurrency" className="text-sm font-medium">
                Download Concurrency
              </label>
              <select
                id="concurrency"
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                disabled={loading}
                className={`px-3 py-1.5 text-sm border rounded-xl outline-none disabled:opacity-50 ${inputClass}`}
              >
                <option value={1}>1x (Sequential / Safest)</option>
                <option value={3}>3x (Balanced)</option>
                <option value={5}>5x (Fast — Recommended)</option>
                <option value={8}>8x (Max Speed)</option>
              </select>
            </div>

            {/* Destination options */}
            <div className={`rounded-xl border p-3.5 space-y-2.5 text-sm ${surfaceSub}`}>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToLibrary}
                  onChange={(e) => setSaveToLibrary(e.target.checked)}
                  disabled={loading}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span>
                  Save to <strong>Library</strong> for in-app reading
                  {user ? " (syncs progress to account)" : ""}
                </span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSaveFile}
                  onChange={(e) => setAutoSaveFile(e.target.checked)}
                  disabled={loading}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span className={subtleText}>
                  Automatically export <code>.epub</code> file when finished
                </span>
              </label>

              {!nativeMode && bridgeVersion && (
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    id="useBridgeForAll"
                    type="checkbox"
                    checked={useBridgeForAll}
                    onChange={(e) => setUseBridgeForAll(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600 rounded"
                  />
                  <span className={subtleText}>
                    Also use Browser Helper for Kakuyomu
                  </span>
                </label>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-4 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-sm text-sm"
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg
                      className="animate-spin h-4 w-4 text-white"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                      />
                    </svg>
                    Downloading...
                  </span>
                ) : saveToLibrary ? (
                  "Download to Library"
                ) : (
                  "Download EPUB"
                )}
              </button>

              {loading && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-4 py-3 rounded-xl bg-red-600 text-white font-semibold hover:bg-red-500 transition-colors text-sm"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {(novelTitle || status) && (
            <div className={`mt-6 p-5 rounded-xl border ${surfaceSub}`}>
              {novelTitle && (
                <div className="mb-4 pb-4 border-b border-current/10">
                  <h2 className={`text-xs uppercase tracking-wide font-semibold mb-1 ${subtleText}`}>
                    Target Novel
                  </h2>
                  <p className="text-lg font-bold">{novelTitle}</p>
                  {novelAuthor && (
                    <p className={`text-sm mt-0.5 ${subtleText}`}>
                      {novelAuthor}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex justify-between items-start gap-3">
                  <span className={`text-sm font-medium shrink-0 ${subtleText}`}>
                    Status
                  </span>
                  <span
                    className={`text-sm font-bold text-right ${
                      isError ? "text-red-500" : "text-indigo-500"
                    }`}
                  >
                    {status}
                  </span>
                </div>

                {downloadedCount > 0 && (
                  <div className="mt-2">
                    <div className={`flex justify-between text-xs mb-1 ${subtleText}`}>
                      <span>Progress</span>
                      <span>
                        {totalEpisodes
                          ? `${downloadedCount} / ${totalEpisodes} episodes (${progressPercent}%)`
                          : `${downloadedCount} episodes`}
                      </span>
                    </div>
                    <div
                      className={`w-full rounded-full h-2.5 overflow-hidden ${
                        isDark ? "bg-zinc-800" : "bg-stone-200"
                      }`}
                    >
                      <div
                        className="bg-indigo-500 h-2.5 rounded-full transition-all duration-300 ease-out"
                        style={{
                          width:
                            progressPercent !== null
                              ? `${progressPercent}%`
                              : "100%",
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Post-download actions */}
                {!loading && (savedLibraryBookId || readyEpub || nativeSaved) && (
                  <div className="pt-3 flex gap-2 flex-wrap">
                    {savedLibraryBookId && (
                      <Link
                        href={`/reader?id=${encodeURIComponent(savedLibraryBookId)}`}
                        className="flex-1 text-center bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold py-2.5 px-4 rounded-xl transition-colors"
                      >
                        Read Now
                      </Link>
                    )}

                    {nativeSaved && (
                      <button
                        type="button"
                        onClick={handleShareEpub}
                        className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold py-2.5 px-4 rounded-xl transition-colors"
                      >
                        Open / Share EPUB
                      </button>
                    )}

                    {!nativeMode && readyEpub && (
                      <>
                        <a
                          href={readyEpub.url}
                          download={readyEpub.fileName}
                          className="flex-1 text-center bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold py-2.5 px-4 rounded-xl transition-colors"
                        >
                          Save EPUB File
                        </a>
                        {typeof navigator !== "undefined" &&
                          typeof navigator.share === "function" && (
                            <button
                              type="button"
                              onClick={handleShareEpub}
                              className={`flex-1 text-sm font-bold py-2.5 px-4 rounded-xl border transition-colors ${
                                isDark
                                  ? "border-zinc-700 hover:bg-zinc-800"
                                  : "border-stone-300 bg-white hover:bg-stone-50"
                              }`}
                            >
                              Share EPUB
                            </button>
                          )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Cloud-IP / R18 Age-Verification Bypass Helper Panel (Web only) */}
          {!nativeMode && (showBypassHelp || cloudBlocked) && !bridgeVersion && (
            <div
              className={`mt-6 p-5 rounded-xl border text-xs space-y-4 ${
                cloudBlocked
                  ? isDark
                    ? "bg-red-500/10 border-red-500/30"
                    : "bg-red-50 border-red-200"
                  : surfaceSub
              }`}
            >
              <div>
                <h3 className="text-sm font-bold mb-1">
                  Bypass Narou Cloud-IP Blocks &amp; R18 Age Verification
                </h3>
                <p className={`leading-relaxed ${subtleText}`}>
                  Syosetu blocks datacenter IPs (like Vercel/AWS) and public
                  CORS proxies cannot send the <code>over18=yes</code> cookie.
                  Pick the option that fits Desktop or Mobile:
                </p>
              </div>

              <div className={`p-3.5 rounded-xl border space-y-2 ${cardClass}`}>
                <div className="font-bold">
                  Option 1: Helper Userscript (Desktop &amp; Mobile Safari /
                  Firefox)
                </div>
                <p className={`leading-relaxed ${subtleText}`}>
                  <strong>Desktop:</strong>{" "}
                  <a
                    href="https://www.tampermonkey.net/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-500 underline"
                  >
                    Tampermonkey
                  </a>{" "}
                  or{" "}
                  <a
                    href="https://violentmonkey.github.io/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-500 underline"
                  >
                    Violentmonkey
                  </a>
                  .<br />
                  <strong>iPhone / iPad (Safari):</strong> Install the free{" "}
                  <a
                    href="https://apps.apple.com/app/userscripts/id1463298887"
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-500 underline"
                  >
                    Userscripts
                  </a>{" "}
                  Safari extension, then install the script below.
                  <br />
                  <strong>Android:</strong> Install the native APK from GitHub
                  Actions, or use <strong>Firefox for Android</strong> +{" "}
                  <strong>Violentmonkey</strong>.
                </p>
                <a
                  href="/novel-downloader.user.js"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block bg-indigo-600 text-white font-semibold px-3.5 py-2 rounded-lg hover:bg-indigo-500 transition-colors"
                >
                  Install Helper Userscript (.user.js)
                </a>
              </div>

              <div className={`p-3.5 rounded-xl border space-y-2 ${cardClass}`}>
                <div className="font-bold">
                  Option 2: Zero-Extension Bookmarklet (Stock iOS Safari &amp;
                  Android Chrome)
                </div>
                <p className={`leading-relaxed ${subtleText}`}>
                  <strong>On Desktop:</strong> Drag the button to your bookmarks
                  bar.
                  <br />
                  <strong>On Mobile (no apps needed):</strong> Tap{" "}
                  <strong>Copy Bookmarklet Code</strong> → bookmark any page →
                  edit that bookmark&apos;s URL and paste the code (name it{" "}
                  <code>dl</code>). Then open a novel on{" "}
                  <code>ncode.syosetu.com</code>,{" "}
                  <code>novel18.syosetu.com</code>, or <code>kakuyomu.jp</code>,
                  type <code>dl</code> in the address bar, and tap the bookmark!
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <a
                    ref={attachBookmarkletHref}
                    href="#bookmarklet"
                    onClick={(e) => {
                      e.preventDefault();
                      alert(
                        "Desktop: drag this button to your bookmarks bar.\nMobile: tap 'Copy Bookmarklet Code', edit any bookmark's URL to paste it, then run it from the address bar on a Narou / novel18 / Kakuyomu page."
                      );
                    }}
                    className="inline-block bg-violet-600 text-white font-semibold px-3.5 py-2 rounded-lg hover:bg-violet-500 cursor-grab transition-colors"
                  >
                    Download Novel EPUB
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyBookmarklet}
                    className={`px-3 py-2 rounded-lg border font-medium ${
                      isDark
                        ? "border-zinc-700 hover:bg-zinc-800"
                        : "border-stone-300 bg-stone-50 hover:bg-stone-100"
                    }`}
                  >
                    {copiedBookmarklet ? "Copied!" : "Copy Bookmarklet Code"}
                  </button>
                </div>
              </div>

              <div className={`p-3.5 rounded-xl border space-y-1.5 ${cardClass}`}>
                <div className="font-bold">
                  Option 3: Stock Mobile Browser directly on Vercel (Self-Hosted
                  Home Relay)
                </div>
                <p className={`leading-relaxed ${subtleText}`}>
                  To make stock mobile browsers work directly on this Vercel
                  page with zero phone setup, run{" "}
                  <code>PROXY_TOKEN=secret node proxy/server.mjs</code> on a
                  home PC/Pi behind <code>cloudflared tunnel</code> and set{" "}
                  <code>SYOSETU_PROXY_URL</code> &amp;{" "}
                  <code>SYOSETU_PROXY_TOKEN</code> in Vercel Environment
                  Variables.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
