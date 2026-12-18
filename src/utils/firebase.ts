import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  enableNetwork,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { AppState } from '../types/jee';
import { safeJsonStringify, getUtf8ByteSize } from './calculations';
import { AgentApiConfig, buildAgentStatusSnapshot, generateAgentApiToken } from './agentFeed';

export const FIRESTORE_DOC_BYTE_LIMIT = 1048576; // 1 MiB
export const FIRESTORE_SAFE_BYTE_THRESHOLD = 950000; // ~950 KB safety cap

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Estimates serialized UTF-8 byte size of the Firestore progress payload
 */
export function estimateStatePayloadBytes(state: AppState): number {
  const serialized = safeJsonStringify({
    chapters: state.chapters || [],
    practiceSessions: state.practiceSessions || [],
    mockTests: state.mockTests || [],
    errorLogs: state.errorLogs || [],
    targetExamYear: state.targetExamYear || 2026,
    dailyGoalQuestions: state.dailyGoalQuestions || 40,
    activeChapterIdForStudyRoom: state.activeChapterIdForStudyRoom || 'phy-02',
  });
  return getUtf8ByteSize(serialized);
}

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Suppress benign connection timeout warning messages in preview/offline environments
setLogLevel('error');

// Initialize Firebase Auth
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Initialize Firestore with configured databaseId + persistent offline local cache
const firestoreDbId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        experimentalAutoDetectLongPolling: true,
      },
      firestoreDbId
    );
  } catch (_err) {
    try {
      return initializeFirestore(
        app,
        { experimentalAutoDetectLongPolling: true },
        firestoreDbId
      );
    } catch (_innerErr) {
      return firestoreDbId ? getFirestore(app, firestoreDbId) : getFirestore(app);
    }
  }
})();

// Reconnect automatically when the browser comes online
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    try {
      enableNetwork(db).catch(() => {});
    } catch (_) {}
  });
}

let bootConnectionChecked = false;

/**
 * Validates connection to Firestore at boot time safely
 */
export async function validateFirestoreConnection(): Promise<boolean> {
  if (!db) return false;
  if (!bootConnectionChecked) {
    bootConnectionChecked = true;
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }
  return true;
}

/**
 * Sign in using Google OAuth popup
 */
export async function signInWithGoogle(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;

    // Record user profile document without overwriting immutable createdAt on repeat sign-ins
    try {
      const userRef = doc(db, 'users', user.uid);
      const existingSnap = await getDoc(userRef);
      const now = new Date().toISOString();
      const profileUpdate: Record<string, string> = {
        uid: user.uid,
        email: (user.email || '').slice(0, 320),
        displayName: (user.displayName || 'JEE Aspirant').slice(0, 200),
        photoURL: (user.photoURL || '').slice(0, 2048),
        lastSyncedAt: now,
      };
      if (!existingSnap.exists()) {
        profileUpdate.createdAt = user.metadata.creationTime || now;
      }
      await setDoc(userRef, profileUpdate, { merge: true });
    } catch (profileErr) {
      console.warn('Could not save user profile record:', profileErr);
    }

    return user;
  } catch (err: any) {
    if (
      err?.code === 'auth/popup-closed-by-user' ||
      err?.code === 'auth/cancelled-popup-request' ||
      err?.code === 'auth/user-cancelled'
    ) {
      return null;
    }
    console.error('Google Sign-In failed:', err);
    throw err;
  }
}

/**
 * Sign out current user
 */
export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

/**
 * Save user JEE state to Cloud Firestore
 */
