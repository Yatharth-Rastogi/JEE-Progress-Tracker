import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard, BookOpen, Play, Edit3, Trophy,
  Settings as SettingsIcon, Sparkles, PlusCircle
} from 'lucide-react';
import { User } from 'firebase/auth';
import { AppState, Chapter, PracticeSession, MockTest, ErrorLogEntry } from './types/jee';
import { MASTER_SYLLABUS, INITIAL_APP_STATE, getSampleDemonstrationData, mergeLoadedChaptersWithMaster } from './data/syllabus';
import { calculateMasteryPercent, safeJsonStringify } from './utils/calculations';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  saveProgressToCloud,
  loadProgressFromCloud,
  loadAgentApiConfig,
  publishAgentFeed,
  subscribeToAuth,
  validateFirestoreConnection,
} from './utils/firebase';
import type { AgentApiConfig } from './utils/agentFeed';
import {
  EMPTY_SYNC_OUTBOX,
  SyncOutboxState,
  loadSyncOutbox,
  saveSyncOutbox,
  persistAppStateSnapshot,
  loadAppStateBackupFromIdb,
  loadSyncOutboxFromIdb,
  reconcileOfflineAndCloudState,
} from './utils/offlineSyncQueue';
import { useOnlineStatus } from './hooks/useOnlineStatus';

// Components
import { Dashboard } from './components/Dashboard';
import { MasterChapterTracker } from './components/MasterChapterTracker';
import { YouTubeTracker } from './components/YouTubeTracker';
import { PracticeView } from './components/PracticeView';
import { PracticeLoggerModal } from './components/PracticeLoggerModal';
import { MockTestsAndErrorLog } from './components/MockTestsAndErrorLog';
import { SettingsAndBackup } from './components/SettingsAndBackup';
import { AuthSyncHeader } from './components/AuthSyncHeader';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const STORAGE_KEY = 'jee_mastery_tracker_state_v2';
const LAST_UID_STORAGE_KEY = 'jee_mastery_last_uid_v1';

