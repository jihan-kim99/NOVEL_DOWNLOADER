import {
  isNativeApp,
  nativeFetchKakuyomuEpisode,
  nativeFetchKakuyomuInfo,
  nativeFetchNarouEpisode,
  nativeFetchNarouInfo,
  nativeSaveEpub,
  type NativeSavedFile,
} from "./capacitor-native";
import {
  buildChapterXhtml,
  generateEpub,
  initializeEpub,
  type Chapter,
  type GeneratedEpub,
} from "./epub";
import {
  buildCanonicalNovelUrl,
  buildLibraryNovelId,
  formatSiteLabelFromDomain,
  getLibraryChapters,
  loadLibraryNovels,
  saveLibraryAssets,
  saveLibraryNovels,
  upsertLibraryNovel,
} from "./library-storage";
import { fetchWithFallback, probeBrowserBridge } from "./narou-client";
import { parseNovelInput } from "./url-parser";
import type {
  CachedEpisode,
  Episode,
  LibraryNovel,
  NovelInfo,
  Platform,
} from "../types";
import type { StoredChapter } from "../types/library";

function normalizeEpisodeUrlKey(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

export interface NovelDownloadProgress {
  status: string;
  title?: string;
  author?: string;
  downloadedCount: number;
  totalEpisodes: number | null;
}

export interface DownloadNovelOptions {
  rawUrl: string;
  signal: AbortSignal;
  concurrency?: number;
  forceFull?: boolean;
  autoExportEpub?: boolean;
  onProgress?: (progress: NovelDownloadProgress) => void;
}

export interface DownloadNovelResult {
  platform: Platform;
  bookId: string;
  domain: string;
  canonicalUrl: string;
  title: string;
  author: string;
  chapters: StoredChapter[];
  epub: GeneratedEpub;
  nativeSaved?: NativeSavedFile;
}

/**
 * Downloads a novel directly from Kakuyomu, Shosetsuka ni Narou, or Narou R18,
 * builds a valid EPUB file, persists update-tracker cache assets, and returns
 * the parsed chapters + EPUB blob so the caller can save to Reader Library
 * and immediately continue reading.
 */
export async function downloadNovelFromWebsite(
  options: DownloadNovelOptions
): Promise<DownloadNovelResult> {
  const {
    rawUrl,
    signal,
    concurrency = 5,
    forceFull = false,
    autoExportEpub = false,
    onProgress,
  } = options;

  let currentTitle = "";
  let currentAuthor = "";
  let downloadedCount = 0;
  let totalEpisodes: number | null = null;

  const emitProgress = (status: string) => {
    onProgress?.({
      status,
      title: currentTitle || undefined,
      author: currentAuthor || undefined,
      downloadedCount,
      totalEpisodes,
    });
  };

  emitProgress("Parsing website URL...");

  const parsed = parseNovelInput(rawUrl);
  const { platform, bookId, explicitDomain, siteLabel } = parsed;
  let domain = parsed.domain;
  const trackerNovelId = buildLibraryNovelId(platform, bookId);

  const nativeMode = isNativeApp();
  const bridgeVersion = nativeMode ? null : await probeBrowserBridge(500);
  const bridgeAvailable = Boolean(bridgeVersion);
  const preferBridge = bridgeAvailable && platform === "narou";
  const apiEndpoint = platform === "narou" ? "/api/narou" : "/api/kakuyomu";

  emitProgress(
    nativeMode
      ? `Fetching novel info from ${siteLabel}...`
      : preferBridge
      ? `Fetching novel info from ${siteLabel} via Browser Helper...`
      : `Fetching novel info from ${siteLabel}...`
  );

  let info: NovelInfo;
  if (nativeMode) {
    info =
      platform === "narou"
        ? await nativeFetchNarouInfo(bookId, domain, signal)
        : await nativeFetchKakuyomuInfo(bookId, signal);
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
        signal,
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
      emitProgress,
      preferBridge,
      bridgeAvailable
    );
  }

  if (info.domain) {
    domain = info.domain;
  }

  const canonicalUrl = buildCanonicalNovelUrl(platform, domain, bookId);
  currentTitle = info.title;
  currentAuthor = info.author || "";
  if (info.totalEpisodes) {
    totalEpisodes = info.totalEpisodes;
  }
  emitProgress(`Found: ${info.title}`);

  const { zip, oebps } = initializeEpub();
  const chapters: Chapter[] = [];
  const cachedEpisodesToSave: CachedEpisode[] = [];
  const storedChapters: StoredChapter[] = [];

  const fetchSingleEpisode = async (epUrl: string): Promise<Episode> => {
    if (nativeMode) {
      return platform === "narou"
        ? nativeFetchNarouEpisode(epUrl, signal)
        : nativeFetchKakuyomuEpisode(epUrl, signal);
    }
    return fetchWithFallback<Episode>(
      apiEndpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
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
      emitProgress,
      preferBridge,
      bridgeAvailable
    );
  };

  const episodeUrls = info.episodeUrls;
  if (episodeUrls && episodeUrls.length > 0) {
    const total = episodeUrls.length;
    totalEpisodes = total;

    const cachedMap = new Map<string, CachedEpisode>();
    if (!forceFull) {
      const existingCached = await getLibraryChapters(trackerNovelId);
      if (existingCached) {
        for (const ep of existingCached) {
          if (ep.url && ep.content) {
            cachedMap.set(normalizeEpisodeUrlKey(ep.url), ep);
          }
        }
      }
    }

    const orderedEpisodes: Array<CachedEpisode | null> = new Array(total).fill(
      null
    );
    const missingIndices: number[] = [];

    for (let i = 0; i < total; i++) {
      const epUrl = episodeUrls[i];
      const cached = cachedMap.get(normalizeEpisodeUrlKey(epUrl));
      if (cached) {
        orderedEpisodes[i] = {
          url: epUrl,
          title: cached.title,
          content: cached.content,
        };
      } else {
        missingIndices.push(i);
      }
    }

    const reusedCount = total - missingIndices.length;
    downloadedCount = reusedCount;

    if (missingIndices.length > 0) {
      const workerCount = Math.max(
        1,
        Math.min(concurrency, missingIndices.length)
      );
      let cursor = 0;

      emitProgress(
        reusedCount > 0
          ? `Downloading ${missingIndices.length} new episodes (${reusedCount} cached)...`
          : `Downloading ${total} episodes (${workerCount}x concurrent)...`
      );

      const worker = async (workerId: number) => {
        if (workerId > 0) {
          await new Promise((r) => setTimeout(r, workerId * 60));
        }
        while (true) {
          if (signal.aborted) {
            throw new DOMException("Download cancelled", "AbortError");
          }
          const slot = cursor++;
          if (slot >= missingIndices.length) return;
          const idx = missingIndices[slot];
          const epUrl = episodeUrls[idx];

          const ep = await fetchSingleEpisode(epUrl);
          orderedEpisodes[idx] = {
            url: epUrl,
            title: ep.title,
            content: ep.content,
          };
          downloadedCount++;
          emitProgress(
            `Downloading ${downloadedCount} / ${total} episodes...`
          );
        }
      };

      await Promise.all(
        Array.from({ length: workerCount }, (_, wIdx) => worker(wIdx))
      );
    } else {
      emitProgress(`All ${total} episodes cached — building EPUB...`);
    }

    let chapterNum = 1;
    for (const ep of orderedEpisodes) {
      if (!ep || !ep.content) continue;
      const fileName = `chapter_${chapterNum}.xhtml`;
      const epTitle = ep.title || `Episode ${chapterNum}`;
      oebps.file(fileName, buildChapterXhtml(epTitle, ep.content));
      chapters.push({ title: epTitle, fileName });
      cachedEpisodesToSave.push(ep);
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
      if (signal.aborted) {
        throw new DOMException("Download cancelled", "AbortError");
      }
      if (visitedUrls.has(currentUrl)) break;
      visitedUrls.add(currentUrl);

      emitProgress(
        info.totalEpisodes
          ? `Downloading episode ${episodeNum} of ${info.totalEpisodes}...`
          : `Downloading episode ${episodeNum}...`
      );

      const ep = await fetchSingleEpisode(currentUrl);
      if (!ep.content) break;

      const fileName = `chapter_${episodeNum}.xhtml`;
      const epTitle = ep.title || `Episode ${episodeNum}`;
      oebps.file(fileName, buildChapterXhtml(epTitle, ep.content));
      chapters.push({ title: epTitle, fileName });
      cachedEpisodesToSave.push({
        url: currentUrl,
        title: epTitle,
        content: ep.content,
      });
      storedChapters.push({
        index: storedChapters.length,
        title: epTitle,
        content: ep.content,
      });

      downloadedCount = episodeNum;
      currentUrl = ep.nextUrl;
      episodeNum++;

      if (currentUrl) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 150);
          signal.addEventListener(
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
    throw new Error("No readable episode content was found for this novel.");
  }

  emitProgress("Building EPUB...");

  const generated = await generateEpub(
    info.title,
    bookId,
    chapters,
    zip,
    info.author,
    !nativeMode && autoExportEpub,
    canonicalUrl
  );

  let nativeSaved: NativeSavedFile | undefined;
  if (nativeMode && autoExportEpub) {
    emitProgress("Saving EPUB to device...");
    nativeSaved = await nativeSaveEpub(generated.blob, generated.fileName);
  }

  // Persist update-tracker EPUB & episode cache so Updates tab stays in sync
  const now = Date.now();
  const assetResult = await saveLibraryAssets(
    trackerNovelId,
    { blob: generated.blob, fileName: generated.fileName },
    cachedEpisodesToSave
  );

  const existingList = loadLibraryNovels();
  const existingEntry = existingList.find((n) => n.id === trackerNovelId);
  const resolvedStatus =
    info.status ||
    (info.isShortStory ? "short" : undefined) ||
    existingEntry?.status ||
    "unknown";

  const libraryEntry: LibraryNovel = {
    id: trackerNovelId,
    platform,
    bookId: platform === "narou" ? bookId.toLowerCase() : bookId,
    domain,
    siteLabel: formatSiteLabelFromDomain(platform, domain),
    url: canonicalUrl,
    title: info.title,
    author: info.author || existingEntry?.author,
    fileName: generated.fileName,
    fileSize: generated.blob.size,
    downloadedEpisodes: chapters.length,
    latestKnownEpisodes: Math.max(
      chapters.length,
      info.totalEpisodes || chapters.length
    ),
    hasUpdate: false,
    newEpisodeCount: 0,
    status: resolvedStatus,
    isShortStory: info.isShortStory ?? existingEntry?.isShortStory,
    downloadedAt: existingEntry?.downloadedAt ?? now,
    updatedAt: now,
    lastCheckedAt: now,
    remoteUpdatedAt: info.remoteUpdatedAt || existingEntry?.remoteUpdatedAt,
    lastCheckError: undefined,
    nativeFile: nativeSaved || existingEntry?.nativeFile,
    hasCachedEpub: assetResult.savedEpub,
    hasCachedChapters: assetResult.savedChapters,
  };

  saveLibraryNovels(upsertLibraryNovel(existingList, libraryEntry));

  return {
    platform,
    bookId,
    domain,
    canonicalUrl,
    title: info.title,
    author: info.author || "",
    chapters: storedChapters,
    epub: generated,
    nativeSaved,
  };
}
