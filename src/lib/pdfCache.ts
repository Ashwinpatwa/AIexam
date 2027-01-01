// Lightweight IndexedDB cache strictly for local side-by-side PDF/image preview during review.
// Raw scanned files are never stored in Firestore (preserving the 1MB doc limit and quota).

const DB_NAME = 'markledger_local_scans';
const STORE_NAME = 'files';
const DB_VERSION = 1;

interface CachedScanFile {
  key: string;
  mimeType: string;
  fileName: string;
  blob: Blob;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheScanFile(key: string, file: File): Promise<void> {
  try {
    const database = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      const record: CachedScanFile = {
        key,
        mimeType: file.type,
        fileName: file.name,
        blob: file,
        savedAt: Date.now(),
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  } catch {
    // Non-fatal if IndexedDB is restricted
  }
}

export async function getCachedScanFile(key: string): Promise<CachedScanFile | null> {
  try {
    const database = await openDb();
    const result = await new Promise<CachedScanFile | null>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as CachedScanFile) || null);
      req.onerror = () => reject(req.error);
    });
    database.close();
    return result;
  } catch {
    return null;
  }
}

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}
