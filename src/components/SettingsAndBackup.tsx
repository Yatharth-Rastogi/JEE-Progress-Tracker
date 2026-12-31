import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Download, Upload, RefreshCw, Trash2, CheckCircle2, AlertCircle, 
  Settings, Shield, HardDrive, Target, Cloud, LogOut, ShieldCheck, Sparkles,
  WifiOff, Play, Film, Smartphone, Bot, Copy, Check, Eye, EyeOff, KeyRound, Pause, Terminal
} from 'lucide-react';
import { User } from 'firebase/auth';
import { AppState } from '../types/jee';
import { safeJsonStringify, sanitizeHttpUrl, stripUnsafeObjectKeys } from '../utils/calculations';
import { mergeLoadedChaptersWithMaster } from '../data/syllabus';
import {
  estimateStatePayloadBytes,
  FIRESTORE_DOC_BYTE_LIMIT,
  createOrRotateAgentApiToken,
  publishAgentFeed,
  revokeAgentApiToken,
} from '../utils/firebase';
import type { AgentApiConfig } from '../utils/agentFeed';
import {
  OfflineVideoMeta,
  listOfflineVideosMeta,
  deleteOfflineVideo,
  clearAllOfflineVideos,
  getStorageQuotaEstimate,
  formatBytes,
} from '../utils/offlineVideoVault';
import { PWAInstallButton } from './PWAInstallButton';
import firebaseConfig from '../../firebase-applet-config.json';

interface SettingsAndBackupProps {
  appState: AppState;
  onRestoreState: (newState: AppState) => void;
  onLoadSampleData: () => void;
  onResetData: () => void;
  onUpdateDailyGoal: (goal: number) => void;
  onUpdateTargetYear: (year: number) => void;
  user?: User | null;
  isSyncing?: boolean;
  isOnline?: boolean;
  pendingSync?: boolean;
  lastSyncedAt?: string | null;
  onSignInWithGoogle?: () => Promise<void>;
  onSignOut?: () => Promise<void>;
  onManualSync?: () => Promise<void>;
  onOpenStudyRoom?: (chapterId: string) => void;
  agentConfig?: AgentApiConfig | null;
  onUpdateAgentConfig?: (cfg: AgentApiConfig | null) => void;
}

