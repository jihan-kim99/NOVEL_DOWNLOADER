export type BookPlatform = "narou" | "kakuyomu" | "epub";

export type ReaderTheme = "normal" | "dark" | "super-dark";

export type ReaderFontFamily = "serif" | "sans" | "georgia" | "mono";

export type ReaderTextAlign = "left" | "justify";

export type ReaderMode = "paged" | "scroll";

export interface StoredChapter {
  index: number;
  title: string;
  /** Sanitized HTML/XHTML body content */
  content: string;
}

export interface LibraryBookMeta {
  /** Stable ID, e.g. "narou_n1234ab", "kakuyomu_123456", or "epub_<hash>" */
  id: string;
  title: string;
  author: string;
  platform: BookPlatform;
  sourceBookId: string;
  domain: string;
  sourceUrl: string;
  totalChapters: number;
  currentChapterIndex: number;
  currentChapterTitle: string;
  /** 0..100 scroll progress inside the current chapter */
  scrollPercent: number;
  /** 0..100 overall reading progress across the entire novel */
  overallPercent: number;
  /** Deterministic cover accent hue (0..360) */
  coverHue: number;
  /** Epoch milliseconds when added to library */
  addedAt: number;
  /** Epoch milliseconds when last read or updated */
  lastReadAt: number;
}

export interface LocalBookRecord {
  meta: LibraryBookMeta;
  chapters: StoredChapter[];
  /** Optional base64/data URL cover image extracted from imported EPUB */
  coverDataUrl?: string;
}

export interface MergedLibraryBook extends LibraryBookMeta {
  /** Whether full chapter content is cached locally on this device */
  hasLocalContent: boolean;
  /** Whether this book is synced with the user's cloud account */
  isSynced: boolean;
  /** Optional local cover image */
  coverDataUrl?: string;
}

export interface ReaderSettings {
  theme: ReaderTheme;
  fontFamily: ReaderFontFamily;
  /** px (13..30) */
  fontSize: number;
  /** unitless multiplier (1.3..2.4) */
  lineHeight: number;
  /** horizontal padding px (0..96) */
  marginX: number;
  /** vertical padding px (16..96) */
  marginY: number;
  /** max content column width px (480..1040) */
  maxWidth: number;
  /** em spacing between paragraphs (0.2..1.8) */
  paragraphSpacing: number;
  textAlign: ReaderTextAlign;
  /** text luminance/brightness 60..100 for super-dark comfort */
  brightness: number;
  /** "paged" = horizontal book pages side-by-side; "scroll" = vertical scrolling */
  readingMode: ReaderMode;
  /** One-touch tap on left/right edges to turn pages (center toggles menu) */
  tapToTurn: boolean;
  /** Use hardware volume buttons to turn pages */
  volumeKeyNavigation: boolean;
  /** Swap volume buttons (true: Volume Up = next, Volume Down = prev) */
  invertVolumeKeys: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: "dark",
  fontFamily: "serif",
  fontSize: 18,
  lineHeight: 1.85,
  marginX: 24,
  marginY: 40,
  maxWidth: 720,
  paragraphSpacing: 0.9,
  textAlign: "left",
  brightness: 100,
  readingMode: "paged",
  tapToTurn: true,
  volumeKeyNavigation: true,
  invertVolumeKeys: false,
};

export function computeBookId(platform: BookPlatform, rawId: string): string {
  const safe = rawId
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .slice(0, 120);
  return `${platform}_${safe || "book"}`;
}

export function computeCoverHue(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

export function computeOverallPercent(
  chapterIndex: number,
  totalChapters: number,
  scrollPercent: number
): number {
  if (totalChapters <= 0) return 0;
  const clampedChapter = Math.max(0, Math.min(chapterIndex, totalChapters - 1));
  const clampedScroll = Math.max(0, Math.min(100, scrollPercent));
  const progress = ((clampedChapter + clampedScroll / 100) / totalChapters) * 100;
  return Math.max(0, Math.min(100, Math.round(progress)));
}