export async function saveProgressToCloud(
  user: User,
  state: AppState
): Promise<{ syncedAt: string; queuedOffline: boolean }> {
  if (!user || !user.uid) throw new Error('User must be signed in to save progress to cloud.');
  if (user.emailVerified === false) {
    throw new Error('Your account email must be verified before saving to Cloud Firestore.');
  }

  const path = `users/${user.uid}/progress/state`;
  const progressRef = doc(db, 'users', user.uid, 'progress', 'state');
  const now = new Date().toISOString();

  const payload = {
    uid: user.uid,
    chapters: safeJsonStringify(state.chapters),
    practiceSessions: safeJsonStringify(state.practiceSessions || []),
    mockTests: safeJsonStringify(state.mockTests || []),
    errorLogs: safeJsonStringify(state.errorLogs || []),
    targetExamYear: Math.min(2040, Math.max(2020, Math.round(state.targetExamYear || 2026))),
    dailyGoalQuestions: Math.min(500, Math.max(1, Math.round(state.dailyGoalQuestions || 40))),
    activeChapterIdForStudyRoom: (state.activeChapterIdForStudyRoom || 'phy-02').slice(0, 64),
    lastSyncedAt: now,
  };

  const payloadBytes =
    getUtf8ByteSize(payload.chapters) +
    getUtf8ByteSize(payload.practiceSessions) +
    getUtf8ByteSize(payload.mockTests) +
    getUtf8ByteSize(payload.errorLogs) +
    256;

  if (payloadBytes >= FIRESTORE_DOC_BYTE_LIMIT) {
    throw new Error('Cloud sync limit (1 MB) reached. Export a JSON backup and trim old notes/logs.');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { syncedAt: now, queuedOffline: true };
  }

  try {
    await setDoc(progressRef, payload, { merge: true });

    try {
      const userRef = doc(db, 'users', user.uid);
      await setDoc(userRef, { uid: user.uid, lastSyncedAt: now }, { merge: true });
    } catch (_) {}

    return { syncedAt: now, queuedOffline: false };
  } catch (err: any) {
    const isOffline =
      err?.code === 'unavailable' ||
      err?.message?.includes('offline') ||
      err?.message?.includes('Could not reach Cloud');

    if (isOffline) {
      return { syncedAt: now, queuedOffline: true };
    }
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

/**
 * Load user JEE state from Cloud Firestore with retries and graceful offline fallback
 */
export async function loadProgressFromCloud(user: User, retries = 1): Promise<AppState | null> {
  if (!user || !user.uid) return null;
  const path = `users/${user.uid}/progress/state`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const progressRef = doc(db, 'users', user.uid, 'progress', 'state');

      const snap = await Promise.race([
        getDoc(progressRef),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('unavailable: timeout reaching cloud backend')), 5000)
        ),
      ]);

      if (!snap.exists()) {
        return null;
      }

      const data = snap.data();
      if (!data) return null;

      const parsedChapters = data.chapters ? JSON.parse(data.chapters) : [];
      const parsedSessions = data.practiceSessions ? JSON.parse(data.practiceSessions) : [];
      const parsedMocks = data.mockTests ? JSON.parse(data.mockTests) : [];
      const parsedErrors = data.errorLogs ? JSON.parse(data.errorLogs) : [];

      return {
        chapters: parsedChapters,
        practiceSessions: parsedSessions,
        mockTests: parsedMocks,
        errorLogs: parsedErrors,
        targetExamYear: data.targetExamYear || 2026,
        dailyGoalQuestions: data.dailyGoalQuestions || 40,
        activeChapterIdForStudyRoom: data.activeChapterIdForStudyRoom || 'phy-02',
      };
    } catch (err: any) {
      if (err?.code === 'permission-denied') {
        handleFirestoreError(err, OperationType.GET, path);
      }

      const isOfflineOrUnavailable =
        err?.code === 'unavailable' ||
        err?.message?.includes('offline') ||
        err?.message?.includes('Could not reach Cloud Firestore') ||
        err?.message?.includes('network');

      if (isOfflineOrUnavailable && attempt < retries) {
        await new Promise((res) => setTimeout(res, 1000));
        continue;
      }

      if (isOfflineOrUnavailable) {
        return null;
      }

      console.error('Failed to load progress from cloud:', err);
      throw err;
    }
  }

  return null;
}

