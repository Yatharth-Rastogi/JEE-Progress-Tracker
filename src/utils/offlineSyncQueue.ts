import { AppState, Chapter, ErrorLogEntry, MockTest, PracticeSession } from '../types/jee';
import { mergeLoadedChaptersWithMaster } from '../data/syllabus';
import { safeJsonStringify } from './calculations';

export interface SyncOutboxState {
  pendingSync: boolean;
  lastLocalMutationAt: string | null;
  deletedPracticeIds: string[];
  deletedMockIds: string[];
  deletedErrorIds: string[];
  settingsUpdatedAt: string | null;
}

export const EMPTY_SYNC_OUTBOX: SyncOutboxState = {
  pendingSync: false,
  lastLocalMutationAt: null,
  deletedPracticeIds: [],
  deletedMockIds: [],
  deletedErrorIds: [],
  settingsUpdatedAt: null,
};

const OUTBOX_STORAGE_KEY = 'jee_mastery_sync_outbox_v1';
const IDB_NAME = 'jee_offline_sync_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';
const IDB_STATE_KEY = 'app_state';
const IDB_OUTBOX_KEY = 'sync_outbox';

function openSyncDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, value: any): Promise<void> {
  try {
    const db = await openSyncDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Non-fatal fallback; localStorage remains primary synchronous mirror
  }
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openSyncDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as T) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export function loadSyncOutbox(): SyncOutboxState {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return { ...EMPTY_SYNC_OUTBOX };
    const parsed = JSON.parse(raw) as Partial<SyncOutboxState>;
    return {
      pendingSync: Boolean(parsed.pendingSync),
      lastLocalMutationAt: parsed.lastLocalMutationAt || null,
      deletedPracticeIds: Array.isArray(parsed.deletedPracticeIds) ? parsed.deletedPracticeIds : [],
      deletedMockIds: Array.isArray(parsed.deletedMockIds) ? parsed.deletedMockIds : [],
      deletedErrorIds: Array.isArray(parsed.deletedErrorIds) ? parsed.deletedErrorIds : [],
      settingsUpdatedAt: parsed.settingsUpdatedAt || null,
    };
  } catch {
    return { ...EMPTY_SYNC_OUTBOX };
  }
}

export function saveSyncOutbox(outbox: SyncOutboxState): void {
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(outbox));
  } catch {}
  void idbPut(IDB_OUTBOX_KEY, outbox);
}

export function persistAppStateSnapshot(state: AppState): void {
  void idbPut(IDB_STATE_KEY, JSON.parse(safeJsonStringify(state)));
}

export async function loadAppStateBackupFromIdb(): Promise<AppState | null> {
  return idbGet<AppState>(IDB_STATE_KEY);
}

export async function loadSyncOutboxFromIdb(): Promise<SyncOutboxState | null> {
  return idbGet<SyncOutboxState>(IDB_OUTBOX_KEY);
}

function unionByIdWithTombstones<T extends { id: string }>(
  localItems: T[],
  cloudItems: T[],
  deletedIds: string[],
  preferLocalOnConflict: boolean,
  getSortKey: (item: T) => string
): { merged: T[]; localChangedCloud: boolean } {
  const deletedSet = new Set(deletedIds);
  const byId = new Map<string, T>();
  let localChangedCloud = deletedIds.some((id) => cloudItems.some((c) => c.id === id));

  for (const cItem of cloudItems) {
    if (!deletedSet.has(cItem.id)) {
      byId.set(cItem.id, cItem);
    }
  }

  for (const lItem of localItems) {
    if (deletedSet.has(lItem.id)) continue;
    const existing = byId.get(lItem.id);
    if (!existing) {
      byId.set(lItem.id, lItem);
      localChangedCloud = true;
    } else if (preferLocalOnConflict) {
      if (JSON.stringify(existing) !== JSON.stringify(lItem)) {
        byId.set(lItem.id, lItem);
        localChangedCloud = true;
      }
    }
  }

  const merged = Array.from(byId.values()).sort((a, b) =>
    getSortKey(b).localeCompare(getSortKey(a))
  );
  return { merged, localChangedCloud };
}

/**
 * Timestamp-aware two-way reconciliation between device state (with offline outbox)
 * and Cloud Firestore state. Preserves offline progress and honors offline deletions.
 */
