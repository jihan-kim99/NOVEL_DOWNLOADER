import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from "firebase/firestore";
import {
  DEFAULT_READER_SETTINGS,
  type LibraryBookMeta,
  type ReaderSettings,
} from "../types/library";
import { getFirebaseDb } from "./firebase";

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export async function ensureUserProfile(user: User): Promise<void> {
  const db = getFirebaseDb();
  if (!db) return;

  const userRef = doc(db, "users", user.uid);
  const existing = await getDoc(userRef);

  const displayName = (user.displayName || "").slice(0, 100);
  const email = (user.email || "").slice(0, 254);

  if (!existing.exists()) {
    await setDoc(userRef, {
      uid: user.uid,
      displayName,
      email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(
      userRef,
      {
        uid: user.uid,
        displayName,
        email,
        createdAt: existing.data().createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
}

export function subscribeCloudLibrary(
  uid: string,
  onData: (books: LibraryBookMeta[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const db = getFirebaseDb();
  if (!db) return () => {};

  const libraryCol = collection(db, "users", uid, "library");
  // Real-time onSnapshot is strictly required here for live cross-device reading progress sync
  return onSnapshot(
    libraryCol,
    (snapshot) => {
      const items: LibraryBookMeta[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (!d || typeof d.title !== "string") return;
        items.push({
          id: typeof d.id === "string" ? d.id : docSnap.id,
          title: d.title,
          author: typeof d.author === "string" ? d.author : "",
          platform:
            d.platform === "narou" ||
            d.platform === "kakuyomu" ||
            d.platform === "epub"
              ? d.platform
              : "epub",
          sourceBookId: typeof d.sourceBookId === "string" ? d.sourceBookId : "",
          domain: typeof d.domain === "string" ? d.domain : "",
          sourceUrl: typeof d.sourceUrl === "string" ? d.sourceUrl : "",
          totalChapters:
            typeof d.totalChapters === "number" ? d.totalChapters : 1,
          currentChapterIndex:
            typeof d.currentChapterIndex === "number" ? d.currentChapterIndex : 0,
          currentChapterTitle:
            typeof d.currentChapterTitle === "string"
              ? d.currentChapterTitle
              : "",
          scrollPercent:
            typeof d.scrollPercent === "number" ? d.scrollPercent : 0,
          overallPercent:
            typeof d.overallPercent === "number" ? d.overallPercent : 0,
          coverHue: typeof d.coverHue === "number" ? d.coverHue : 220,
          addedAt: typeof d.addedAt === "number" ? d.addedAt : Date.now(),
          lastReadAt: typeof d.lastReadAt === "number" ? d.lastReadAt : Date.now(),
        });
      });
      onData(items);
    },
    (err) => {
      console.error("Firestore library subscription error:", err);
      onError?.(err);
    }
  );
}

export async function upsertCloudBook(
  uid: string,
  meta: LibraryBookMeta
): Promise<void> {
  const db = getFirebaseDb();
  if (!db) return;

  const bookRef = doc(db, "users", uid, "library", meta.id);
  const payload = {
    id: meta.id.slice(0, 160),
    title: (meta.title || "Untitled").slice(0, 300),
    author: (meta.author || "").slice(0, 200),
    platform: meta.platform,
    sourceBookId: (meta.sourceBookId || "").slice(0, 160),
    domain: (meta.domain || "").slice(0, 120),
    sourceUrl: (meta.sourceUrl || "").slice(0, 500),
    totalChapters: Math.round(clamp(meta.totalChapters, 1, 20000)),
    currentChapterIndex: Math.round(
      clamp(meta.currentChapterIndex, 0, Math.max(0, meta.totalChapters - 1))
    ),
    currentChapterTitle: (meta.currentChapterTitle || "").slice(0, 300),
    scrollPercent: Math.round(clamp(meta.scrollPercent, 0, 100)),
    overallPercent: Math.round(clamp(meta.overallPercent, 0, 100)),
    coverHue: Math.round(clamp(meta.coverHue, 0, 360)),
    addedAt: Math.max(0, Math.round(meta.addedAt)),
    lastReadAt: Math.max(0, Math.round(meta.lastReadAt)),
    updatedAt: serverTimestamp(),
  };

  await setDoc(bookRef, payload, { merge: true });
}

export async function deleteCloudBook(
  uid: string,
  bookId: string
): Promise<void> {
  const db = getFirebaseDb();
  if (!db) return;
  await deleteDoc(doc(db, "users", uid, "library", bookId));
}

export function subscribeCloudReaderSettings(
  uid: string,
  onData: (settings: ReaderSettings) => void
): Unsubscribe {
  const db = getFirebaseDb();
  if (!db) return () => {};

  const prefRef = doc(db, "users", uid, "preferences", "reader");
  return onSnapshot(
    prefRef,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      const merged: ReaderSettings = {
        theme:
          d.theme === "normal" || d.theme === "dark" || d.theme === "super-dark"
            ? d.theme
            : DEFAULT_READER_SETTINGS.theme,
        fontFamily:
          d.fontFamily === "serif" ||
          d.fontFamily === "sans" ||
          d.fontFamily === "georgia" ||
          d.fontFamily === "mono"
            ? d.fontFamily
            : DEFAULT_READER_SETTINGS.fontFamily,
        fontSize: clamp(
          Number(d.fontSize ?? DEFAULT_READER_SETTINGS.fontSize),
          13,
          30
        ),
        lineHeight: clamp(
          Number(d.lineHeight ?? DEFAULT_READER_SETTINGS.lineHeight),
          1.3,
          2.4
        ),
        marginX: clamp(
          Number(d.marginX ?? DEFAULT_READER_SETTINGS.marginX),
          0,
          96
        ),
        marginY: clamp(
          Number(d.marginY ?? DEFAULT_READER_SETTINGS.marginY),
          16,
          96
        ),
        maxWidth: clamp(
          Number(d.maxWidth ?? DEFAULT_READER_SETTINGS.maxWidth),
          480,
          1040
        ),
        paragraphSpacing: clamp(
          Number(d.paragraphSpacing ?? DEFAULT_READER_SETTINGS.paragraphSpacing),
          0.2,
          1.8
        ),
        textAlign:
          d.textAlign === "left" || d.textAlign === "justify"
            ? d.textAlign
            : DEFAULT_READER_SETTINGS.textAlign,
        brightness: clamp(
          Number(d.brightness ?? DEFAULT_READER_SETTINGS.brightness),
          60,
          100
        ),
        readingMode:
          d.readingMode === "paged" || d.readingMode === "scroll"
            ? d.readingMode
            : DEFAULT_READER_SETTINGS.readingMode,
        tapToTurn:
          typeof d.tapToTurn === "boolean"
            ? d.tapToTurn
            : DEFAULT_READER_SETTINGS.tapToTurn,
        volumeKeyNavigation:
          typeof d.volumeKeyNavigation === "boolean"
            ? d.volumeKeyNavigation
            : DEFAULT_READER_SETTINGS.volumeKeyNavigation,
        invertVolumeKeys:
          typeof d.invertVolumeKeys === "boolean"
            ? d.invertVolumeKeys
            : DEFAULT_READER_SETTINGS.invertVolumeKeys,
      };
      onData(merged);
    },
    (err) => {
      console.error("Firestore reader settings subscription error:", err);
    }
  );
}

export async function saveCloudReaderSettings(
  uid: string,
  settings: ReaderSettings
): Promise<void> {
  const db = getFirebaseDb();
  if (!db) return;

  const prefRef = doc(db, "users", uid, "preferences", "reader");
  const corePayload = {
    theme: settings.theme,
    fontFamily: settings.fontFamily,
    fontSize: clamp(settings.fontSize, 13, 30),
    lineHeight: Number(clamp(settings.lineHeight, 1.3, 2.4).toFixed(2)),
    marginX: Math.round(clamp(settings.marginX, 0, 96)),
    marginY: Math.round(clamp(settings.marginY, 16, 96)),
    maxWidth: Math.round(clamp(settings.maxWidth, 480, 1040)),
    paragraphSpacing: Number(
      clamp(settings.paragraphSpacing, 0.2, 1.8).toFixed(2)
    ),
    textAlign: settings.textAlign,
    brightness: Math.round(clamp(settings.brightness, 60, 100)),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(prefRef, {
      ...corePayload,
      readingMode: settings.readingMode,
      tapToTurn: Boolean(settings.tapToTurn),
      volumeKeyNavigation: Boolean(settings.volumeKeyNavigation),
      invertVolumeKeys: Boolean(settings.invertVolumeKeys),
    });
  } catch (err) {
    // Graceful fallback if deployed firestore.rules has not yet been updated with new preference fields
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (code === "permission-denied") {
      await setDoc(prefRef, corePayload);
    } else {
      throw err;
    }
  }
}