export default function App() {
  const isOnline = useOnlineStatus();

  // User Authentication & Cloud Sync State
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudNotification, setCloudNotification] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<SyncOutboxState>(() => loadSyncOutbox());
  const [agentConfig, setAgentConfig] = useState<AgentApiConfig | null>(null);

  const hasReconciledCloudRef = useRef(false);
  const isDirtyRef = useRef(outbox.pendingSync);
  const debounceTimerRef = useRef<number | null>(null);
  const lastFocusSyncAtRef = useRef<number>(0);
  const bootedWithoutLocalStorageRef = useRef<boolean>(false);
  const userMutatedLocallyRef = useRef<boolean>(false);

  // Load state from localStorage or initialize with sample/default
  const [appState, setAppState] = useState<AppState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as AppState;
        if (parsed.chapters && Array.isArray(parsed.chapters) && parsed.chapters.length > 0) {
          const mergedChapters = mergeLoadedChaptersWithMaster(parsed.chapters);
          return {
            ...parsed,
            chapters: mergedChapters,
            practiceSessions: parsed.practiceSessions || [],
            mockTests: parsed.mockTests || [],
            errorLogs: parsed.errorLogs || [],
            activeChapterIdForStudyRoom: parsed.activeChapterIdForStudyRoom || 'phy-02',
          };
        }
      }
    } catch (e: any) {
      console.warn('Failed to load saved state from localStorage:', e?.message || String(e));
    }
    bootedWithoutLocalStorageRef.current = true;
    return getSampleDemonstrationData();
  });

  // Always-fresh refs to prevent stale closures in auth/visibility/online listeners
  const appStateRef = useRef<AppState>(appState);
  appStateRef.current = appState;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const outboxRef = useRef<SyncOutboxState>(outbox);
  outboxRef.current = outbox;
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;
  const agentConfigRef = useRef<AgentApiConfig | null>(agentConfig);
  agentConfigRef.current = agentConfig;

  // Current Active Tab: 0 = Dashboard, 1 = Master Tracker, 2 = YouTube Study Room, 3 = Practice, 4 = Mocks & Error, 5 = Settings
  const [activeTab, setActiveTab] = useState<number>(() => {
    try {
      const savedTab = sessionStorage.getItem('jee_active_tab_v1');
      const parsed = savedTab !== null ? Number(savedTab) : 0;
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 5) return parsed;
    } catch {}
    return 0;
  });

  // Quick Log Modal State (also restores open new-log modal if browser reloads the tab)
  const [isLogModalOpen, setIsLogModalOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('jee_practice_modal_open_v1') === '1';
    } catch {
      return false;
    }
  });
  const [modalTargetChapterId, setModalTargetChapterId] = useState<string | undefined>(undefined);
  const [editingPracticeSession, setEditingPracticeSession] = useState<PracticeSession | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem('jee_active_tab_v1', String(activeTab));
    } catch {}
  }, [activeTab]);

  useEffect(() => {
    try {
      if (isLogModalOpen && !editingPracticeSession) {
        sessionStorage.setItem('jee_practice_modal_open_v1', '1');
      } else {
        sessionStorage.removeItem('jee_practice_modal_open_v1');
      }
    } catch {}
  }, [isLogModalOpen, editingPracticeSession]);

  // Update persistent device outbox whenever a local mutation happens
  const markLocalMutation = (opts?: {
    deletedPracticeId?: string;
    deletedMockId?: string;
    deletedErrorId?: string;
    settingsChanged?: boolean;
  }) => {
    userMutatedLocallyRef.current = true;
    isDirtyRef.current = true;
    const now = new Date().toISOString();
    setOutbox((prev) => {
      const next: SyncOutboxState = {
        pendingSync: true,
        lastLocalMutationAt: now,
        deletedPracticeIds: opts?.deletedPracticeId
          ? Array.from(new Set([...prev.deletedPracticeIds, opts.deletedPracticeId]))
          : prev.deletedPracticeIds,
        deletedMockIds: opts?.deletedMockId
          ? Array.from(new Set([...prev.deletedMockIds, opts.deletedMockId]))
          : prev.deletedMockIds,
        deletedErrorIds: opts?.deletedErrorId
          ? Array.from(new Set([...prev.deletedErrorIds, opts.deletedErrorId]))
          : prev.deletedErrorIds,
        settingsUpdatedAt: opts?.settingsChanged ? now : prev.settingsUpdatedAt,
      };
      outboxRef.current = next;
      saveSyncOutbox(next);
      return next;
    });
  };

  const clearSyncOutbox = () => {
    isDirtyRef.current = false;
    const clean: SyncOutboxState = { ...EMPTY_SYNC_OUTBOX };
    outboxRef.current = clean;
    saveSyncOutbox(clean);
    setOutbox(clean);
  };

  // Recover IndexedDB state backup if localStorage was empty on boot
  useEffect(() => {
    if (!bootedWithoutLocalStorageRef.current) return;
    let cancelled = false;
    (async () => {
      const [idbState, idbOutbox] = await Promise.all([
        loadAppStateBackupFromIdb(),
        loadSyncOutboxFromIdb(),
      ]);
      if (cancelled || userMutatedLocallyRef.current) return;
      if (idbState && Array.isArray(idbState.chapters) && idbState.chapters.length > 0) {
        const mergedChapters = mergeLoadedChaptersWithMaster(idbState.chapters);
        setAppState({
          ...idbState,
          chapters: mergedChapters,
          practiceSessions: idbState.practiceSessions || [],
          mockTests: idbState.mockTests || [],
          errorLogs: idbState.errorLogs || [],
          activeChapterIdForStudyRoom: idbState.activeChapterIdForStudyRoom || 'phy-02',
        });
      }
      if (idbOutbox && idbOutbox.pendingSync) {
        outboxRef.current = idbOutbox;
        saveSyncOutbox(idbOutbox);
        setOutbox(idbOutbox);
        isDirtyRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh Agent API status feed silently in the background when active
  const syncAgentFeedIfActive = async (targetUser: User, stateToPublish: AppState) => {
    const cfg = agentConfigRef.current;
    if (!cfg || !isOnlineRef.current) return;
    try {
      const publishedAt = await publishAgentFeed(targetUser, cfg, stateToPublish);
      setAgentConfig((prev) => (prev && prev.token === cfg.token ? { ...prev, lastPublishedAt: publishedAt } : prev));
    } catch (err) {
      console.warn('Silent agent feed refresh skipped:', err);
    }
  };

  // Flush any pending debounced cloud save immediately
  const flushCloudSave = async (targetUser: User | null = userRef.current) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (!targetUser || !hasReconciledCloudRef.current || !isDirtyRef.current) return;
    if (!isOnlineRef.current) return;
    try {
      setIsSyncing(true);
      const res = await saveProgressToCloud(targetUser, appStateRef.current);
      if (!res.queuedOffline) {
        clearSyncOutbox();
        setLastSyncedAt(res.syncedAt);
        setSyncError(null);
        await syncAgentFeedIfActive(targetUser, appStateRef.current);
      }
    } catch (err: any) {
      console.warn('Flush cloud sync failed:', err);
      setSyncError(err?.message || 'Cloud sync failed');
    } finally {
      setIsSyncing(false);
    }
  };

  // Restore & smart-reconcile user data from Cloud Firestore
  const restoreUserDataFromCloud = async (
    firebaseUser: User,
    options?: { silent?: boolean; showReconnectedBanner?: boolean }
  ) => {
    if (!isOnlineRef.current) {
      return;
    }
    try {
      setIsSyncing(true);
      const cloudData = await loadProgressFromCloud(firebaseUser);
      let previousOwnerUid: string | null = null;
      try {
        previousOwnerUid = localStorage.getItem(LAST_UID_STORAGE_KEY);
      } catch {}
      const isAccountSwitch = Boolean(previousOwnerUid && previousOwnerUid !== firebaseUser.uid);

      const latestLocal = isAccountSwitch
        ? {
            ...INITIAL_APP_STATE,
            chapters: JSON.parse(JSON.stringify(MASTER_SYLLABUS)),
          }
        : appStateRef.current;
      const currentOutbox = isAccountSwitch ? { ...EMPTY_SYNC_OUTBOX } : outboxRef.current;

      if (isAccountSwitch) {
        clearSyncOutbox();
      }
      try {
        localStorage.setItem(LAST_UID_STORAGE_KEY, firebaseUser.uid);
      } catch {}

      if (cloudData && cloudData.chapters && cloudData.chapters.length > 0) {
        const { mergedState, shouldPushToCloud } = reconcileOfflineAndCloudState(
          latestLocal,
          cloudData,
          currentOutbox
        );

        setAppState(mergedState);
        hasReconciledCloudRef.current = true;

        if (shouldPushToCloud) {
          const res = await saveProgressToCloud(firebaseUser, mergedState);
          if (!res.queuedOffline) {
            clearSyncOutbox();
            setLastSyncedAt(res.syncedAt);
            setSyncError(null);
            if (options?.showReconnectedBanner) {
              setCloudNotification('Back online — your offline edits were merged and synced to Google Cloud.');
            }
            await syncAgentFeedIfActive(firebaseUser, mergedState);
          }
        } else {
          clearSyncOutbox();
          setLastSyncedAt(new Date().toISOString());
          setSyncError(null);
        }

        if (!options?.silent && !options?.showReconnectedBanner) {
          setCloudNotification(
            `Welcome back, ${firebaseUser.displayName || 'Aspirant'}! Your progress was automatically restored from Google Cloud.`
          );
        }
      } else {
        // First-time cloud sync (or cloud had no doc): push local data up
        if (isAccountSwitch) {
          setAppState(latestLocal);
        }
        const res = await saveProgressToCloud(firebaseUser, latestLocal);
        hasReconciledCloudRef.current = true;
        if (!res.queuedOffline) {
          clearSyncOutbox();
          setLastSyncedAt(res.syncedAt);
          setSyncError(null);
          if (!options?.silent) {
            setCloudNotification(
              options?.showReconnectedBanner
                ? 'Back online — your offline edits were saved to Google Cloud.'
                : 'Cloud sync connected! All changes will now be automatically saved to Google Cloud.'
            );
          }
          await syncAgentFeedIfActive(firebaseUser, latestLocal);
        }
      }

      // Load any saved Agent API configuration for this account
      try {
        const loadedAgentCfg = await loadAgentApiConfig(firebaseUser);
        setAgentConfig(loadedAgentCfg);
        if (loadedAgentCfg && isOnlineRef.current) {
          const publishedAt = await publishAgentFeed(firebaseUser, loadedAgentCfg, appStateRef.current);
          setAgentConfig((prev) => (prev ? { ...prev, lastPublishedAt: publishedAt } : prev));
        }
      } catch (cfgErr) {
        console.warn('Could not load Agent API config:', cfgErr);
      }
    } catch (err: any) {
      console.info('Auto cloud restore note:', err?.message || err);
      const isOffline =
        !isOnlineRef.current ||
        err?.message?.includes('offline') ||
        err?.code === 'unavailable' ||
        err?.message?.includes('unavailable') ||
        err?.message?.includes('Could not reach Cloud Firestore');
      if (!isOffline) {
        setSyncError(err?.message || 'Sync failed');
      }
    } finally {
      setIsSyncing(false);
      lastFocusSyncAtRef.current = Date.now();
    }
  };

  // Subscribe to Firebase Auth and automatically restore/reconcile data upon sign-in/reload
  useEffect(() => {
    validateFirestoreConnection();
    const unsubscribe = subscribeToAuth(async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser && !hasReconciledCloudRef.current && isOnlineRef.current) {
        await restoreUserDataFromCloud(firebaseUser, {
          showReconnectedBanner: outboxRef.current.pendingSync,
        });
      }
    });

    return () => unsubscribe();
  }, []);

  // Automatically reconcile & flush offline queue when internet connectivity returns
  useEffect(() => {
    if (!authReady || !isOnline || !user) return;
    if (!hasReconciledCloudRef.current) {
      void restoreUserDataFromCloud(user, {
        silent: !outboxRef.current.pendingSync,
        showReconnectedBanner: outboxRef.current.pendingSync,
      });
    } else if (outboxRef.current.pendingSync) {
      void restoreUserDataFromCloud(user, {
        silent: true,
        showReconnectedBanner: true,
      });
    }
  }, [authReady, isOnline, user]);

  // Persist appState immediately to localStorage + IndexedDB on every change
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, safeJsonStringify(appState));
    } catch (e: any) {
      console.warn('Failed to save state to localStorage:', e?.message || String(e));
    }
    persistAppStateSnapshot(appState);
  }, [appState]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        try {
          localStorage.setItem(STORAGE_KEY, safeJsonStringify(appStateRef.current));
          persistAppStateSnapshot(appStateRef.current);
          if (userRef.current && isDirtyRef.current && hasReconciledCloudRef.current && isOnlineRef.current) {
            void flushCloudSave(userRef.current);
          }
        } catch {}
      } else if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (
          isOnlineRef.current &&
          userRef.current &&
          hasReconciledCloudRef.current &&
          !isDirtyRef.current &&
          now - lastFocusSyncAtRef.current > 30000
        ) {
          void restoreUserDataFromCloud(userRef.current, { silent: true });
        }
      }
    };

    const handleBeforeUnload = () => {
      try {
        localStorage.setItem(STORAGE_KEY, safeJsonStringify(appStateRef.current));
        persistAppStateSnapshot(appStateRef.current);
        if (userRef.current && isDirtyRef.current && hasReconciledCloudRef.current && isOnlineRef.current) {
          void saveProgressToCloud(userRef.current, appStateRef.current).catch(() => {});
        }
      } catch {}
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Debounced auto-sync to Cloud Firestore when online & signed in
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (!user || !hasReconciledCloudRef.current) return;
    if (!isOnline) {
      // Offline: progress is already persisted on-device and in outbox; wait for reconnect
      return;
    }

    isDirtyRef.current = true;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(async () => {
      debounceTimerRef.current = null;
      if (!isOnlineRef.current) return;
      try {
        setIsSyncing(true);
        const res = await saveProgressToCloud(user, appStateRef.current);
        if (!res.queuedOffline) {
          clearSyncOutbox();
          setLastSyncedAt(res.syncedAt);
          setSyncError(null);
          await syncAgentFeedIfActive(user, appStateRef.current);
        }
      } catch (err: any) {
        console.warn('Auto cloud sync failed:', err);
        setSyncError(err?.message || 'Auto sync failed');
      } finally {
        setIsSyncing(false);
      }
    }, 600);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [appState, user, isOnline]);

  // Handlers for Cloud Auth & Manual Sync
  const handleSignIn = async () => {
    try {
      setIsSyncing(true);
      const loggedInUser = await signInWithGoogle();
      if (loggedInUser) {
        setUser(loggedInUser);
        hasReconciledCloudRef.current = false;
        await restoreUserDataFromCloud(loggedInUser, {
          showReconnectedBanner: outboxRef.current.pendingSync,
        });
      }
    } catch (err: any) {
      if (
        err?.code !== 'auth/popup-closed-by-user' &&
        err?.code !== 'auth/cancelled-popup-request'
      ) {
        setSyncError(err?.message || 'Sign in failed');
        throw err;
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSignOut = async () => {
    await flushCloudSave(user);
    await signOutUser();
    setUser(null);
    setAgentConfig(null);
    hasReconciledCloudRef.current = false;
    isDirtyRef.current = false;
    setCloudNotification('Signed out of Google account. Local progress remains safe on this device.');
  };

  const handleManualSync = async () => {
    if (!user || !isOnline) return;
    await restoreUserDataFromCloud(user, {
      silent: true,
      showReconnectedBanner: outboxRef.current.pendingSync,
    });
  };

  // Update a single chapter's properties
  const handleUpdateChapter = (chapterId: string, updates: Partial<Chapter>) => {
    markLocalMutation();
    setAppState((prev) => {
      const updatedChapters = prev.chapters.map((ch) => {
        if (ch.id === chapterId) {
          return { ...ch, ...updates, lastUpdated: new Date().toISOString() };
        }
        return ch;
      });
      return { ...prev, chapters: updatedChapters };
    });
  };

  // Open Study Room for specific chapter
  const handleOpenStudyRoom = (chapterId: string) => {
    markLocalMutation({ settingsChanged: true });
    setAppState((prev) => ({ ...prev, activeChapterIdForStudyRoom: chapterId }));
    setActiveTab(2);
  };

  // Open Quick Log Modal
  const handleOpenQuickLogModal = (chapterId?: string) => {
    setEditingPracticeSession(null);
    setModalTargetChapterId(chapterId);
    setIsLogModalOpen(true);
  };

  // Open Edit Practice Session Modal
  const handleOpenEditPracticeSession = (session: PracticeSession) => {
    setModalTargetChapterId(session.chapterId);
    setEditingPracticeSession(session);
    setIsLogModalOpen(true);
  };

  // Save new or edited Practice Session and keep cumulative chapter stats accurate
  const handleSavePracticeSession = (
    sessionData: Omit<PracticeSession, 'id' | 'createdAt'>,
    existingId?: string
  ) => {
    markLocalMutation();
    setAppState((prev) => {
      const oldSession = existingId
        ? prev.practiceSessions.find((s) => s.id === existingId)
        : undefined;

      const updatedChapters = prev.chapters.map((ch) => {
        let nextCh = ch;

        // Roll back old session contribution if editing
        if (oldSession && nextCh.id === oldSession.chapterId) {
          if (oldSession.type === 'PYQ Practice') {
            nextCh = {
              ...nextCh,
              pyqAttempted: Math.max(0, (nextCh.pyqAttempted || 0) - oldSession.attempted),
              pyqCorrect: Math.max(0, (nextCh.pyqCorrect || 0) - oldSession.correct),
              genuineSolves: Math.max(0, (nextCh.genuineSolves || 0) - oldSession.genuineSolves),
              guessAttempts: Math.max(
                0,
                (nextCh.guessAttempts || 0) - (oldSession.guessCorrect + oldSession.guessWrong)
              ),
              guessCorrect: Math.max(0, (nextCh.guessCorrect || 0) - oldSession.guessCorrect),
              guessWrong: Math.max(0, (nextCh.guessWrong || 0) - oldSession.guessWrong),
            };
          } else {
            nextCh = {
              ...nextCh,
              basicAttempted: Math.max(0, (nextCh.basicAttempted || 0) - oldSession.attempted),
              basicCorrect: Math.max(0, (nextCh.basicCorrect || 0) - oldSession.correct),
            };
          }
        }

        // Apply new/updated session contribution
        if (nextCh.id === sessionData.chapterId) {
          if (sessionData.type === 'PYQ Practice') {
            nextCh = {
              ...nextCh,
              pyqAttempted: (nextCh.pyqAttempted || 0) + sessionData.attempted,
              pyqCorrect: (nextCh.pyqCorrect || 0) + sessionData.correct,
              genuineSolves: (nextCh.genuineSolves || 0) + sessionData.genuineSolves,
              guessAttempts:
                (nextCh.guessAttempts || 0) + (sessionData.guessCorrect + sessionData.guessWrong),
              guessCorrect: (nextCh.guessCorrect || 0) + sessionData.guessCorrect,
              guessWrong: (nextCh.guessWrong || 0) + sessionData.guessWrong,
              lastUpdated: new Date().toISOString(),
            };
          } else {
            nextCh = {
              ...nextCh,
              basicAttempted: (nextCh.basicAttempted || 0) + sessionData.attempted,
              basicCorrect: (nextCh.basicCorrect || 0) + sessionData.correct,
              lastUpdated: new Date().toISOString(),
            };
          }
        }

        return nextCh;
      });

      if (oldSession && existingId) {
        const updatedSession: PracticeSession = {
          ...sessionData,
          id: oldSession.id,
          createdAt: oldSession.createdAt,
        };
        return {
          ...prev,
          chapters: updatedChapters,
          practiceSessions: prev.practiceSessions.map((s) =>
            s.id === existingId ? updatedSession : s
          ),
        };
      }

      const newSession: PracticeSession = {
        ...sessionData,
        id: 'session-' + Date.now(),
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        chapters: updatedChapters,
        practiceSessions: [newSession, ...prev.practiceSessions],
      };
    });
  };

  // Delete Practice Session with rollback
  const handleDeletePracticeSession = (sessionId: string) => {
    markLocalMutation({ deletedPracticeId: sessionId });
    setAppState((prev) => {
      const targetSession = prev.practiceSessions.find((s) => s.id === sessionId);
      if (!targetSession) return prev;

      const updatedChapters = prev.chapters.map((ch) => {
        if (ch.id === targetSession.chapterId) {
          if (targetSession.type === 'PYQ Practice') {
            return {
              ...ch,
              pyqAttempted: Math.max(0, (ch.pyqAttempted || 0) - targetSession.attempted),
              pyqCorrect: Math.max(0, (ch.pyqCorrect || 0) - targetSession.correct),
              genuineSolves: Math.max(0, (ch.genuineSolves || 0) - targetSession.genuineSolves),
              guessAttempts: Math.max(0, (ch.guessAttempts || 0) - (targetSession.guessCorrect + targetSession.guessWrong)),
              guessCorrect: Math.max(0, (ch.guessCorrect || 0) - targetSession.guessCorrect),
              guessWrong: Math.max(0, (ch.guessWrong || 0) - targetSession.guessWrong),
              lastUpdated: new Date().toISOString(),
            };
          } else {
            return {
              ...ch,
              basicAttempted: Math.max(0, (ch.basicAttempted || 0) - targetSession.attempted),
              basicCorrect: Math.max(0, (ch.basicCorrect || 0) - targetSession.correct),
              lastUpdated: new Date().toISOString(),
            };
          }
        }
        return ch;
      });

      return {
        ...prev,
        chapters: updatedChapters,
        practiceSessions: prev.practiceSessions.filter((s) => s.id !== sessionId),
      };
    });
  };

  // Add Mock Test
  const handleAddMockTest = (mockData: Omit<MockTest, 'id' | 'createdAt'>) => {
    const newTest: MockTest = {
      ...mockData,
      id: 'mock-' + Date.now(),
      createdAt: new Date().toISOString(),
    };

    markLocalMutation();
    setAppState((prev) => ({
      ...prev,
      mockTests: [newTest, ...prev.mockTests],
    }));
  };

  // Update Mock Test
  const handleUpdateMockTest = (testId: string, mockData: Omit<MockTest, 'id' | 'createdAt'>) => {
    markLocalMutation();
    setAppState((prev) => ({
      ...prev,
      mockTests: prev.mockTests.map((m) =>
        m.id === testId ? { ...mockData, id: m.id, createdAt: m.createdAt } : m
      ),
    }));
  };

  // Delete Mock Test
  const handleDeleteMockTest = (testId: string) => {
    markLocalMutation({ deletedMockId: testId });
    setAppState((prev) => ({
      ...prev,
      mockTests: prev.mockTests.filter((m) => m.id !== testId),
    }));
  };

  // Add Error Log Entry
  const handleAddErrorLog = (errorData: Omit<ErrorLogEntry, 'id' | 'loggedAt'>) => {
    const newEntry: ErrorLogEntry = {
      ...errorData,
      id: 'err-' + Date.now(),
      loggedAt: new Date().toISOString(),
    };

    markLocalMutation();
    setAppState((prev) => ({
      ...prev,
      errorLogs: [newEntry, ...prev.errorLogs],
    }));
  };

  // Toggle Error Resolved
  const handleToggleErrorResolved = (entryId: string) => {
    markLocalMutation();
    setAppState((prev) => ({
      ...prev,
      errorLogs: prev.errorLogs.map((e) =>
        e.id === entryId ? { ...e, resolved: !e.resolved } : e
      ),
    }));
  };

  // Delete Error Log
  const handleDeleteErrorLog = (entryId: string) => {
    markLocalMutation({ deletedErrorId: entryId });
    setAppState((prev) => ({
      ...prev,
      errorLogs: prev.errorLogs.filter((e) => e.id !== entryId),
    }));
  };

  // Restore State from JSON
  const handleRestoreState = (newState: AppState) => {
    markLocalMutation({ settingsChanged: true });
    setAppState(newState);
  };

  // Load realistic sample data
  const handleLoadSampleData = () => {
    const sample = getSampleDemonstrationData();
    markLocalMutation({ settingsChanged: true });
    setAppState(sample);
  };

  // Reset all to fresh syllabus
  const handleResetData = () => {
    markLocalMutation({ settingsChanged: true });
    setAppState({
      ...INITIAL_APP_STATE,
      chapters: JSON.parse(JSON.stringify(MASTER_SYLLABUS)),
    });
  };

  // Overall syllabus mastery quick percentage
  const totalMasteryAverage = Math.round(
    appState.chapters.reduce((acc, c) => acc + calculateMasteryPercent(c), 0) /
      (appState.chapters.length || 1)
  );

  const tabs = [
    { name: 'Dashboard', shortName: 'Dashboard', icon: LayoutDashboard },
    { name: `Master Syllabus (${appState.chapters.length})`, shortName: `Syllabus (${appState.chapters.length})`, icon: BookOpen },
    { name: 'Study Room', shortName: 'Study Room', icon: Play },
    { name: 'Practice & PYQs', shortName: 'Practice', icon: Edit3 },
    { name: 'Mock Tests & Errors', shortName: 'Tests & Errors', icon: Trophy },
    { name: 'Settings & Backup', shortName: 'Settings', icon: SettingsIcon },
  ];

  return (
    <div className="min-h-screen bg-[#080c14] text-slate-100 flex flex-col antialiased selection:bg-cyan-500/20 selection:text-cyan-200">
      {/* Top Application Header */}
      <header className="sticky top-0 z-40 bg-[#080c14]/85 backdrop-blur-xl border-b border-white/[0.08] shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-15 sm:h-16 flex items-center justify-between gap-2">
          {/* Logo & Identity */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-cyan-400 via-sky-500 to-indigo-600 flex items-center justify-center shadow-md shadow-cyan-500/20 text-slate-950 font-black text-xs sm:text-sm tracking-tight shrink-0 ring-1 ring-white/20">
              JEE
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-bold text-sm sm:text-base tracking-tight text-white truncate">
                  Mastery Engine
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-mono hidden md:block truncate">
                {appState.chapters.length}-Chapter Precision Tracking • Offline &amp; Cloud Synced
              </p>
            </div>
          </div>

          {/* Quick Stats, PWA Install, Cloud Sync & Action Buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div className="hidden sm:flex items-center gap-2 bg-slate-900/80 border border-white/[0.08] px-2.5 py-1.5 rounded-xl text-xs font-mono tabular-nums">
              <span className="text-slate-400 text-[11px]">Mastery:</span>
              <span className="font-bold text-cyan-400">{totalMasteryAverage}%</span>
              <div className="w-10 sm:w-14 bg-slate-950 rounded-full h-1.5 overflow-hidden border border-white/5">
                <div
                  className="bg-gradient-to-r from-cyan-500 to-sky-400 h-full rounded-full transition-all duration-300"
                  style={{ width: `${totalMasteryAverage}%` }}
                />
              </div>
            </div>

            <PWAInstallButton compact />

            {/* Quick Log PYQ Button */}
            <button
              onClick={() => handleOpenQuickLogModal()}
              className="px-2.5 sm:px-3.5 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl shadow-sm hover:shadow-cyan-500/25 transition-all flex items-center gap-1.5 shrink-0 active:scale-95 whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5 stroke-[2.5]" />
              <span className="hidden sm:inline">Log PYQ</span>
              <span className="sm:hidden">Log</span>
            </button>

            {/* Google Account & Cloud Backup Component */}
            <AuthSyncHeader
              user={user}
              isSyncing={isSyncing}
              isOnline={isOnline}
              pendingSync={outbox.pendingSync}
              lastSyncedAt={lastSyncedAt}
              syncError={syncError}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onManualSync={handleManualSync}
            />
          </div>
        </div>

        {/* Tab Navigation Bar */}
        <div className="max-w-7xl mx-auto px-2 sm:px-6 lg:px-8 border-t border-white/[0.05] overflow-x-auto scrollbar-none">
          <nav className="flex space-x-1 sm:space-x-1.5 py-1.5 min-w-max" aria-label="Tabs">
            {tabs.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === idx;
              return (
                <button
                  key={tab.name}
                  onClick={() => setActiveTab(idx)}
                  className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg sm:rounded-xl transition-all duration-150 whitespace-nowrap ${
                    isActive
                      ? 'bg-white/[0.08] text-cyan-300 font-semibold shadow-inner border border-white/[0.08]'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-cyan-400' : 'text-slate-400'}`} />
                  <span className="hidden md:inline">{tab.name}</span>
                  <span className="md:hidden">{tab.shortName}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Live Connectivity & Offline Queue Indicator */}
      <OfflineIndicator isOnline={isOnline} pendingSync={outbox.pendingSync} />

      {/* Cloud Auto-Restore / Notification Banner */}
      {cloudNotification && (
        <div className="bg-gradient-to-r from-cyan-950/70 via-slate-900/90 to-cyan-950/70 border-b border-cyan-500/20 px-3 sm:px-4 py-2 shadow-sm">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs text-cyan-200">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="font-medium truncate">{cloudNotification}</span>
            </div>
            <button
              onClick={() => setCloudNotification(null)}
              className="text-slate-400 hover:text-white px-2 py-0.5 rounded-md hover:bg-white/10 transition-colors text-[11px] shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
        {/* Tab 0: Dashboard */}
        {activeTab === 0 && (
          <Dashboard
            chapters={appState.chapters}
            practiceSessions={appState.practiceSessions}
            mockTests={appState.mockTests}
            dailyGoalQuestions={appState.dailyGoalQuestions || 40}
            targetExamYear={appState.targetExamYear || 2026}
            onOpenStudyRoom={handleOpenStudyRoom}
            onOpenQuickLogModal={handleOpenQuickLogModal}
            onNavigateTab={setActiveTab}
            onUpdateChapter={handleUpdateChapter}
          />
        )}

        {/* Tab 1: Master Chapter Tracker */}
        {activeTab === 1 && (
          <MasterChapterTracker
            chapters={appState.chapters}
            onUpdateChapter={handleUpdateChapter}
            onOpenStudyRoom={handleOpenStudyRoom}
            onOpenQuickLogModal={handleOpenQuickLogModal}
          />
        )}

        {/* Tab 2: YouTube & Offline Video Study Room */}
        {activeTab === 2 && (
          <YouTubeTracker
            chapters={appState.chapters}
            activeChapterId={appState.activeChapterIdForStudyRoom || 'phy-02'}
            isOnline={isOnline}
            onSelectChapter={(id) => {
              markLocalMutation({ settingsChanged: true });
              setAppState((prev) => ({ ...prev, activeChapterIdForStudyRoom: id }));
            }}
            onUpdateChapter={handleUpdateChapter}
          />
        )}

        {/* Tab 3: Practice & PYQ Logger */}
        {activeTab === 3 && (
          <PracticeView
            practiceSessions={appState.practiceSessions}
            onOpenLogModal={() => handleOpenQuickLogModal()}
            onEditSession={handleOpenEditPracticeSession}
            onDeleteSession={handleDeletePracticeSession}
          />
        )}

        {/* Tab 4: Mock Tests & Error Log */}
        {activeTab === 4 && (
          <MockTestsAndErrorLog
            chapters={appState.chapters}
            mockTests={appState.mockTests}
            errorLogs={appState.errorLogs}
            onAddMockTest={handleAddMockTest}
            onUpdateMockTest={handleUpdateMockTest}
            onDeleteMockTest={handleDeleteMockTest}
            onAddErrorLog={handleAddErrorLog}
            onToggleErrorResolved={handleToggleErrorResolved}
            onDeleteErrorLog={handleDeleteErrorLog}
          />
        )}

        {/* Tab 5: Settings & Backup */}
        {activeTab === 5 && (
          <SettingsAndBackup
            appState={appState}
            onRestoreState={handleRestoreState}
            onLoadSampleData={handleLoadSampleData}
            onResetData={handleResetData}
            onUpdateDailyGoal={(goal) => {
              markLocalMutation({ settingsChanged: true });
              setAppState((prev) => ({ ...prev, dailyGoalQuestions: goal }));
            }}
            onUpdateTargetYear={(year) => {
              markLocalMutation({ settingsChanged: true });
              setAppState((prev) => ({ ...prev, targetExamYear: year }));
            }}
            user={user}
            isSyncing={isSyncing}
            isOnline={isOnline}
            pendingSync={outbox.pendingSync}
            lastSyncedAt={lastSyncedAt}
            onSignInWithGoogle={handleSignIn}
            onSignOut={handleSignOut}
            onManualSync={handleManualSync}
            onOpenStudyRoom={handleOpenStudyRoom}
            agentConfig={agentConfig}
            onUpdateAgentConfig={setAgentConfig}
          />
        )}
      </main>

      {/* Global Quick Practice Logger Modal */}
      <PracticeLoggerModal
        isOpen={isLogModalOpen}
        onClose={() => {
          setIsLogModalOpen(false);
          setEditingPracticeSession(null);
        }}
        chapters={appState.chapters}
        defaultChapterId={modalTargetChapterId}
        editingSession={editingPracticeSession}
        onSaveSession={handleSavePracticeSession}
      />

      {/* Minimalist Footer */}
      <footer className="border-t border-white/[0.06] bg-[#080c14]/90 py-5 text-center text-[11px] text-slate-500 font-mono">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <span>JEE Main &amp; Advanced Mastery Engine · Offline Video Vault &amp; Cloud Sync</span>
          <span className="text-slate-600 tabular-nums">Formula: 30% Theory + 30% Basic Acc + 40% PYQ Acc</span>
        </div>
      </footer>
    </div>
  );
}