/**
 * Load signed-in user's private AI Agent API configuration
 */
export async function loadAgentApiConfig(user: User): Promise<AgentApiConfig | null> {
  if (!user || !user.uid) return null;
  const path = `users/${user.uid}/agentConfig/settings`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'agentConfig', 'settings'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      token: String(data.token),
      enabled: Boolean(data.enabled),
      includeNotes: Boolean(data.includeNotes),
      includeErrorLogs: Boolean(data.includeErrorLogs),
      createdAt: String(data.createdAt || new Date().toISOString()),
      lastPublishedAt: data.lastPublishedAt ? String(data.lastPublishedAt) : undefined,
    };
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.GET, path);
    }
    if (err?.code === 'unavailable' || err?.message?.includes('offline')) {
      return null;
    }
    throw err;
  }
}

/**
 * Publish or refresh the user's pre-computed Agent status snapshot feed in Firestore
 */
export async function publishAgentFeed(
  user: User,
  config: AgentApiConfig,
  state: AppState
): Promise<string> {
  if (!user || !user.uid) throw new Error('Sign in required to publish Agent API feed.');
  if (user.emailVerified === false) {
    throw new Error('Verified email required to publish Agent API feed.');
  }
  const now = new Date().toISOString();
  const payloadJson = buildAgentStatusSnapshot(state, {
    includeNotes: config.includeNotes,
    includeErrorLogs: config.includeErrorLogs,
  });

  const feedPath = `agentFeeds/${config.token}`;
  try {
    await setDoc(doc(db, 'agentFeeds', config.token), {
      ownerUid: user.uid,
      enabled: config.enabled,
      schemaVersion: '1.0',
      payloadJson,
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, feedPath);
    }
    throw err;
  }

  const configPath = `users/${user.uid}/agentConfig/settings`;
  try {
    await setDoc(doc(db, 'users', user.uid, 'agentConfig', 'settings'), {
      uid: user.uid,
      token: config.token,
      enabled: config.enabled,
      includeNotes: config.includeNotes,
      includeErrorLogs: config.includeErrorLogs,
      createdAt: config.createdAt,
      lastPublishedAt: now,
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, configPath);
    }
    throw err;
  }

  return now;
}

/**
 * Generate or rotate the user's Agent API token, deleting the prior feed document
 */
export async function createOrRotateAgentApiToken(
  user: User,
  previousToken: string | null,
  prefs: { enabled: boolean; includeNotes: boolean; includeErrorLogs: boolean },
  state: AppState
): Promise<AgentApiConfig> {
  if (!user || !user.uid) throw new Error('Sign in required to generate an Agent API key.');

  if (previousToken) {
    try {
      await deleteDoc(doc(db, 'agentFeeds', previousToken));
    } catch (_) {
      // Ignore if previous token feed already deleted
    }
  }

  const now = new Date().toISOString();
  const nextConfig: AgentApiConfig = {
    token: generateAgentApiToken(),
    enabled: prefs.enabled,
    includeNotes: prefs.includeNotes,
    includeErrorLogs: prefs.includeErrorLogs,
    createdAt: now,
    lastPublishedAt: now,
  };

  await publishAgentFeed(user, nextConfig, state);
  return nextConfig;
}

/**
 * Permanently revoke and delete the user's Agent API key and feed
 */
export async function revokeAgentApiToken(user: User, token: string): Promise<void> {
  if (!user || !user.uid) return;
  try {
    if (token) {
      await deleteDoc(doc(db, 'agentFeeds', token));
    }
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, `agentFeeds/${token}`);
    }
  }

  const configPath = `users/${user.uid}/agentConfig/settings`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'agentConfig', 'settings'));
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, configPath);
    }
    throw err;
  }
}

/**
 * Auth state listener
 */
export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}
