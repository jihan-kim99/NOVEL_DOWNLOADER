"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import {
  DEFAULT_READER_SETTINGS,
  computeOverallPercent,
  type LibraryBookMeta,
  type LocalBookRecord,
  type MergedLibraryBook,
  type ReaderSettings,
} from "../types/library";
import {
  deleteCloudBook,
  ensureUserProfile,
  saveCloudReaderSettings,
  subscribeCloudLibrary,
  subscribeCloudReaderSettings,
  upsertCloudBook,
} from "../lib/cloud-sync";
import { parseEpubFile } from "../lib/epub-parser";
import { buildChapterXhtml, generateEpub, initializeEpub, type Chapter } from "../lib/epub";
import { getFirebaseAuth, isFirebaseConfigured } from "../lib/firebase";
import {
  deleteLocalBook,
  getLocalBook,
  listLocalBooks,
  saveLocalBook,
  updateLocalBookMeta,
} from "../lib/local-library-db";
import { useRouter } from "next/navigation";
import { isNativeApp, nativeSaveEpub, nativeShareEpub } from "../lib/capacitor-native";
import { registerBackButtonHandler } from "../lib/back-button";
import { setNativeSystemBarsTheme } from "../lib/system-bars";

const SETTINGS_STORAGE_KEY = "novel-reader-settings-v1";

export type SyncStatus = "local-only" | "syncing" | "synced" | "error";

interface AppContextValue {
  // Auth
  user: User | null;
  authLoading: boolean;
  firebaseReady: boolean;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;

  // Library
  books: MergedLibraryBook[];
  libraryLoading: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
  saveBookToLibrary: (record: LocalBookRecord) => Promise<LibraryBookMeta>;
  updateBookProgress: (
    bookId: string,
    update: {
      currentChapterIndex: number;
      currentChapterTitle: string;
      scrollPercent: number;
      totalChapters?: number;
    },
    options?: { immediateCloud?: boolean }
  ) => Promise<void>;
  deleteBook: (
    bookId: string,
    options?: { removeFromCloud?: boolean }
  ) => Promise<void>;
  importEpubFile: (
    file: File,
    options?: { targetBookId?: string }
  ) => Promise<LibraryBookMeta>;
  exportBookAsEpub: (bookId: string) => Promise<void>;
  refreshLocalLibrary: () => Promise<void>;

  // Reader settings
  readerSettings: ReaderSettings;
  updateReaderSettings: (partial: Partial<ReaderSettings>) => void;
  resetReaderSettings: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadStoredSettings(): ReaderSettings {
  if (typeof window === "undefined") return DEFAULT_READER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_READER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ReaderSettings>;
    return {
      ...DEFAULT_READER_SETTINGS,
      ...parsed,
    };
  } catch {
    return DEFAULT_READER_SETTINGS;
  }
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid email or password. Please check your credentials and try again.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/weak-password":
      return "Password is too weak. Please use at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/popup-closed-by-user":
      return "Google sign-in popup was closed before completing.";
    case "auth/popup-blocked":
      return "Sign-in popup was blocked by your browser. Please allow popups for this site.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase Auth. Add it under Firebase Console → Authentication → Settings → Authorized domains.";
    case "auth/operation-not-allowed":
      return "This sign-in provider is not enabled yet in Firebase Console → Authentication → Sign-in method.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase. Check your connection.";
    default:
      return error instanceof Error ? error.message : "Authentication failed.";
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(isFirebaseConfigured);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [localBooks, setLocalBooks] = useState<
    Map<string, { meta: LibraryBookMeta; coverDataUrl?: string }>
  >(new Map());
  const [cloudBooks, setCloudBooks] = useState<Map<string, LibraryBookMeta>>(
    new Map()
  );
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local-only");
  const [syncError, setSyncError] = useState<string | null>(null);

  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(
    DEFAULT_READER_SETTINGS
  );

