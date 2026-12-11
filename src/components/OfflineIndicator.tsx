import React from 'react';
import { WifiOff, CloudUpload } from 'lucide-react';

interface OfflineIndicatorProps {
  isOnline: boolean;
  pendingSync: boolean;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({ isOnline, pendingSync }) => {
  if (isOnline && !pendingSync) return null;

  return (
    <div
      className={`border-b px-3 sm:px-4 py-2 text-xs ${
        !isOnline
          ? 'bg-amber-950/60 border-amber-500/25 text-amber-200'
          : 'bg-cyan-950/50 border-cyan-500/20 text-cyan-200'
      }`}
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {!isOnline ? (
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            <CloudUpload className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          )}
          <span className="truncate font-medium">
            {!isOnline
              ? 'Offline Mode — Every progress edit is saved on this device and queued for cloud sync.'
              : 'Reconnected — Syncing your offline progress queue to Cloud Firestore...'}
          </span>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider shrink-0 opacity-85">
          {!isOnline ? (pendingSync ? 'Queued' : 'Local Ready') : 'Syncing'}
        </span>
      </div>
    </div>
  );
};
