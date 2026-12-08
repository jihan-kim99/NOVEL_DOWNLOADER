import JSZip from "jszip";
import {
  computeBookId,
  computeCoverHue,
  type LocalBookRecord,
  type StoredChapter,
} from "../types/library";
import { buildCanonicalNovelUrl } from "./library-storage";
import { sanitizeChapterHtml } from "./sanitize-html";
import { parseNovelInput, type ParsedNovelInput } from "./url-parser";

export interface ParsedEpubRecord extends LocalBookRecord {
  /** Legacy hash-based epub_* ID for backward compatibility with previously synced EPUB books */
  legacyEpubId: string;
}

function detectWebNovelSource(
  sourceMeta: string,
  identifierMeta: string
): ParsedNovelInput | null {
  const candidates: string[] = [];
  if (sourceMeta.trim()) {
    candidates.push(sourceMeta.trim());
  }
  const cleanedId = identifierMeta.replace(/^urn:uuid:/i, "").trim();
  if (cleanedId) {
    candidates.push(cleanedId);
  }

  for (const candidate of candidates) {
    try {
      return parseNovelInput(candidate);
    } catch {
      // Not a supported web novel URL or ID
    }
  }
  return null;
}

function resolveZipPath(baseDir: string, relPath: string): string {
  const cleaned = decodeURIComponent(relPath.split("#")[0].split("?")[0]);
  if (!baseDir) return cleaned.replace(/^\/+/, "");
  const parts = `${baseDir}/${cleaned}`.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

function getDirName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export async function parseEpubFile(file: File): Promise<ParsedEpubRecord> {
  const zip = await JSZip.loadAsync(file);
  const parser = new DOMParser();

  // 1. Locate OPF via META-INF/container.xml
  const containerFile = zip.file("META-INF/container.xml");
  let opfPath = "";
  if (containerFile) {
    const containerXml = await containerFile.async("string");
    const containerDoc = parser.parseFromString(containerXml, "application/xml");
    const rootfile = containerDoc.querySelector("rootfile");
    opfPath = rootfile?.getAttribute("full-path") || "";
  }

  if (!opfPath) {
    const fallbackOpf = Object.keys(zip.files).find((k) =>
      k.toLowerCase().endsWith(".opf")
    );
    if (!fallbackOpf) {
      throw new Error("Invalid EPUB file: could not locate content.opf.");
    }
    opfPath = fallbackOpf;
  }

  const opfEntry = zip.file(opfPath);
  if (!opfEntry) {
    throw new Error(`Invalid EPUB file: missing ${opfPath}.`);
  }

  const opfDir = getDirName(opfPath);
  const opfXml = await opfEntry.async("string");
  const opfDoc = parser.parseFromString(opfXml, "application/xml");

  const getMetaText = (localName: string): string => {
    const els = Array.from(opfDoc.getElementsByTagName("*"));
    const found = els.find(
      (el) => el.localName?.toLowerCase() === localName.toLowerCase()
    );
    return (found?.textContent || "").trim();
  };

  const title =
    getMetaText("title") || file.name.replace(/\.epub$/i, "").trim() || "Untitled Book";
  const author = getMetaText("creator") || "";
  const identifier = getMetaText("identifier") || "";
  const sourceMeta = getMetaText("source") || "";

  // 2. Build manifest map
  const manifest = new Map<
    string,
    { href: string; mediaType: string; properties: string }
  >();
  Array.from(opfDoc.querySelectorAll("manifest > item")).forEach((item) => {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (id && href) {
      manifest.set(id, {
        href,
        mediaType: item.getAttribute("media-type") || "",
        properties: item.getAttribute("properties") || "",
      });
    }
  });

  // 3. Optional cover image extraction
  let coverDataUrl: string | undefined;
  let coverHref: string | undefined;
  let coverMime = "image/jpeg";

  for (const item of manifest.values()) {
    if (item.properties.includes("cover-image")) {
      coverHref = item.href;
      coverMime = item.mediaType || coverMime;
      break;
    }
  }
  if (!coverHref) {
    const coverMeta = Array.from(opfDoc.querySelectorAll("metadata meta")).find(
      (m) => m.getAttribute("name") === "cover"
    );
    const coverId = coverMeta?.getAttribute("content");
    if (coverId && manifest.has(coverId)) {
      const item = manifest.get(coverId)!;
      coverHref = item.href;
      coverMime = item.mediaType || coverMime;
    }
  }
  if (coverHref) {
    const coverEntry = zip.file(resolveZipPath(opfDir, coverHref));
    if (coverEntry) {
      const b64 = await coverEntry.async("base64");
      // Keep local cover images reasonably sized (< 1.5MB base64)
      if (b64.length < 1_500_000) {
        coverDataUrl = `data:${coverMime};base64,${b64}`;
      }
    }
  }

  // 4. Parse spine items in order
  const spineRefs = Array.from(opfDoc.querySelectorAll("spine > itemref"))
    .map((ref) => ref.getAttribute("idref"))
    .filter((id): id is string => Boolean(id));

  const chapters: StoredChapter[] = [];

  for (const idref of spineRefs) {
    const item = manifest.get(idref);
    if (!item) continue;
    // Skip navigation documents
    if (item.properties.includes("nav")) continue;
    if (
      !item.mediaType.includes("html") &&
      !/\.(x?html?|htm)$/i.test(item.href)
    ) {
      continue;
    }

    const chapterPath = resolveZipPath(opfDir, item.href);
    const entry = zip.file(chapterPath);
    if (!entry) continue;

    const raw = await entry.async("string");
    let doc = parser.parseFromString(raw, "application/xhtml+xml");
    if (doc.querySelector("parsererror")) {
      doc = parser.parseFromString(raw, "text/html");
    }

    const body = doc.body || doc.documentElement;
    if (!body) continue;

    // Skip standalone TOC pages if nav wasn't flagged
    if (body.querySelector('nav[epub\\:type="toc"], nav#toc') && chapters.length === 0) {
      const textOnly = (body.textContent || "").trim();
      if (textOnly.length < 5000 && body.querySelectorAll("ol li a").length > 2) {
        continue;
      }
    }

    const headingEl = body.querySelector("h1, h2, h3");
    const docTitle =
      headingEl?.textContent?.trim() ||
      doc.querySelector("title")?.textContent?.trim() ||
      `Chapter ${chapters.length + 1}`;

    // Remove duplicate top heading if it matches chapter title so Reader displays a single clean header
    const clone = body.cloneNode(true) as HTMLElement;
    const firstHeading = clone.querySelector("h1, h2, h3");
    if (firstHeading && firstHeading.textContent?.trim() === docTitle) {
      firstHeading.remove();
    }

    const sanitized = sanitizeChapterHtml(clone.innerHTML).trim();
    const plainText = (clone.textContent || "").trim();
    if (!sanitized && !plainText) continue;

    chapters.push({
      index: chapters.length,
      title: docTitle.slice(0, 280),
      content: sanitized || `<p>${plainText}</p>`,
    });
  }

  if (chapters.length === 0) {
    throw new Error("No readable chapters were found inside this EPUB file.");
  }

  const stableSeed = identifier || `${title}::${author}::${chapters.length}`;
  const legacyEpubId = computeBookId("epub", hashString(stableSeed));
  const webSource = detectWebNovelSource(sourceMeta, identifier);
  const bookId = webSource
    ? computeBookId(webSource.platform, webSource.bookId)
    : legacyEpubId;
  const now = Date.now();

  return {
    meta: {
      id: bookId,
      title: title.slice(0, 280),
      author: author.slice(0, 180),
      platform: webSource ? webSource.platform : "epub",
      sourceBookId: webSource ? webSource.bookId : hashString(stableSeed),
      domain: webSource ? webSource.domain : "",
      sourceUrl: webSource
        ? buildCanonicalNovelUrl(
            webSource.platform,
            webSource.domain,
            webSource.bookId
          )
        : "",
      totalChapters: chapters.length,
      currentChapterIndex: 0,
      currentChapterTitle: chapters[0].title,
      scrollPercent: 0,
      overallPercent: 0,
      coverHue: computeCoverHue(title),
      addedAt: now,
      lastReadAt: now,
    },
    chapters,
    coverDataUrl,
    legacyEpubId,
  };
}
