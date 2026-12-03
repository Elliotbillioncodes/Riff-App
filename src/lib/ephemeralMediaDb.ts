export interface LatestRepVideoRecord {
  userId: string;
  repId: string;
  mimeType: string;
  blob: Blob;
  savedAtIso: string;
}

const DB_NAME = 'riff_ephemeral_media_db';
const STORE_NAME = 'latest_rep_video';
const DB_VERSION = 1;

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open ephemeral media database'));
  });
}

export async function saveLatestRepVideo(record: LatestRepVideoRecord): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export async function getLatestRepVideo(
  userId: string,
  repId: string
): Promise<LatestRepVideoRecord | null> {
  try {
    const db = await openMediaDb();
    const found = await new Promise<LatestRepVideoRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(userId);
      req.onsuccess = () => resolve(req.result as LatestRepVideoRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!found || found.repId !== repId) {
      return null;
    }
    return found;
  } catch {
    return null;
  }
}

export async function clearLatestRepVideo(userId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage errors
  }
}
