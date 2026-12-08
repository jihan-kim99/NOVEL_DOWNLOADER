import type {
  LibraryBookMeta,
  LocalBookRecord,
  StoredChapter,
} from "../types/library";

const DB_NAME = "novel-reader-library";
const DB_VERSION = 1;
const META_STORE = "books";
const CHAPTERS_STORE = "chapters";

interface StoredBookRow {
  id: string;
  meta: LibraryBookMeta;
  coverDataUrl?: string;
}

interface StoredChaptersRow {
  id: string;
  chapters: StoredChapter[];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB is not available in this environment."));
      return;
    }

    const req = window.indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(CHAPTERS_STORE)) {
        db.createObjectStore(CHAPTERS_STORE, { keyPath: "id" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

export async function listLocalBooks(): Promise<
  Array<{ meta: LibraryBookMeta; coverDataUrl?: string }>
> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, "readonly");
    const store = tx.objectStore(META_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as StoredBookRow[]) || [];
      resolve(rows.map((r) => ({ meta: r.meta, coverDataUrl: r.coverDataUrl })));
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function getLocalBook(bookId: string): Promise<LocalBookRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, CHAPTERS_STORE], "readonly");
    const metaReq = tx.objectStore(META_STORE).get(bookId);
    const chapReq = tx.objectStore(CHAPTERS_STORE).get(bookId);

    let metaRow: StoredBookRow | undefined;
    let chapRow: StoredChaptersRow | undefined;

    metaReq.onsuccess = () => {
      metaRow = metaReq.result as StoredBookRow | undefined;
    };
    chapReq.onsuccess = () => {
      chapRow = chapReq.result as StoredChaptersRow | undefined;
    };

    tx.oncomplete = () => {
      db.close();
      if (!metaRow || !chapRow) {
        resolve(null);
        return;
      }
      resolve({
        meta: metaRow.meta,
        chapters: chapRow.chapters,
        coverDataUrl: metaRow.coverDataUrl,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function saveLocalBook(record: LocalBookRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, CHAPTERS_STORE], "readwrite");
    const metaRow: StoredBookRow = {
      id: record.meta.id,
      meta: record.meta,
      coverDataUrl: record.coverDataUrl,
    };
    const chapRow: StoredChaptersRow = {
      id: record.meta.id,
      chapters: record.chapters,
    };

    tx.objectStore(META_STORE).put(metaRow);
    tx.objectStore(CHAPTERS_STORE).put(chapRow);

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function updateLocalBookMeta(meta: LibraryBookMeta): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, "readwrite");
    const store = tx.objectStore(META_STORE);
    const getReq = store.get(meta.id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredBookRow | undefined;
      if (!existing) return;
      store.put({
        id: meta.id,
        meta,
        coverDataUrl: existing.coverDataUrl,
      });
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteLocalBook(bookId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, CHAPTERS_STORE], "readwrite");
    tx.objectStore(META_STORE).delete(bookId);
    tx.objectStore(CHAPTERS_STORE).delete(bookId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