export function reconcileOfflineAndCloudState(
  localState: AppState,
  cloudState: AppState,
  outbox: SyncOutboxState
): { mergedState: AppState; shouldPushToCloud: boolean } {
  const mergedCloudChapters = mergeLoadedChaptersWithMaster(cloudState.chapters || []);
  const mergedLocalChapters = mergeLoadedChaptersWithMaster(localState.chapters || []);
  let shouldPushToCloud = outbox.pendingSync;

  const chapters: Chapter[] = mergedCloudChapters.map((cloudCh) => {
    const localCh = mergedLocalChapters.find((lc) => lc.id === cloudCh.id);
    if (!localCh) return cloudCh;

    const cloudBookmarks = cloudCh.bookmarks || [];
    const localBookmarks = localCh.bookmarks || [];
    let combinedBookmarks = cloudBookmarks;
    if (localBookmarks.length > 0) {
      const existingIds = new Set(cloudBookmarks.map((b) => b.id));
      const missingLocal = localBookmarks.filter((b) => !existingIds.has(b.id));
      if (missingLocal.length > 0) {
        combinedBookmarks = [...cloudBookmarks, ...missingLocal];
        shouldPushToCloud = true;
      }
    }

    const cloudTime = Date.parse(cloudCh.lastUpdated || '') || 0;
    const localTime = Date.parse(localCh.lastUpdated || '') || 0;

    if (localTime > cloudTime && localTime > 0) {
      shouldPushToCloud = true;
      return {
        ...localCh,
        bookmarks: combinedBookmarks,
      };
    }

    const preservedNotes =
      !cloudCh.theoryNotes && localCh.theoryNotes ? localCh.theoryNotes : cloudCh.theoryNotes;
    if (preservedNotes !== cloudCh.theoryNotes) {
      shouldPushToCloud = true;
    }

    return {
      ...cloudCh,
      bookmarks: combinedBookmarks,
      theoryNotes: preservedNotes,
    };
  });

  // Reconcile practice sessions, mock tests, and error logs when offline edits occurred
  let practiceSessions: PracticeSession[] = cloudState.practiceSessions || [];
  let mockTests: MockTest[] = cloudState.mockTests || [];
  let errorLogs: ErrorLogEntry[] = cloudState.errorLogs || [];

  if (outbox.pendingSync) {
    const pracRes = unionByIdWithTombstones(
      localState.practiceSessions || [],
      cloudState.practiceSessions || [],
      outbox.deletedPracticeIds,
      true,
      (s) => s.createdAt || s.date || ''
    );
    practiceSessions = pracRes.merged;
    if (pracRes.localChangedCloud) shouldPushToCloud = true;

    const mockRes = unionByIdWithTombstones(
      localState.mockTests || [],
      cloudState.mockTests || [],
      outbox.deletedMockIds,
      true,
      (m) => m.createdAt || m.date || ''
    );
    mockTests = mockRes.merged;
    if (mockRes.localChangedCloud) shouldPushToCloud = true;

    const errRes = unionByIdWithTombstones(
      localState.errorLogs || [],
      cloudState.errorLogs || [],
      outbox.deletedErrorIds,
      true,
      (e) => e.loggedAt || ''
    );
    errorLogs = errRes.merged;
    if (errRes.localChangedCloud) shouldPushToCloud = true;
  }

  const useLocalSettings = Boolean(outbox.settingsUpdatedAt);
  if (useLocalSettings) shouldPushToCloud = true;

  const mergedState: AppState = {
    chapters,
    practiceSessions,
    mockTests,
    errorLogs,
    targetExamYear: useLocalSettings
      ? localState.targetExamYear || 2026
      : cloudState.targetExamYear || 2026,
    dailyGoalQuestions: useLocalSettings
      ? localState.dailyGoalQuestions || 40
      : cloudState.dailyGoalQuestions || 40,
    activeChapterIdForStudyRoom: useLocalSettings
      ? localState.activeChapterIdForStudyRoom || 'phy-02'
      : cloudState.activeChapterIdForStudyRoom || localState.activeChapterIdForStudyRoom || 'phy-02',
  };

  return { mergedState, shouldPushToCloud };
}