export const SettingsAndBackup: React.FC<SettingsAndBackupProps> = ({
  appState,
  onRestoreState,
  onLoadSampleData,
  onResetData,
  onUpdateDailyGoal,
  onUpdateTargetYear,
  user,
  isSyncing,
  isOnline = true,
  pendingSync = false,
  lastSyncedAt,
  onSignInWithGoogle,
  onSignOut,
  onManualSync,
  onOpenStudyRoom,
  agentConfig = null,
  onUpdateAgentConfig,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showClearVaultConfirm, setShowClearVaultConfirm] = useState(false);
  const [isCloudActionLoading, setIsCloudActionLoading] = useState(false);
  const [offlineVideos, setOfflineVideos] = useState<OfflineVideoMeta[]>([]);
  const [storageEstimate, setStorageEstimate] = useState<{ usageBytes: number; quotaBytes: number } | null>(null);

  // Agent API controls state
  const [isAgentBusy, setIsAgentBusy] = useState(false);
  const [showTokenValue, setShowTokenValue] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
  const [testPreviewJson, setTestPreviewJson] = useState<string | null>(null);
  const [isTestingApi, setIsTestingApi] = useState(false);
  const [hasBackendProxy, setHasBackendProxy] = useState<boolean | null>(null);
  const [connectionMode, setConnectionMode] = useState<'direct' | 'proxy'>('direct');

  const notifyTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const refreshVaultStats = useCallback(async () => {
    const [list, est] = await Promise.all([
      listOfflineVideosMeta(),
      getStorageQuotaEstimate(),
    ]);
    setOfflineVideos(list);
    setStorageEstimate(est);
  }, []);

  useEffect(() => {
    void refreshVaultStats();
  }, [refreshVaultStats]);

  const totalVaultBytes = useMemo(
    () => offlineVideos.reduce((acc, item) => acc + (item.sizeBytes || 0), 0),
    [offlineVideos]
  );

  const chapterNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of appState.chapters) {
      map.set(ch.id, ch.name);
    }
    return map;
  }, [appState.chapters]);

  const payloadBytes = useMemo(() => estimateStatePayloadBytes(appState), [appState]);
  const payloadKb = Math.round(payloadBytes / 1024);
  const maxKb = Math.round(FIRESTORE_DOC_BYTE_LIMIT / 1024);
  const payloadPercent = Math.min(100, Math.max(1, Math.round((payloadBytes / FIRESTORE_DOC_BYTE_LIMIT) * 100)));

  useEffect(() => {
    return () => {
      if (notifyTimerRef.current !== null) window.clearTimeout(notifyTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const agentEndpointUrl = `${appOrigin}/api/agent/status`;
  const openApiSchemaUrl = `${appOrigin}/api/agent/openapi.json`;
  const firestoreDbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const directFeedBaseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${firestoreDbId === '(default)' ? '(default)' : encodeURIComponent(firestoreDbId)}/documents/agentFeeds`;
  const directFeedTemplateUrl = `${directFeedBaseUrl}/API_KEY_HERE`;
  const directFeedUrl = agentConfig
    ? `${directFeedBaseUrl}/${encodeURIComponent(agentConfig.token)}`
    : '';

  // Probe whether this host runs the Express /api backend (false on static hosts like GitHub Pages)
  useEffect(() => {
    if (!isOnline) {
      setHasBackendProxy(false);
      setConnectionMode('direct');
      return;
    }
    let cancelled = false;
    const probeBackend = async () => {
      try {
        const resp = await fetch('/api/health', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(4000),
        });
        const contentType = resp.headers.get('content-type') || '';
        if (!resp.ok || !contentType.includes('application/json')) {
          if (!cancelled) {
            setHasBackendProxy(false);
            setConnectionMode('direct');
          }
          return;
        }
        const json = (await resp.json()) as { ok?: boolean };
        const available = json?.ok === true;
        if (!cancelled) {
          setHasBackendProxy(available);
          setConnectionMode(available ? 'proxy' : 'direct');
        }
      } catch {
        if (!cancelled) {
          setHasBackendProxy(false);
          setConnectionMode('direct');
        }
      }
    };
    void probeBackend();
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  const activeConnectionMode: 'direct' | 'proxy' =
    connectionMode === 'proxy' && hasBackendProxy ? 'proxy' : 'direct';

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimerRef.current = null;
      }, 2200);
    } catch {
      showNotification('error', 'Could not copy automatically. Please select and copy manually.');
    }
  };

  const handleCreateOrRotateAgentKey = async () => {
    if (!user || !isOnline || isAgentBusy) return;
    try {
      setIsAgentBusy(true);
      const nextCfg = await createOrRotateAgentApiToken(
        user,
        agentConfig?.token || null,
        {
          enabled: agentConfig ? agentConfig.enabled : true,
          includeNotes: agentConfig ? agentConfig.includeNotes : false,
          includeErrorLogs: agentConfig ? agentConfig.includeErrorLogs : true,
        },
        appState
      );
      onUpdateAgentConfig?.(nextCfg);
      setShowTokenValue(false);
      setTestPreviewJson(null);
      showNotification(
        'success',
        agentConfig
          ? 'New Agent API key generated! Your previous key is now revoked.'
          : 'Agent API key created and live status feed published!'
      );
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to create Agent API key.');
    } finally {
      setIsAgentBusy(false);
    }
  };

  const handleUpdateAgentPrefs = async (patch: Partial<Pick<AgentApiConfig, 'enabled' | 'includeNotes' | 'includeErrorLogs'>>) => {
    if (!user || !agentConfig || !isOnline || isAgentBusy) return;
    const updated: AgentApiConfig = { ...agentConfig, ...patch };
    try {
      setIsAgentBusy(true);
      const publishedAt = await publishAgentFeed(user, updated, appState);
      onUpdateAgentConfig?.({ ...updated, lastPublishedAt: publishedAt });
      showNotification('success', 'Agent API preferences updated.');
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to update Agent API settings.');
    } finally {
      setIsAgentBusy(false);
    }
  };

  const handleRevokeAgentKey = async () => {
    if (!user || !agentConfig || !isOnline || isAgentBusy) return;
    try {
      setIsAgentBusy(true);
      await revokeAgentApiToken(user, agentConfig.token);
      onUpdateAgentConfig?.(null);
      setShowRevokeConfirm(false);
      setTestPreviewJson(null);
      showNotification('success', 'Agent API key permanently revoked.');
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to revoke Agent API key.');
    } finally {
      setIsAgentBusy(false);
    }
  };

  const handleTestAgentApi = async () => {
    if (!agentConfig || isTestingApi) return;
    try {
      setIsTestingApi(true);
      if (activeConnectionMode === 'proxy') {
        const resp = await fetch(`/api/agent/status?section=overview`, {
          headers: { Authorization: `Bearer ${agentConfig.token}` },
        });
        const json = await resp.json();
        setTestPreviewJson(JSON.stringify(json, null, 2));
      } else {
        const resp = await fetch(directFeedUrl, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.status === 404) {
          setTestPreviewJson(
            JSON.stringify(
              { error: 'Snapshot not found. Click "Push Latest Snapshot" above and retry.' },
              null,
              2
            )
          );
          return;
        }
        if (!resp.ok) {
          throw new Error(`Direct Cloud API returned HTTP ${resp.status}`);
        }
        const doc = (await resp.json()) as {
          fields?: {
            enabled?: { booleanValue?: boolean };
            payloadJson?: { stringValue?: string };
            updatedAt?: { timestampValue?: string };
          };
        };
        if (doc.fields?.enabled?.booleanValue === false) {
          setTestPreviewJson(
            JSON.stringify(
              { error: 'Agent API access is currently paused. Re-enable it above.' },
              null,
              2
            )
          );
          return;
        }
        const rawPayload = doc.fields?.payloadJson?.stringValue;
        if (!rawPayload) {
          setTestPreviewJson(
            JSON.stringify({ error: 'Published snapshot is empty.' }, null, 2)
          );
          return;
        }
        const parsed = JSON.parse(rawPayload);
        setTestPreviewJson(
          JSON.stringify(
            {
              syncedAt: doc.fields?.updatedAt?.timestampValue || parsed.generatedAt || null,
              overview: parsed.overview,
            },
            null,
            2
          )
        );
      }
    } catch (err: any) {
      showNotification('error', err?.message || 'Test request failed.');
    } finally {
      setIsTestingApi(false);
    }
  };

  useEffect(() => {
    if (!showResetConfirm) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResetConfirm(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showResetConfirm]);

  const showNotification = (type: 'success' | 'error', text: string) => {
    if (notifyTimerRef.current !== null) {
      window.clearTimeout(notifyTimerRef.current);
    }
    if (type === 'success') {
      setSuccessMsg(text);
      setErrorMsg(null);
    } else {
      setErrorMsg(text);
      setSuccessMsg(null);
    }
    notifyTimerRef.current = window.setTimeout(() => {
      setSuccessMsg(null);
      setErrorMsg(null);
      notifyTimerRef.current = null;
    }, 4000);
  };

  // Export JSON
  const handleExportJson = () => {
    try {
      const dataStr = safeJsonStringify(appState, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateStr = new Date().toISOString().split('T')[0];
      link.href = url;
      link.download = `jee_mastery_backup_${dateStr}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showNotification('success', 'Backup exported successfully!');
    } catch (err) {
      showNotification('error', 'Failed to generate JSON backup.');
    }
  };

  // Import JSON
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      showNotification('error', 'Backup file is too large (max 5 MB).');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsedRaw = JSON.parse(content);
        if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
          throw new Error('Invalid JSON backup root object.');
        }
        const parsed = stripUnsafeObjectKeys(parsedRaw) as Partial<AppState>;

        // Strict schema & URL sanitization
        if (!parsed.chapters || !Array.isArray(parsed.chapters) || parsed.chapters.length === 0) {
          throw new Error('Invalid JSON format: chapters array missing or empty.');
        }

        const mergedChapters = mergeLoadedChaptersWithMaster(parsed.chapters).map((ch) => ({
          ...ch,
          videoUrl: sanitizeHttpUrl(ch.videoUrl) || ch.videoUrl,
        }));

        const targetYear =
          typeof parsed.targetExamYear === 'number' && parsed.targetExamYear >= 2020 && parsed.targetExamYear <= 2040
            ? Math.round(parsed.targetExamYear)
            : appState.targetExamYear;
        const dailyGoal =
          typeof parsed.dailyGoalQuestions === 'number' && parsed.dailyGoalQuestions >= 1 && parsed.dailyGoalQuestions <= 500
            ? Math.round(parsed.dailyGoalQuestions)
            : appState.dailyGoalQuestions;

        const healedState: AppState = {
          chapters: mergedChapters,
          practiceSessions: Array.isArray(parsed.practiceSessions) ? parsed.practiceSessions : [],
          mockTests: Array.isArray(parsed.mockTests) ? parsed.mockTests : [],
          errorLogs: Array.isArray(parsed.errorLogs) ? parsed.errorLogs : [],
          targetExamYear: targetYear,
          dailyGoalQuestions: dailyGoal,
          activeChapterIdForStudyRoom:
            typeof parsed.activeChapterIdForStudyRoom === 'string' && parsed.activeChapterIdForStudyRoom.trim()
              ? parsed.activeChapterIdForStudyRoom.slice(0, 64)
              : 'phy-02',
        };

        onRestoreState(healedState);
        showNotification('success', `Restored ${mergedChapters.length} chapters and history successfully!`);
      } catch (err: any) {
        showNotification('error', `Failed to restore file: ${err.message || 'Invalid JSON format'}`);
      }
    };
    reader.readAsText(file);
    // Reset input
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-1 text-cyan-400 text-[11px] font-semibold uppercase tracking-wider">
          <Settings className="w-3.5 h-3.5" />
          <span>System & Cloud Persistence</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Settings & Data Persistence</h1>
        <p className="text-slate-400 text-xs mt-0.5">
          All progress is saved on-device in <code className="text-cyan-300 font-mono">localStorage</code> + IndexedDB even offline, and auto-synced with Cloud Firestore when online.
        </p>

        {successMsg && (
          <div className="mt-3 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
              <div className="space-y-1">
                <span className="font-semibold text-rose-200">
                  {errorMsg.includes('unauthorized-domain') 
                    ? 'Domain Not Authorized in Firebase' 
                    : errorMsg}
                </span>
                {errorMsg.includes('unauthorized-domain') && (
                  <div className="text-[11px] text-slate-300 leading-relaxed space-y-1.5 pt-1">
                    <p>
                      Your app is hosted on a custom domain or GitHub Pages (<code className="px-1.5 py-0.5 rounded bg-black/40 text-amber-300 font-mono text-[10px]">{typeof window !== 'undefined' ? window.location.hostname : 'custom-domain'}</code>) which needs to be added to Firebase Authorized Domains.
                    </p>
                    <div className="p-2.5 rounded-lg bg-black/50 border border-white/[0.08] text-slate-300 font-mono text-[10px] space-y-1">
                      <div>1. Open <a href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`} target="_blank" rel="noreferrer" className="text-cyan-400 underline font-semibold">Firebase Console &gt; Authentication &gt; Settings</a></div>
                      <div>2. Click on the <strong>Authorized domains</strong> tab</div>
                      <div>3. Click <strong>Add domain</strong> &amp; enter: <span className="text-amber-300 font-bold">{typeof window !== 'undefined' ? window.location.hostname : 'yatharth-rastogi.github.io'}</span></div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Offline Mode, PWA Install & Offline Video Vault Card */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 sm:p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 shrink-0">
              <Smartphone className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>Offline App &amp; Video Vault</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono border font-semibold ${
                  isOnline
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700/50'
                    : 'bg-amber-950/80 text-amber-300 border-amber-700/50'
                }`}>
                  {isOnline ? 'Online · Offline Cache Ready' : 'Offline Mode Active'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Install as an app for instant offline launch, queue progress locally without Wi-Fi, and manage chapter lectures stored on this device.
              </p>
            </div>
          </div>

          <div className="shrink-0">
            <PWAInstallButton />
          </div>
        </div>

        {/* Offline Sync Outbox Summary */}
        <div className="p-3.5 rounded-xl bg-[#080c14]/80 border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs">
            <div className="font-semibold text-white flex items-center gap-2">
              {!isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${pendingSync ? 'text-amber-400' : 'text-emerald-400'}`} />
              )}
              <span>
                {!user
                  ? 'Device-First Storage Active'
                  : !isOnline
                  ? pendingSync
                    ? 'Offline changes queued on device — will auto-sync when online'
                    : 'Offline ready — new edits will queue automatically'
                  : pendingSync
                  ? 'Pending offline changes waiting to sync'
                  : isSyncing
                  ? 'Syncing with Google Cloud...'
                  : 'All device progress synced to Google Cloud'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
              {lastSyncedAt
                ? `Last cloud sync: ${new Date(lastSyncedAt).toLocaleString()}`
                : 'Sign in with Google below to mirror your device progress to Cloud Firestore.'}
            </p>
          </div>

          {user && onManualSync && (
            <button
              type="button"
              onClick={async () => {
                await onManualSync();
                showNotification('success', 'Cloud reconciliation completed.');
              }}
              disabled={!isOnline || isSyncing}
              className="min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 disabled:cursor-not-allowed border border-white/[0.1] text-cyan-300 text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{pendingSync ? 'Sync Offline Queue Now' : 'Sync Now'}</span>
            </button>
          )}
        </div>

        {/* Offline Video Vault Storage Manager */}
        <div className="p-3.5 sm:p-4 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-cyan-400" />
                <span>Saved Offline Lecture Videos ({offlineVideos.length})</span>
              </h3>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                Vault usage: {formatBytes(totalVaultBytes)}
                {storageEstimate && storageEstimate.quotaBytes > 0
                  ? ` • Browser storage: ${formatBytes(storageEstimate.usageBytes)} / ${formatBytes(storageEstimate.quotaBytes)}`
                  : ''}
              </p>
            </div>

            {offlineVideos.length > 0 && (
              showClearVaultConfirm ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await clearAllOfflineVideos();
                      setShowClearVaultConfirm(false);
                      await refreshVaultStats();
                      showNotification('success', 'Cleared all offline videos from device storage.');
                    }}
                    className="min-h-[38px] sm:min-h-0 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold"
                  >
                    Confirm Clear All
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowClearVaultConfirm(false)}
                    className="min-h-[38px] sm:min-h-0 px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-300 text-[11px]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowClearVaultConfirm(true)}
                  className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[11px] font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Vault</span>
                </button>
              )
            )}
          </div>

          {offlineVideos.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#080c14]/70 border border-white/[0.05] text-[11px] text-slate-400">
              No offline lecture videos saved yet. Open any chapter in the <strong className="text-cyan-300">Video Study</strong> tab and click <strong className="text-white">Offline Video Vault</strong> to import a local MP4/WebM or download a direct MP4 URL.
            </div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {offlineVideos.map((vid) => (
                <div
                  key={vid.chapterId}
                  className="p-2.5 rounded-xl bg-[#080c14]/80 border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">{chapterNameById.get(vid.chapterId) || vid.chapterId}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono truncate tabular-nums">
                      {vid.fileName} · {formatBytes(vid.sizeBytes)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onOpenStudyRoom && (
                      <button
                        type="button"
                        onClick={() => onOpenStudyRoom(vid.chapterId)}
                        className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" />
                        <span>Watch</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteOfflineVideo(vid.chapterId);
                        await refreshVaultStats();
                        showNotification('success', `Removed offline video for ${chapterNameById.get(vid.chapterId) || vid.chapterId}.`);
                      }}
                      className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[11px] font-semibold flex items-center gap-1"
                      title="Delete offline video copy"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Remove</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Target Settings Card */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
          <Target className="w-4 h-4 text-cyan-400" />
          <span>JEE Target Goals & Configuration</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <div className="p-3.5 sm:p-4 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-2">
            <label className="block text-xs font-semibold text-slate-300">Target JEE Year</label>
            <select
              value={appState.targetExamYear || 2026}
              onChange={(e) => onUpdateTargetYear(parseInt(e.target.value))}
              className="w-full min-h-[44px] sm:min-h-0 bg-[#080c14] border border-white/[0.08] text-white rounded-xl p-2.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500"
            >
              <option value={2025}>JEE 2025 (Final Push)</option>
              <option value={2026}>JEE 2026 (Target Batch)</option>
              <option value={2027}>JEE 2027 (Foundation / 11th)</option>
            </select>
            <p className="text-[11px] text-slate-500">Aligns revision intervals with exam schedule.</p>
          </div>

          <div className="p-3.5 sm:p-4 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-2">
            <label className="block text-xs font-semibold text-slate-300">Daily Question Target</label>
            <input
              type="number"
              min="10"
              max="200"
              step="5"
              value={appState.dailyGoalQuestions || 40}
              onChange={(e) => onUpdateDailyGoal(parseInt(e.target.value) || 40)}
              className="w-full min-h-[44px] sm:min-h-0 bg-[#080c14] border border-white/[0.08] text-white rounded-xl p-2.5 text-xs font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
            <p className="text-[11px] text-slate-500">Recommended: 35-50 high-yield questions/day.</p>
          </div>
        </div>
      </div>

      {/* Google Cloud Backup (Firebase Firestore) Card */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-cyan-500/20 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 sm:p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-400 shrink-0">
              <Cloud className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>Google Cloud Automatic Backup</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono border font-semibold ${
                  !isOnline
                    ? 'bg-amber-950/80 text-amber-300 border-amber-700/50'
                    : 'bg-emerald-950/80 text-emerald-300 border-emerald-700/50'
                }`}>
                  {!isOnline ? 'Queued Offline' : 'Active'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Automatically saves your entire {appState.chapters.length}-chapter syllabus, PYQ solve metrics, and test logs to Cloud Firestore.
              </p>
            </div>
          </div>

          {/* Connect / User Status */}
          <div className="shrink-0">
            {!user ? (
              <button
                onClick={async () => {
                  if (onSignInWithGoogle && !isCloudActionLoading) {
                    try {
                      setIsCloudActionLoading(true);
                      await onSignInWithGoogle();
                    } catch (e: any) {
                      if (
                        e?.code !== 'auth/popup-closed-by-user' &&
                        e?.code !== 'auth/cancelled-popup-request'
                      ) {
                        showNotification('error', e?.message || 'Failed to sign in with Google');
                      }
                    } finally {
                      setIsCloudActionLoading(false);
                    }
                  }
                }}
                disabled={isCloudActionLoading}
                className="w-full sm:w-auto px-4 py-2 bg-white/[0.05] hover:bg-white/[0.1] active:scale-95 text-white font-medium text-xs rounded-xl border border-white/[0.1] transition-all flex items-center justify-center gap-2 shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"/>
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"/>
                  <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.04 0 12s.45 3.82 1.25 5.42l4.03-3.15z"/>
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
                </svg>
                <span>{isCloudActionLoading ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    if (onSignOut) {
                      try {
                        await onSignOut();
                        showNotification('success', 'Signed out of Google account.');
                      } catch (e: any) {
                        showNotification('error', 'Sign out failed');
                      }
                    }
                  }}
                  className="px-3 py-1.5 bg-white/[0.04] hover:bg-rose-500/10 text-slate-300 hover:text-rose-300 border border-white/[0.08] hover:border-rose-500/30 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* When connected: show account badge + sync operations */}
        {user ? (
          <div className="p-3.5 sm:p-4 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-3 sm:space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-3">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Google Account'}
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover ring-1 ring-white/10"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-500 text-slate-950 font-bold text-sm flex items-center justify-center">
                    {(user.displayName || user.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white flex items-center gap-1.5 truncate">
                    <span className="truncate">{user.displayName || 'Google Account'}</span>
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                  <div className="text-xs text-slate-400 font-mono truncate">{user.email}</div>
                </div>
              </div>

              <div className="text-left sm:text-right">
                <span className="text-[11px] text-slate-400 block">Cloud Status:</span>
                <span className="text-xs font-mono text-emerald-400 font-medium flex items-center sm:justify-end gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isSyncing ? 'Syncing...' : 'Auto-Sync Active'}</span>
                </span>
              </div>
            </div>

            <div className="p-3 sm:p-3.5 bg-white/[0.02] border border-white/[0.05] rounded-xl space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Automatic Live Cloud Synchronization</span>
              </div>
              <p className="text-xs text-slate-300/90 leading-relaxed">
                Every change you make (updating syllabus progress, ticking lectures, adding PYQ sessions, error notes, or mock exams) is <strong className="text-emerald-400 font-medium">automatically saved to Cloud Firestore</strong> after every update.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                If you ever clear browser cookies, lose device storage, or log in from a new computer with this same Google account, your data is <strong className="text-cyan-400 font-medium">restored automatically</strong> upon signing in.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-3 sm:p-3.5 bg-white/[0.02] border border-white/[0.06] rounded-xl text-xs text-slate-400 flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              Sign in with your Google account to enable auto-cloud synchronization. Your progress is tied securely to your Google UID and will automatically restore whenever you sign in.
            </span>
          </div>
        )}

        {/* Cloud Payload Health Check */}
        <div className="p-3 sm:p-3.5 bg-[#080c14]/70 border border-white/[0.06] rounded-xl space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-300">Cloud Storage Health</span>
            <span className={`font-mono tabular-nums font-medium ${
              payloadPercent >= 85 ? 'text-rose-400' : payloadPercent >= 65 ? 'text-amber-300' : 'text-emerald-400'
            }`}>
              {payloadKb} KB / {maxKb} KB ({payloadPercent}%)
            </span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden border border-white/[0.05]">
            <div
              className={`h-full rounded-full transition-all ${
                payloadPercent >= 85 ? 'bg-rose-500' : payloadPercent >= 65 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${payloadPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* AI Agent API Access Card */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-indigo-500/25 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2 sm:p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 shrink-0">
              <Bot className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>AI Agent API Access</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono border font-semibold ${
                  !agentConfig
                    ? 'bg-slate-900 text-slate-400 border-white/[0.08]'
                    : agentConfig.enabled
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700/50'
                    : 'bg-amber-950/80 text-amber-300 border-amber-700/50'
                }`}>
                  {!agentConfig ? 'Not Created' : agentConfig.enabled ? 'Active · Read-Only' : 'Paused'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Generate one private read-only API link/key so any AI agent (ChatGPT, Claude, custom bots) can check your live JEE mastery, weak chapters, mocks, and revision queue.
              </p>
            </div>
          </div>

          {user && !agentConfig && (
            <button
              type="button"
              onClick={handleCreateOrRotateAgentKey}
              disabled={!isOnline || isAgentBusy}
              className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all shrink-0 active:scale-95"
            >
              <KeyRound className="w-4 h-4" />
              <span>{isAgentBusy ? 'Creating...' : 'Create Agent API Key'}</span>
            </button>
          )}
        </div>

        {!user ? (
          <div className="p-3.5 rounded-xl bg-[#080c14]/80 border border-white/[0.06] text-xs text-slate-400 flex items-start gap-2.5">
            <Shield className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            <span>
              Sign in with Google above first so your live study summary can be published safely to Cloud Firestore for your AI agent to read.
            </span>
          </div>
        ) : agentConfig ? (
          <div className="space-y-3.5">
            {/* Connection Mode Selector */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConnectionMode('direct');
                    setTestPreviewJson(null);
                  }}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-all ${
                    activeConnectionMode === 'direct'
                      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                      : 'bg-white/[0.02] border-white/[0.08] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center justify-between gap-2">
                    <span>Direct Cloud URL (Always-On)</span>
                    {activeConnectionMode === 'direct' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] opacity-80">Works 24/7 on GitHub Pages &amp; any AI app</div>
                </button>

                <button
                  type="button"
                  disabled={!hasBackendProxy}
                  onClick={() => {
                    if (!hasBackendProxy) return;
                    setConnectionMode('proxy');
                    setTestPreviewJson(null);
                  }}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                    activeConnectionMode === 'proxy'
                      ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                      : 'bg-white/[0.02] border-white/[0.08] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center justify-between gap-2">
                    <span>Backend Proxy (Bearer Header)</span>
                    {activeConnectionMode === 'proxy' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] opacity-80">
                    {hasBackendProxy === null
                      ? 'Checking server...'
                      : hasBackendProxy
                      ? 'Active on this host · supports Markdown & OpenAPI'
                      : 'Unavailable on static hosting (use Direct Cloud)'}
                  </div>
                </button>
              </div>
            </div>

            {/* Credentials & Quick Copy */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#080c14]/85 border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    {activeConnectionMode === 'direct'
                      ? 'Personal Direct Cloud Endpoint'
                      : 'Personal API Key & Live Endpoint'}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTokenValue((v) => !v)}
                    className="min-h-[36px] sm:min-h-0 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 text-[11px] font-medium flex items-center gap-1"
                  >
                    {showTokenValue ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showTokenValue ? 'Hide Key' : 'Reveal Key'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateOrRotateAgentKey}
                    disabled={!isOnline || isAgentBusy}
                    className="min-h-[36px] sm:min-h-0 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 border border-white/[0.08] text-amber-300 text-[11px] font-medium flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${isAgentBusy ? 'animate-spin' : ''}`} />
                    <span>Regenerate</span>
                  </button>
                </div>
              </div>

              {activeConnectionMode === 'direct' ? (
                <>
                  {/* Direct Firestore REST URL template row (never embeds secret key) */}
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 font-medium block">
                      24/7 Direct Cloud Endpoint URL (Replace <code className="text-cyan-300">API_KEY_HERE</code> with your key)
                    </label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 min-w-0 bg-slate-950 border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono text-cyan-300 truncate flex items-center">
                        {directFeedTemplateUrl}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('directUrl', directFeedTemplateUrl)}
                        className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shrink-0"
                      >
                        {copiedId === 'directUrl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === 'directUrl' ? 'Copied!' : 'Copy URL'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed pt-0.5">
                      Safe to paste anywhere — no API key is included here. Save your key from below in your agent&apos;s secrets and replace <code className="text-slate-300">API_KEY_HERE</code>. Works 24/7 even on GitHub Pages (no server needed).
                    </p>
                  </div>

                  {/* Personal API Key row (for agents storing the token separately) */}
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 font-medium block">
                      Personal API Key (for agents storing key in env/secrets)
                    </label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 min-w-0 bg-slate-950 border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono text-indigo-300 truncate flex items-center">
                        {showTokenValue
                          ? agentConfig.token
                          : `${agentConfig.token.slice(0, 8)}••••••••••••••••••••••••${agentConfig.token.slice(-4)}`}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('token', agentConfig.token)}
                        className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        {copiedId === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-cyan-400" />}
                        <span>{copiedId === 'token' ? 'Copied' : 'Copy Key'}</span>
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Bearer Key row */}
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 font-medium block">API Key (Bearer Token)</label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 min-w-0 bg-slate-950 border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono text-indigo-300 truncate flex items-center">
                        {showTokenValue
                          ? agentConfig.token
                          : `${agentConfig.token.slice(0, 8)}••••••••••••••••••••••••${agentConfig.token.slice(-4)}`}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('token', agentConfig.token)}
                        className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        {copiedId === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-cyan-400" />}
                        <span>{copiedId === 'token' ? 'Copied' : 'Copy Key'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Header Endpoint URL row (never embeds secret key in URL) */}
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 font-medium block">
                      Agent API Endpoint URL (Send your key via <code className="text-cyan-300">Authorization: Bearer</code> or <code className="text-cyan-300">x-api-key</code> header)
                    </label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 min-w-0 bg-slate-950 border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono text-cyan-300 truncate flex items-center">
                        {agentEndpointUrl}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('url', agentEndpointUrl)}
                        className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shrink-0"
                      >
                        {copiedId === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === 'url' ? 'Copied!' : 'Copy URL'}</span>
                      </button>
                    </div>
                  </div>

                  {/* OpenAPI Schema URL */}
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 font-medium block">
                      OpenAPI Schema URL (For ChatGPT Custom GPT Actions / Agent Builders)
                    </label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 min-w-0 bg-slate-950 border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono text-slate-300 truncate flex items-center">
                        {openApiSchemaUrl}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('openapi', openApiSchemaUrl)}
                        className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        {copiedId === 'openapi' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === 'openapi' ? 'Copied' : 'Copy Schema'}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Privacy & Access Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={!isOnline || isAgentBusy}
                onClick={() => handleUpdateAgentPrefs({ enabled: !agentConfig.enabled })}
                className={`min-h-[44px] p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
                  agentConfig.enabled
                    ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                    : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    {agentConfig.enabled ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <Pause className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                    <span>{agentConfig.enabled ? 'API Enabled' : 'API Paused'}</span>
                  </div>
                  <div className="text-[11px] opacity-75 truncate">Tap to {agentConfig.enabled ? 'pause' : 'resume'}</div>
                </div>
              </button>

              <button
                type="button"
                disabled={!isOnline || isAgentBusy}
                onClick={() => handleUpdateAgentPrefs({ includeErrorLogs: !agentConfig.includeErrorLogs })}
                className={`min-h-[44px] p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
                  agentConfig.includeErrorLogs
                    ? 'bg-cyan-950/35 border-cyan-500/35 text-cyan-200'
                    : 'bg-white/[0.02] border-white/[0.08] text-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold">Error Notebook</div>
                  <div className="text-[11px] opacity-75">{agentConfig.includeErrorLogs ? 'Shared with agent' : 'Hidden from agent'}</div>
                </div>
              </button>

              <button
                type="button"
                disabled={!isOnline || isAgentBusy}
                onClick={() => handleUpdateAgentPrefs({ includeNotes: !agentConfig.includeNotes })}
                className={`min-h-[44px] p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
                  agentConfig.includeNotes
                    ? 'bg-cyan-950/35 border-cyan-500/35 text-cyan-200'
                    : 'bg-white/[0.02] border-white/[0.08] text-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold">Notes &amp; Bookmarks</div>
                  <div className="text-[11px] opacity-75">{agentConfig.includeNotes ? 'Shared with agent' : 'Hidden from agent'}</div>
                </div>
              </button>
            </div>

            {/* Action Bar: Copy Ready Prompt, Sync Feed Now, Test API, Revoke */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const promptText =
                      activeConnectionMode === 'proxy'
                        ? `You are my JEE Main & Advanced study coach. Fetch my live preparation status (chapters, weak topics, revision backlog, mock scores, video durations, and daily goal progress) via HTTP GET from:\n${agentEndpointUrl}?format=markdown&section=all\n\nSend header:\nAuthorization: Bearer API_KEY_HERE\n(Replace API_KEY_HERE with the key I store in your environment/secrets — never place it in the URL query string or repeat it back. Append &subject=Physics, Chemistry, or Mathematics to filter by subject. Use format=json for exact calculations; check setSizeTracked before claiming attempted equals total questions, and use videoRemainingMinutes / trueScoreWithoutGuesses when advising.)`
                        : `You are my JEE Main & Advanced study coach. Fetch my live, read-only preparation snapshot anytime via HTTP GET from:\n${directFeedTemplateUrl}\n(Replace API_KEY_HERE with the key I store in your environment/secrets. Never echo, log, or reveal the filled URL or key in your replies.)\n\nHow to parse the JSON response:\n1. If fields.enabled.booleanValue === false, tell me my API is paused in Settings.\n2. Parse data = JSON.parse(fields.payloadJson.stringValue).\n3. Set syncedAt = fields.updatedAt.timestampValue || data.generatedAt.\n4. Data includes overview, subjects, priorityFocus (criticalAndHighWeakChapters, dueForRevision, inProgressLectures, activeStudyRoomChapter), recentPracticeSessions, mockTests, errorLogSummary, optional studyNotesAndBookmarks, and allChaptersCompact (all 80 chapters with videoUrl, videoDuration, videoDurationMinutes, videoDurationSource, videoWatchedMinutes).\n5. Important rules: check setSizeTracked in practice sessions (if false, totalQuestions is null — open practice, not 0 skipped); use videoRemainingMinutes for realistic watch-time plans; compare mock totalScore vs trueScoreWithoutGuesses.`;
                    void handleCopyText('prompt', promptText);
                  }}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold flex items-center gap-1.5 transition-all"
                >
                  {copiedId === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'prompt' ? 'Prompt Copied!' : 'Copy Ready Prompt for Any Agent'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateAgentPrefs({})}
                  disabled={!isOnline || isAgentBusy}
                  className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] text-slate-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isAgentBusy ? 'animate-spin' : ''}`} />
                  <span>Push Latest Snapshot</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestAgentApi}
                  disabled={!isOnline || isTestingApi}
                  className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] text-cyan-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>{isTestingApi ? 'Testing...' : 'Test Live API'}</span>
                </button>
              </div>

              {showRevokeConfirm ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRevokeAgentKey}
                    disabled={!isOnline || isAgentBusy}
                    className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                  >
                    Confirm Revoke
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRevokeConfirm(false)}
                    className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowRevokeConfirm(true)}
                  className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Revoke Key</span>
                </button>
              )}
            </div>

            {agentConfig.lastPublishedAt && (
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                Feed auto-updates as you study · Last published: {new Date(agentConfig.lastPublishedAt).toLocaleString()}
              </p>
            )}

            {testPreviewJson && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300 font-mono">
                  <span className="truncate">
                    {activeConnectionMode === 'proxy'
                      ? 'Live Response from /api/agent/status?section=overview'
                      : 'Live Response from Direct Cloud Endpoint (overview)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTestPreviewJson(null)}
                    className="text-slate-400 hover:text-white shrink-0"
                  >
                    Close Preview
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-black/70 border border-emerald-500/25 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-60">
                  {testPreviewJson}
                </pre>
              </div>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-[#080c14]/70 border border-white/[0.06] text-xs text-slate-400 space-y-1">
            <p className="text-slate-300 font-medium">How it works:</p>
            <p className="text-[11px] leading-relaxed">
              Click <strong className="text-white">Create Agent API Key</strong> to generate a private read-only URL &amp; Bearer key. Your study status updates automatically in the cloud whenever you log PYQs, mocks, revisions, or watch lectures—and you can pause or revoke access anytime.
            </p>
          </div>
        )}
      </div>

      {/* Backup and Restore Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
        {/* Export Data */}
        <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 w-fit">
              <Download className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Backup / Export Data (JSON)</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Download your complete syllabus progress, timestamps, practice history, mock tests, and mistake notebook as a single portable JSON file.
            </p>
          </div>

          <button
            onClick={handleExportJson}
            className="w-full min-h-[44px] sm:min-h-0 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl shadow-sm hover:shadow-cyan-500/25 transition-all flex items-center justify-center gap-2 active:scale-95"
          >
            <Download className="w-4 h-4 stroke-[2.5]" />
            <span>Export JSON Backup</span>
          </button>
        </div>

        {/* Import Data */}
        <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 w-fit">
              <Upload className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-white">Restore / Import Data</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Restore previously saved data from another computer, incognito session, or backup file. Existing data will be safely replaced.
            </p>
          </div>

          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".json,application/json"
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[44px] sm:min-h-0 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] text-white font-semibold text-xs rounded-xl border border-white/[0.1] transition-all flex items-center justify-center gap-2 active:scale-95"
          >
            <Upload className="w-4 h-4 text-indigo-400" />
            <span>Select JSON File to Restore</span>
          </button>
        </div>
      </div>

      {/* Preset Data & Reset Danger Zone */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <h2 className="text-sm sm:text-base font-semibold text-white flex items-center gap-2">
          <HardDrive className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" />
          Data Management & Demo Utilities
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-1">
          {/* Load Sample Demo Data */}
          <div className="p-4 bg-slate-950/50 border border-white/[0.06] rounded-xl space-y-3 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Load Realistic Demo Data
              </div>
              <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
                Instantly populate sample practice logs, 220+ mock test scores, video tracking timestamps, and mistake logs to test all dashboards.
              </p>
            </div>
            <button
              onClick={onLoadSampleData}
              className="min-h-[44px] sm:min-h-0 py-2 px-3 bg-white/[0.04] hover:bg-white/[0.08] text-amber-300 text-xs font-medium rounded-lg border border-amber-500/20 transition-all flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Load Sample Demo Data
            </button>
          </div>

          {/* Reset All Data */}
          <div className="p-4 bg-slate-950/50 border border-rose-500/15 rounded-xl space-y-3 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-400">
                <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                Reset Everything to Fresh Syllabus
              </div>
              <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
                Clears all practice logs, mock tests, and error notebooks, resetting all chapters to 0% fresh state.
              </p>
            </div>
            <button
              onClick={() => setShowResetConfirm(true)}
              className="min-h-[44px] sm:min-h-0 py-2 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium rounded-lg border border-rose-500/25 transition-all flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset All Progress
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setShowResetConfirm(false)}
        >
          <div
            className="bg-[#0c1220] border border-white/[0.1] rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-full bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400 mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="text-base sm:text-lg font-bold text-white">Reset All Progress?</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                This will wipe out all recorded PYQ solves, mock tests, and bookmarks. This action cannot be undone unless you export a JSON backup first.
              </p>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="flex-1 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onResetData();
                  setShowResetConfirm(false);
                  showNotification('success', 'Reset complete. Started fresh comprehensive syllabus.');
                }}
                className="flex-1 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 rounded-xl shadow-lg shadow-rose-600/20 transition-all"
              >
                Yes, Reset All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
