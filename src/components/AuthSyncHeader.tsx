import React, { useState, useEffect, useRef } from 'react';
import { User } from 'firebase/auth';
import { LogOut, ShieldCheck, CheckCircle2, AlertCircle, RefreshCw, WifiOff, CloudUpload } from 'lucide-react';
import { sanitizeHttpUrl } from '../utils/calculations';

interface AuthSyncHeaderProps {
  user: User | null;
  isSyncing: boolean;
  isOnline: boolean;
  pendingSync: boolean;
  lastSyncedAt: string | null;
  syncError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onManualSync?: () => Promise<void>;
}

export const AuthSyncHeader: React.FC<AuthSyncHeaderProps> = ({
  user,
  isSyncing,
  isOnline,
  pendingSync,
  lastSyncedAt,
  syncError,
  onSignIn,
  onSignOut,
  onManualSync,
}) => {
  const [showDropdown, setShowDropdown] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showDropdown) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowDropdown(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showDropdown]);

  const handleSignInClick = async () => {
    if (isSigningIn) return;
    try {
      setIsSigningIn(true);
      await onSignIn();
    } catch (e: any) {
      if (
        e?.code !== 'auth/popup-closed-by-user' &&
        e?.code !== 'auth/cancelled-popup-request'
      ) {
        console.error('Sign-in error:', e);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  if (!user) {
    return (
      <button
        onClick={handleSignInClick}
        disabled={isSigningIn || !isOnline}
        title={
          !isOnline
            ? 'Offline Mode: Progress is saved locally on your device. Sign in once back online to sync to cloud.'
            : 'Sign up / Sign in with Google to automatically save and sync your JEE progress in Cloud'
        }
        className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 bg-white/[0.04] hover:bg-white/[0.08] active:scale-95 disabled:opacity-60 text-slate-200 hover:text-white border border-white/[0.08] hover:border-cyan-500/50 rounded-xl text-xs font-medium transition-all shadow-sm shrink-0"
      >
        {!isOnline ? (
          <>
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="hidden sm:inline">Offline</span>
          </>
        ) : (
          <>
            <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.04 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
              />
            </svg>
            <span className="hidden sm:inline">
              {isSigningIn ? 'Connecting...' : 'Sign up / Sign in'}
            </span>
            <span className="sm:hidden text-[11px]">
              {isSigningIn ? '...' : 'Log in'}
            </span>
          </>
        )}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={() => setShowDropdown(!showDropdown)}
        className="flex items-center gap-1.5 sm:gap-2 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] hover:border-white/20 rounded-xl p-1 pr-2 sm:pr-2.5 transition-all text-left shadow-sm active:scale-95"
        title="Google Account & Cloud Auto-Sync"
      >
        {/* User Avatar */}
        {(() => {
          const safePhotoUrl = sanitizeHttpUrl(user.photoURL);
          if (safePhotoUrl) {
            return (
              <img
                src={safePhotoUrl}
                alt={user.displayName || 'User'}
                className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg object-cover ring-1 ring-white/10 shrink-0"
                referrerPolicy="no-referrer"
              />
            );
          }
          return (
            <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg bg-gradient-to-tr from-cyan-500 to-blue-500 text-slate-950 font-bold text-[10px] sm:text-xs flex items-center justify-center shrink-0">
              {(user.displayName || user.email || 'U')[0].toUpperCase()}
            </div>
          );
        })()}

        <div className="hidden lg:block max-w-[90px] truncate font-medium text-xs text-slate-200">
          {user.displayName || user.email?.split('@')[0]}
        </div>

        {/* Sync Status Badge */}
        <div className="flex items-center gap-1 text-[11px] font-mono">
          {!isOnline ? (
            <span
              className="text-amber-400 flex items-center gap-1"
              title={pendingSync ? 'Offline: changes queued locally for cloud sync' : 'Offline Mode'}
            >
              <WifiOff className="w-3 h-3 shrink-0" />
            </span>
          ) : isSyncing ? (
            <span className="text-cyan-400 flex items-center gap-1 font-medium" title="Saving changes to cloud...">
              <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
            </span>
          ) : pendingSync ? (
            <span className="text-amber-400 flex items-center gap-1" title="Pending offline edits ready to sync">
              <CloudUpload className="w-3 h-3 shrink-0" />
            </span>
          ) : syncError ? (
            <span className="text-amber-400 flex items-center gap-1" title={syncError}>
              <AlertCircle className="w-3 h-3 text-amber-400 shrink-0" />
            </span>
          ) : (
            <span className="text-emerald-400 flex items-center gap-1" title="Automatic Cloud Sync Active">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            </span>
          )}
        </div>
      </button>

      {/* Dropdown Menu */}
      {showDropdown && (
        <div className="absolute right-0 mt-2 w-72 bg-[#0c1220]/95 backdrop-blur-xl border border-white/[0.1] rounded-2xl p-3.5 shadow-2xl z-50 space-y-3">
          <div className="border-b border-white/[0.08] pb-2.5">
            <div className="text-xs font-bold text-white truncate">
              {user.displayName || 'Google Account'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.email}
            </div>
            <div
              className={`text-[10px] flex items-center gap-1.5 mt-1.5 font-mono ${
                !isOnline || pendingSync ? 'text-amber-300' : 'text-emerald-400'
              }`}
            >
              {!isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span>
                {!isOnline
                  ? pendingSync
                    ? 'Offline · Edits Queued Locally'
                    : 'Offline Mode · Local Cache'
                  : isSyncing
                  ? 'Syncing to Cloud...'
                  : pendingSync
                  ? 'Pending Changes Queued'
                  : lastSyncedAt
                  ? `Synced · ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'Auto Cloud Sync Active'}
              </span>
            </div>
          </div>

          <div className="text-[11px] text-slate-400 leading-relaxed bg-white/[0.02] p-2.5 rounded-xl border border-white/[0.06]">
            {!isOnline
              ? 'You are offline. All study progress, notes, bookmarks, and logs are safely stored on this device and will auto-sync when internet returns.'
              : 'Every change to your syllabus progress, PYQ counts, and test scores automatically syncs with Cloud Firestore.'}
          </div>

          <div className="space-y-1.5 pt-1">
            {isOnline && onManualSync && (
              <button
                onClick={async () => {
                  await onManualSync();
                }}
                disabled={isSyncing}
                className="w-full text-left px-2.5 py-2 rounded-xl text-xs font-medium text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-50 transition-colors flex items-center justify-between"
              >
                <span>{isSyncing ? 'Syncing...' : pendingSync ? 'Sync Offline Queue Now' : 'Sync with Cloud'}</span>
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              onClick={async () => {
                setShowDropdown(false);
                await onSignOut();
              }}
              className="w-full text-left px-2.5 py-2 rounded-xl text-xs font-medium text-rose-400 hover:bg-rose-500/10 transition-colors flex items-center justify-between"
            >
              <span>Sign Out</span>
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
