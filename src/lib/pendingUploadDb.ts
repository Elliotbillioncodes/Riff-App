import type { FrameworkId } from '../types';

export interface PendingRepUploadRecord {
  clientRequestId: string;
  userId: string;
  promptId: string | null;
  ideaId: string | null;
  scriptId: string | null;
  targetFixId: string | null;
  promptText: string;
  audioBlob: Blob;
  mimeType: string;
  bitrate: number;
  durationSec: number;
  targetDurationSec: number;
  longestPauseSec: number;
  waveformPeaks: number[];
  frameworkId: FrameworkId;
  weanStageUsed: 1 | 2 | 3;
  completed: boolean;
  savedAtIso: string;
}

const DB_NAME = 'riff_recovery_db';
const STORE_NAME = 'pending_uploads';
const DB_VERSION = 1;

function openRecoveryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientRequestId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open recovery database'));
  });
}

export async function savePendingUpload(record: PendingRepUploadRecord): Promise<void> {
  try {
    const db = await openRecoveryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function removePendingUpload(clientRequestId: string): Promise<void> {
  try {
    const db = await openRecoveryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(clientRequestId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage failures
  }
}

export async function listPendingUploads(userId?: string): Promise<PendingRepUploadRecord[]> {
  try {
    const db = await openRecoveryDb();
    const items = await new Promise<PendingRepUploadRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as PendingRepUploadRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const filtered = userId ? items.filter((i) => i.userId === userId) : items;
    return filtered.sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
  } catch {
    return [];
  }
}