  const localBooksRef = useRef(localBooks);
  const cloudBooksRef = useRef(cloudBooks);
  const userRef = useRef(user);
  const progressTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const settingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialCloudMergeDoneRef = useRef<string | null>(null);
  const profileReadyRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    localBooksRef.current = localBooks;
  }, [localBooks]);

  useEffect(() => {
    cloudBooksRef.current = cloudBooks;
  }, [cloudBooks]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Hydrate reader settings from localStorage on client mount
  useEffect(() => {
    const stored = loadStoredSettings();
    queueMicrotask(() => {
      setReaderSettings(stored);
    });
  }, []);

  // Sync root document background and native Android system bars with the active theme
  useEffect(() => {
    const bg =
      readerSettings.theme === "super-dark"
        ? "#000000"
        : readerSettings.theme === "dark"
        ? "#111318"
        : "#f6f5f0";
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;
    void setNativeSystemBarsTheme({
      backgroundColor: bg,
      isDark: readerSettings.theme !== "normal",
    });
  }, [readerSettings.theme]);

  // Navigate back to previous screen on Android Back press instead of exiting the app
  useEffect(() => {
    return registerBackButtonHandler(({ canGoBack }) => {
      if (canGoBack) {
        router.back();
        return true;
      }
      const pathname =
        typeof window !== "undefined" ? window.location.pathname : "/";
      const isRoot =
        pathname === "/" || pathname === "" || pathname === "/index.html";
      if (!isRoot) {
        router.replace("/");
        return true;
      }
      return false;
    });
  }, [router]);

  const refreshLocalLibrary = useCallback(async () => {
    try {
      const items = await listLocalBooks();
      const next = new Map<
        string,
        { meta: LibraryBookMeta; coverDataUrl?: string }
      >();
      for (const item of items) {
        next.set(item.meta.id, item);
      }
      setLocalBooks(next);
    } catch (err) {
      console.error("Failed to read local IndexedDB library:", err);
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    listLocalBooks()
      .then((items) => {
        if (!active) return;
        const next = new Map<
          string,
          { meta: LibraryBookMeta; coverDataUrl?: string }
        >();
        for (const item of items) {
          next.set(item.meta.id, item);
        }
        setLocalBooks(next);
      })
      .catch((err) => {
        console.error("Failed to read local IndexedDB library:", err);
      })
      .finally(() => {
        if (active) setLibraryLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Observe Firebase Auth state
  useEffect(() => {
    if (!isFirebaseConfigured) {
      return;
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      queueMicrotask(() => setAuthLoading(false));
      return;
    }

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
      if (!nextUser) {
        setCloudBooks(new Map());
        setSyncStatus("local-only");
        setSyncError(null);
        initialCloudMergeDoneRef.current = null;
      }
    });

    return unsub;
  }, []);

  // Subscribe to Firestore library + reader settings when authenticated
  useEffect(() => {
    if (!user) return;

    let active = true;
    let unsubLibrary: (() => void) | null = null;
    let unsubSettings: (() => void) | null = null;

    const startSync = async () => {
      await Promise.resolve();
      if (!active) return;
      setSyncStatus("syncing");
      setSyncError(null);
      const profilePromise = ensureUserProfile(user);
      profileReadyRef.current = profilePromise.catch(() => {});
      try {
        await profilePromise;
      } catch (err) {
        console.error("Failed to ensure user profile:", err);
        if (active) {
          setSyncStatus("error");
          setSyncError(
            "Unable to sync with Firestore. Make sure Firestore is enabled and security rules are deployed."
          );
        }
      }

      if (!active) return;

      unsubLibrary = subscribeCloudLibrary(
        user.uid,
        (remoteList) => {
          if (!active) return;
          const nextCloud = new Map<string, LibraryBookMeta>();
          for (const item of remoteList) {
            nextCloud.set(item.id, item);
          }
          setCloudBooks(nextCloud);
          setSyncStatus("synced");
          setSyncError(null);

          // Push any local-only books (or newer local progress) up to cloud on first sync for this user
          const currentLocal = localBooksRef.current;
          const shouldPushInitial = initialCloudMergeDoneRef.current !== user.uid;
          if (shouldPushInitial) {
            initialCloudMergeDoneRef.current = user.uid;
            currentLocal.forEach(({ meta }) => {
              const remote = nextCloud.get(meta.id);
              if (!remote || meta.lastReadAt > remote.lastReadAt) {
                const syncedMeta = remote
                  ? { ...meta, addedAt: remote.addedAt }
                  : meta;
                void upsertCloudBook(user.uid, syncedMeta).catch((e) =>
                  console.error("Initial cloud book sync failed:", e)
                );
              }
            });
          }

          // Update local IndexedDB metadata if cloud has newer progress
          nextCloud.forEach((remote) => {
            const localEntry = currentLocal.get(remote.id);
            if (localEntry && remote.lastReadAt > localEntry.meta.lastReadAt) {
              const mergedMeta: LibraryBookMeta = {
                ...localEntry.meta,
                currentChapterIndex: Math.min(
                  remote.currentChapterIndex,
                  Math.max(0, localEntry.meta.totalChapters - 1)
                ),
                currentChapterTitle:
                  remote.currentChapterTitle ||
                  localEntry.meta.currentChapterTitle,
                scrollPercent: remote.scrollPercent,
                overallPercent: remote.overallPercent,
                lastReadAt: remote.lastReadAt,
              };
              void updateLocalBookMeta(mergedMeta).then(() => {
                setLocalBooks((prev) => {
                  const copy = new Map(prev);
                  const existing = copy.get(remote.id);
                  if (existing) {
                    copy.set(remote.id, { ...existing, meta: mergedMeta });
                  }
                  return copy;
                });
              });
            }
          });
        },
        (err) => {
          if (!active) return;
          setSyncStatus("error");
          setSyncError(err.message || "Cloud sync interrupted.");
        }
      );

      unsubSettings = subscribeCloudReaderSettings(user.uid, (remoteSettings) => {
        if (!active) return;
        setReaderSettings(remoteSettings);
        try {
          window.localStorage.setItem(
            SETTINGS_STORAGE_KEY,
            JSON.stringify(remoteSettings)
          );
        } catch {
          // Ignore storage quota errors
        }
      });
    };

    void startSync();

    return () => {
      active = false;
      unsubLibrary?.();
      unsubSettings?.();
    };
  }, [user]);

  // Merge local IndexedDB books and cloud Firestore books
  const books = useMemo<MergedLibraryBook[]>(() => {
    const merged = new Map<string, MergedLibraryBook>();

    localBooks.forEach(({ meta, coverDataUrl }, id) => {
      const remote = cloudBooks.get(id);
      if (remote && remote.lastReadAt > meta.lastReadAt) {
        merged.set(id, {
          ...meta,
          currentChapterIndex: Math.min(
            remote.currentChapterIndex,
            Math.max(0, meta.totalChapters - 1)
          ),
          currentChapterTitle:
            remote.currentChapterTitle || meta.currentChapterTitle,
          scrollPercent: remote.scrollPercent,
          overallPercent: remote.overallPercent,
          lastReadAt: remote.lastReadAt,
          hasLocalContent: true,
          isSynced: true,
          coverDataUrl,
        });
      } else {
        merged.set(id, {
          ...meta,
          hasLocalContent: true,
          isSynced: Boolean(remote),
          coverDataUrl,
        });
      }
    });

    cloudBooks.forEach((remote, id) => {
      if (!merged.has(id)) {
        merged.set(id, {
          ...remote,
          hasLocalContent: false,
          isSynced: true,
        });
      }
    });

    return Array.from(merged.values()).sort(
      (a, b) => b.lastReadAt - a.lastReadAt
    );
  }, [localBooks, cloudBooks]);

  // Auth actions
  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) {
      throw new Error(
        "Firebase is not configured yet. Add your Firebase Web App keys to .env.local."
      );
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  }, []);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      const auth = getFirebaseAuth();
      if (!auth) {
        throw new Error(
          "Firebase is not configured yet. Add your Firebase Web App keys to .env.local."
        );
      }
      await signInWithEmailAndPassword(auth, email.trim(), password);
    },
    []
  );

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      const auth = getFirebaseAuth();
      if (!auth) {
        throw new Error(
          "Firebase is not configured yet. Add your Firebase Web App keys to .env.local."
        );
      }
      const cred = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      if (displayName?.trim()) {
        await updateProfile(cred.user, {
          displayName: displayName.trim().slice(0, 80),
        });
      }
    },
    []
  );

  const resetPassword = useCallback(async (email: string) => {
    const auth = getFirebaseAuth();
    if (!auth) {
      throw new Error("Firebase is not configured yet.");
    }
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const logout = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    await signOut(auth);
  }, []);

  // Library actions
  const saveBookToLibrary = useCallback(
    async (record: LocalBookRecord): Promise<LibraryBookMeta> => {
      const existingLocal = localBooksRef.current.get(record.meta.id)?.meta;
      const existingCloud = cloudBooksRef.current.get(record.meta.id);
      const existing =
        existingLocal && existingCloud
          ? existingLocal.lastReadAt >= existingCloud.lastReadAt
            ? existingLocal
            : existingCloud
          : existingLocal || existingCloud;

      const preservedChapterIdx = existing
        ? Math.min(existing.currentChapterIndex, Math.max(0, record.chapters.length - 1))
        : record.meta.currentChapterIndex;
      const preservedScroll = existing ? existing.scrollPercent : record.meta.scrollPercent;
      const preservedChapterTitle =
        record.chapters[preservedChapterIdx]?.title ||
        record.meta.currentChapterTitle;

      const finalMeta: LibraryBookMeta = {
        ...record.meta,
        totalChapters: record.chapters.length,
        currentChapterIndex: preservedChapterIdx,
        currentChapterTitle: preservedChapterTitle,
        scrollPercent: preservedScroll,
        overallPercent: computeOverallPercent(
          preservedChapterIdx,
          record.chapters.length,
          preservedScroll
        ),
        addedAt: existing ? existing.addedAt : record.meta.addedAt,
        lastReadAt: Math.max(existing?.lastReadAt || 0, record.meta.lastReadAt),
      };

      const finalRecord: LocalBookRecord = {
        ...record,
        meta: finalMeta,
      };

      await saveLocalBook(finalRecord);
      setLocalBooks((prev) => {
        const next = new Map(prev);
        next.set(finalMeta.id, {
          meta: finalMeta,
          coverDataUrl: finalRecord.coverDataUrl,
        });
        return next;
      });

      const activeUser = userRef.current;
      if (activeUser) {
        try {
          await profileReadyRef.current;
          await upsertCloudBook(activeUser.uid, finalMeta);
        } catch (err) {
          console.error("Failed to sync newly saved book to Firestore:", err);
        }
      }

      return finalMeta;
    },
    []
  );

  const updateBookProgress = useCallback(
    async (
      bookId: string,
      update: {
        currentChapterIndex: number;
        currentChapterTitle: string;
        scrollPercent: number;
        totalChapters?: number;
      },
      options?: { immediateCloud?: boolean }
    ) => {
      const localEntry = localBooksRef.current.get(bookId);
      const cloudEntry = cloudBooksRef.current.get(bookId);
      const base = localEntry?.meta || cloudEntry;
      if (!base) return;

      const totalChapters = update.totalChapters ?? base.totalChapters;
      const safeChapterIdx = Math.max(
        0,
        Math.min(update.currentChapterIndex, Math.max(0, totalChapters - 1))
      );
      const safeScroll = Math.max(0, Math.min(100, Math.round(update.scrollPercent)));
      const now = Date.now();

      const nextMeta: LibraryBookMeta = {
        ...base,
        totalChapters,
        currentChapterIndex: safeChapterIdx,
        currentChapterTitle: update.currentChapterTitle || base.currentChapterTitle,
        scrollPercent: safeScroll,
        overallPercent: computeOverallPercent(
          safeChapterIdx,
          totalChapters,
          safeScroll
        ),
        lastReadAt: now,
      };

      // Update local state + IndexedDB right away
      if (localEntry) {
        setLocalBooks((prev) => {
          const next = new Map(prev);
          const cur = next.get(bookId);
          if (cur) {
            next.set(bookId, { ...cur, meta: nextMeta });
          }
          return next;
        });
        void updateLocalBookMeta(nextMeta).catch((err) =>
          console.error("Failed to persist local reading progress:", err)
        );
      }

      const activeUser = userRef.current;
      if (!activeUser) return;

      const existingTimer = progressTimersRef.current.get(bookId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        progressTimersRef.current.delete(bookId);
      }

      const pushToCloud = () => {
        void profileReadyRef.current
          .then(() => upsertCloudBook(activeUser.uid, nextMeta))
          .catch((err) =>
            console.error("Failed to sync reading progress to Firestore:", err)
          );
      };

      if (options?.immediateCloud) {
        pushToCloud();
      } else {
        const timer = setTimeout(() => {
          progressTimersRef.current.delete(bookId);
          pushToCloud();
        }, 1200);
        progressTimersRef.current.set(bookId, timer);
      }
    },
    []
  );

  const deleteBook = useCallback(
    async (bookId: string, options?: { removeFromCloud?: boolean }) => {
      await deleteLocalBook(bookId);
      setLocalBooks((prev) => {
        const next = new Map(prev);
        next.delete(bookId);
        return next;
      });

      const activeUser = userRef.current;
      if (activeUser && options?.removeFromCloud) {
        await deleteCloudBook(activeUser.uid, bookId);
      }
    },
    []
  );

  const importEpubFile = useCallback(
    async (
      file: File,
      options?: { targetBookId?: string }
    ): Promise<LibraryBookMeta> => {
      const parsed = await parseEpubFile(file);
      let resolvedId = parsed.meta.id;
      if (options?.targetBookId) {
        resolvedId = options.targetBookId;
      } else if (
        parsed.legacyEpubId !== parsed.meta.id &&
        (cloudBooksRef.current.has(parsed.legacyEpubId) ||
          localBooksRef.current.has(parsed.legacyEpubId))
      ) {
        resolvedId = parsed.legacyEpubId;
      }

      const existingMeta =
        localBooksRef.current.get(resolvedId)?.meta ||
        cloudBooksRef.current.get(resolvedId);

      const record: LocalBookRecord = {
        meta: {
          ...parsed.meta,
          id: resolvedId,
          // Preserve existing sourceUrl/platform if the newly imported EPUB lacks one
          platform:
            parsed.meta.sourceUrl || !existingMeta?.sourceUrl
              ? parsed.meta.platform
              : existingMeta.platform,
          sourceBookId:
            parsed.meta.sourceUrl || !existingMeta?.sourceUrl
              ? parsed.meta.sourceBookId
              : existingMeta.sourceBookId,
          domain:
            parsed.meta.sourceUrl || !existingMeta?.sourceUrl
              ? parsed.meta.domain
              : existingMeta.domain,
          sourceUrl: parsed.meta.sourceUrl || existingMeta?.sourceUrl || "",
          coverHue: existingMeta?.coverHue ?? parsed.meta.coverHue,
        },
        chapters: parsed.chapters,
        coverDataUrl: parsed.coverDataUrl,
      };
      return saveBookToLibrary(record);
    },
    [saveBookToLibrary]
  );

  const exportBookAsEpub = useCallback(async (bookId: string) => {
    const record = await getLocalBook(bookId);
    if (!record || record.chapters.length === 0) {
      throw new Error("Book content is not downloaded on this device yet.");
    }

    const { zip, oebps } = initializeEpub();
    const chapters: Chapter[] = [];

    record.chapters.forEach((ch, idx) => {
      const fileName = `chapter_${idx + 1}.xhtml`;
      oebps.file(fileName, buildChapterXhtml(ch.title, ch.content));
      chapters.push({ title: ch.title, fileName });
    });

    const native = isNativeApp();
    const generated = await generateEpub(
      record.meta.title,
      record.meta.sourceBookId || record.meta.id,
      chapters,
      zip,
      record.meta.author || undefined,
      !native,
      record.meta.sourceUrl || undefined
    );

    if (native) {
      const saved = await nativeSaveEpub(generated.blob, generated.fileName);
      await nativeShareEpub(saved);
    }
  }, []);

  const updateReaderSettings = useCallback(
    (partial: Partial<ReaderSettings>) => {
      setReaderSettings((prev) => {
        const next = { ...prev, ...partial };
        try {
          window.localStorage.setItem(
            SETTINGS_STORAGE_KEY,
            JSON.stringify(next)
          );
        } catch {
          // Ignore
        }

        const activeUser = userRef.current;
        if (activeUser) {
          if (settingsTimerRef.current) {
            clearTimeout(settingsTimerRef.current);
          }
          settingsTimerRef.current = setTimeout(() => {
            void profileReadyRef.current
              .then(() => saveCloudReaderSettings(activeUser.uid, next))
              .catch((err) =>
                console.error("Failed to sync reader settings:", err)
              );
          }, 600);
        }

        return next;
      });
    },
    []
  );

  const resetReaderSettings = useCallback(() => {
    updateReaderSettings(DEFAULT_READER_SETTINGS);
  }, [updateReaderSettings]);

  const value = useMemo<AppContextValue>(
    () => ({
      user,
      authLoading,
      firebaseReady: isFirebaseConfigured,
      authModalOpen,
      openAuthModal: () => setAuthModalOpen(true),
      closeAuthModal: () => setAuthModalOpen(false),
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      logout,
      books,
      libraryLoading,
      syncStatus,
      syncError,
      saveBookToLibrary,
      updateBookProgress,
      deleteBook,
      importEpubFile,
      exportBookAsEpub,
      refreshLocalLibrary,
      readerSettings,
      updateReaderSettings,
      resetReaderSettings,
    }),
    [
      user,
      authLoading,
      authModalOpen,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      logout,
      books,
      libraryLoading,
      syncStatus,
      syncError,
      saveBookToLibrary,
      updateBookProgress,
      deleteBook,
      importEpubFile,
      exportBookAsEpub,
      refreshLocalLibrary,
      readerSettings,
      updateReaderSettings,
      resetReaderSettings,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used inside <AppProvider>");
  }
  return ctx;
}
