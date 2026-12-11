import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play, RotateCcw, Bookmark, Clock, CheckCircle2,
  ExternalLink, Sparkles, BookOpen,
  AlertCircle, Save, Sliders, ChevronRight, ChevronLeft,
  Gauge, Zap, X, HelpCircle, Search, Library, Info,
  HardDrive, Download, Upload, Trash2, WifiOff, Film
} from 'lucide-react';
import { Chapter, VideoBookmark, Subject } from '../types/jee';
import { extractYouTubeVideoId, formatSeconds } from '../utils/calculations';
import { getCuratedVideo, getValidVideoUrlForChapter } from '../data/curatedVideos';
import {
  OfflineVideoMeta,
  getOfflineVideo,
  saveOfflineVideoFile,
  downloadOfflineVideoFromUrl,
  deleteOfflineVideo,
  formatBytes,
} from '../utils/offlineVideoVault';

// Declaration for YouTube Iframe API
declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

interface YouTubeTrackerProps {
  chapters: Chapter[];
  activeChapterId: string;
  isOnline?: boolean;
  onSelectChapter: (id: string) => void;
  onUpdateChapter: (chapterId: string, updates: Partial<Chapter>) => void;
}

export const YouTubeTracker: React.FC<YouTubeTrackerProps> = ({
  chapters,
  activeChapterId,
  isOnline = true,
  onSelectChapter,
  onUpdateChapter,
}) => {
  const currentChapter = chapters.find((c) => c.id === activeChapterId) || chapters[0];

  const [inputUrl, setInputUrl] = useState(currentChapter?.videoUrl || '');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState<number>(currentChapter?.videoCurrentTime || 0);
  const [duration, setDuration] = useState<number>(currentChapter?.videoDuration || 0);
  const [manualPercent, setManualPercent] = useState<number>(currentChapter?.theoryPercent || 0);
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [bookmarkToast, setBookmarkToast] = useState<string | null>(null);
  const [theoryNotes, setTheoryNotes] = useState(currentChapter?.theoryNotes || '');
  const [notesSaveStatus, setNotesSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [apiReady, setApiReady] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<Subject | 'All'>('All');
  const [currentSpeed, setCurrentSpeed] = useState<number>(1);
  const [showSpeedModal, setShowSpeedModal] = useState<boolean>(false);
  const [showBookmarksHub, setShowBookmarksHub] = useState<boolean>(false);
  const [hubSearch, setHubSearch] = useState<string>('');
  const [hubFilter, setHubFilter] = useState<'all' | 'bookmarks' | 'notes'>('all');

  // Offline Video Vault states
  const [offlineMeta, setOfflineMeta] = useState<OfflineVideoMeta | null>(null);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState<string | null>(null);
  const [playerMode, setPlayerMode] = useState<'online' | 'offline'>(isOnline ? 'online' : 'offline');
  const [showVaultPanel, setShowVaultPanel] = useState<boolean>(false);
  const [vaultUrlInput, setVaultUrlInput] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total?: number } | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultNotice, setVaultNotice] = useState<string | null>(null);

  const playerRef = useRef<any>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const htmlVideoRef = useRef<HTMLVideoElement>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const offlineBlobUrlRef = useRef<string | null>(null);
  const lastSavedVaultSecRef = useRef<number>(-1);
  const intervalRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notesTimerRef = useRef<number | null>(null);
  const notesDirtyRef = useRef<boolean>(false);
  const latestNotesRef = useRef<string>(theoryNotes);
  latestNotesRef.current = theoryNotes;
  const activeChapterIdRef = useRef<string>(currentChapter?.id || '');
  const pendingSeekRef = useRef<number | null>(null);

  const showOfflinePlayer = playerMode === 'offline' && Boolean(offlineBlobUrl);

  const showToast = (msg: string, ms = 3000) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setBookmarkToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setBookmarkToast(null);
      toastTimerRef.current = null;
    }, ms);
  };

  // Flush pending lecture note edits immediately
  const flushPendingNotes = (chapterIdToFlush: string) => {
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    if (notesDirtyRef.current && chapterIdToFlush) {
      onUpdateChapter(chapterIdToFlush, { theoryNotes: latestNotesRef.current });
      notesDirtyRef.current = false;
      setNotesSaveStatus('saved');
    }
  };

  // Sync inputs when active chapter changes & flush previous chapter notes
  useEffect(() => {
    const prevChapterId = activeChapterIdRef.current;
    if (prevChapterId && prevChapterId !== currentChapter?.id) {
      flushPendingNotes(prevChapterId);
    }

    if (currentChapter) {
      activeChapterIdRef.current = currentChapter.id;
      const validUrl = getValidVideoUrlForChapter(currentChapter.id, currentChapter.videoUrl);
      setInputUrl(validUrl);
      if (validUrl !== currentChapter.videoUrl) {
        onUpdateChapter(currentChapter.id, { videoUrl: validUrl });
      }
      setCurrentTime(currentChapter.videoCurrentTime || 0);
      setDuration(currentChapter.videoDuration || 0);
      setManualPercent(currentChapter.theoryPercent || 0);
      setTheoryNotes(currentChapter.theoryNotes || '');
      notesDirtyRef.current = false;
      setNotesSaveStatus('saved');
      setIsPlaying(false);
      setBookmarkNote('');
      setCurrentSpeed(1);
      setPlayerError(null);
    }
  }, [currentChapter?.id]);

  // Load Offline Video Vault record for active chapter & cleanly revoke prior Object URL
  useEffect(() => {
    let cancelled = false;
    const chapterId = currentChapter?.id;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsDownloading(false);
    setDownloadProgress(null);
    setVaultError(null);
    setVaultNotice(null);
    setVaultUrlInput('');
    lastSavedVaultSecRef.current = -1;

    if (offlineBlobUrlRef.current) {
      URL.revokeObjectURL(offlineBlobUrlRef.current);
      offlineBlobUrlRef.current = null;
    }
    setOfflineBlobUrl(null);
    setOfflineMeta(null);

    if (!chapterId) return;

    getOfflineVideo(chapterId).then((rec) => {
      if (cancelled) return;
      if (rec) {
        const nextUrl = URL.createObjectURL(rec.blob);
        offlineBlobUrlRef.current = nextUrl;
        const { blob: _blob, ...meta } = rec;
        setOfflineMeta(meta);
        setOfflineBlobUrl(nextUrl);
        if (!isOnline) {
          setPlayerMode('offline');
        }
      } else {
        setPlayerMode('online');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentChapter?.id]);

  // Automatically prefer offline player if device goes offline while a saved copy exists
  useEffect(() => {
    if (!isOnline && offlineBlobUrl) {
      setPlayerMode('offline');
    }
  }, [isOnline, offlineBlobUrl]);

  // Cleanup timers, Object URLs, and active downloads on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (notesTimerRef.current !== null) window.clearTimeout(notesTimerRef.current);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (offlineBlobUrlRef.current) {
        URL.revokeObjectURL(offlineBlobUrlRef.current);
        offlineBlobUrlRef.current = null;
      }
      if (notesDirtyRef.current && activeChapterIdRef.current) {
        onUpdateChapter(activeChapterIdRef.current, { theoryNotes: latestNotesRef.current });
      }
    };
  }, []);

  // Close open Study Room modals on Escape
  useEffect(() => {
    if (!showSpeedModal && !showBookmarksHub) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSpeedModal(false);
        setShowBookmarksHub(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showSpeedModal, showBookmarksHub]);

  // Load YouTube IFrame API script once
  useEffect(() => {
    if (window.YT && window.YT.Player) {
      setApiReady(true);
      return;
    }

    const existingScript = document.getElementById('youtube-iframe-api');
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.id = 'youtube-iframe-api';
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag?.parentNode?.insertBefore(tag, firstScriptTag);
    }

    const previousOnReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (previousOnReady) previousOnReady();
      setApiReady(true);
    };

    // Fallback check if already loaded
    const checkInterval = setInterval(() => {
      if (window.YT && window.YT.Player) {
        setApiReady(true);
        clearInterval(checkInterval);
      }
    }, 400);

    return () => clearInterval(checkInterval);
  }, []);

  const videoId = extractYouTubeVideoId(inputUrl);

  // Initialize or update YouTube Player safely (only in online mode)
  useEffect(() => {
    if (showOfflinePlayer || !isOnline || !apiReady || !videoId || !playerContainerRef.current) {
      stopTracking();
      if (playerRef.current) {
        try {
          if (typeof playerRef.current.destroy === 'function') {
            playerRef.current.destroy();
          }
        } catch (_) {}
        playerRef.current = null;
      }
      if (playerContainerRef.current) {
        playerContainerRef.current.innerHTML = '';
      }
      return;
    }

    let destroyed = false;

    // Clean any prior player instance
    if (playerRef.current) {
      try {
        if (typeof playerRef.current.destroy === 'function') {
          playerRef.current.destroy();
        }
      } catch (_) {
        // safely ignore
      }
      playerRef.current = null;
    }

    // Insert an unmanaged mount node so React's virtual DOM is completely decoupled from YouTube's iframe replacement
    playerContainerRef.current.innerHTML = '<div id="yt-player-embed-target" style="width:100%;height:100%;"></div>';

    try {
      playerRef.current = new window.YT.Player('yt-player-embed-target', {
        videoId: videoId,
        playerVars: {
          autoplay: 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          start: Math.floor(currentChapter.videoCurrentTime || 0),
        },
        events: {
          onReady: (event: any) => {
            if (destroyed) return;
            try {
              const dur = event.target?.getDuration?.();
              if (typeof dur === 'number' && dur > 0) {
                setDuration(Math.round(dur));
                onUpdateChapter(currentChapter.id, { videoDuration: Math.round(dur) });
              }
              if (pendingSeekRef.current !== null) {
                const seekTarget = pendingSeekRef.current;
                pendingSeekRef.current = null;
                event.target?.seekTo?.(seekTarget, true);
                setCurrentTime(seekTarget);
              } else if (currentChapter.videoCurrentTime && currentChapter.videoCurrentTime > 0) {
                event.target?.seekTo?.(currentChapter.videoCurrentTime, false);
              }
            } catch (_) {
              // ignore
            }
          },
          onStateChange: (event: any) => {
            if (destroyed) return;
            // YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 video cued
            if (event.data === window.YT.PlayerState.PLAYING) {
              setIsPlaying(true);
              startTracking();
            } else {
              setIsPlaying(false);
              stopTracking();
              // Save final state on pause or finish
              if (playerRef.current && typeof playerRef.current.getCurrentTime === 'function') {
                try {
                  const currentSec = Math.round(playerRef.current.getCurrentTime() || 0);
                  const dur = Math.round(playerRef.current.getDuration() || duration || 0);
                  savePlaybackState(currentSec, dur);
                } catch (_) {}
              }
            }

            if (event.data === window.YT.PlayerState.ENDED) {
              onUpdateChapter(currentChapter.id, {
                theoryPercent: 100,
                theoryStatus: 'Completed',
              });
              setManualPercent(100);
            }
          },
          onError: (e: any) => {
            // Note: Never log raw event object 'e' to console.error, as it contains circular DOM node references
            const errCode = e && typeof e.data === 'number' ? e.data : undefined;
            if (errCode === 100 || errCode === 2) {
              setPlayerError(
                'This video link is unavailable or removed on YouTube. Click "Load Verified Lecture" below to immediately switch to our tested community one-shot.'
              );
            } else if (errCode === 101 || errCode === 150) {
              setPlayerError(
                'This video publisher restricts direct embedded playback. You can open it on YouTube using the button above or load our verified community one-shot.'
              );
            } else {
              setPlayerError(
                'Video playback notice: You can load our tested community one-shot below or watch on YouTube directly.'
              );
            }
          },
        },
      });
    } catch (_) {
      // safely handled
    }

    return () => {
      destroyed = true;
      stopTracking();
      if (playerRef.current) {
        try {
          if (typeof playerRef.current.destroy === 'function') {
            playerRef.current.destroy();
          }
        } catch (_) {}
        playerRef.current = null;
      }
      if (playerContainerRef.current) {
        playerContainerRef.current.innerHTML = '';
      }
    };
  }, [apiReady, videoId, currentChapter.id, showOfflinePlayer, isOnline]);

  const startTracking = () => {
    stopTracking();
    intervalRef.current = window.setInterval(() => {
      if (playerRef.current && typeof playerRef.current.getCurrentTime === 'function') {
        const sec = Math.round(playerRef.current.getCurrentTime());
        const dur = Math.round(playerRef.current.getDuration() || 0);

        setCurrentTime(sec);
        if (dur > 0 && dur !== duration) {
          setDuration(dur);
        }

        if (dur > 0) {
          // Auto Progress Formula: Theory Completion % = min(100, (Current Time Logged / Total Duration) * 100)
          const autoPercent = Math.min(100, Math.round((sec / dur) * 100));
          setManualPercent(autoPercent);

          const status = autoPercent >= 98 ? 'Completed' : autoPercent > 0 ? 'In Progress' : 'Not Started';

          // Throttle persistent chapter updates during continuous playback to every 5s or completion
          // This keeps playback responsive while preventing auto-sync debounce starvation
          if (sec % 5 === 0 || autoPercent >= 98) {
            onUpdateChapter(currentChapter.id, {
              videoCurrentTime: sec,
              videoDuration: dur,
              theoryPercent: autoPercent,
              theoryStatus: status,
            });
          }
        }
      }
    }, 1000);
  };

  const stopTracking = () => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const savePlaybackState = (sec: number, dur: number) => {
    if (dur > 0) {
      const autoPercent = Math.min(100, Math.round((sec / dur) * 100));
      const status = autoPercent >= 98 ? 'Completed' : autoPercent > 0 ? 'In Progress' : 'Not Started';
      onUpdateChapter(currentChapter.id, {
        videoCurrentTime: sec,
        videoDuration: dur,
        theoryPercent: autoPercent,
        theoryStatus: status,
      });
    } else {
      onUpdateChapter(currentChapter.id, {
        videoCurrentTime: sec,
      });
    }
  };

  const handleSeek = (seconds: number) => {
    if (showOfflinePlayer && htmlVideoRef.current) {
      htmlVideoRef.current.currentTime = seconds;
      setCurrentTime(seconds);
      return;
    }
    if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
      playerRef.current.seekTo(seconds, true);
      setCurrentTime(seconds);
    }
  };

  const handleSetSpeed = (speed: number) => {
    setCurrentSpeed(speed);
    if (showOfflinePlayer && htmlVideoRef.current) {
      htmlVideoRef.current.playbackRate = speed;
      return;
    }
    if (playerRef.current && typeof playerRef.current.setPlaybackRate === 'function') {
      try {
        playerRef.current.setPlaybackRate(speed);
      } catch (err) {
        console.error('Failed to set playback rate:', err);
      }
    }
    // Also postMessage directly to iframe for maximum compatibility
    try {
      const iframe = playerContainerRef.current?.querySelector('iframe');
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.postMessage(
          JSON.stringify({
            event: 'command',
            func: 'setPlaybackRate',
            args: [speed],
          }),
          '*'
        );
      }
    } catch (_) {}
  };

  // Offline Video Vault actions
  const handleImportLocalVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (localFileInputRef.current) localFileInputRef.current.value = '';
    if (!file || !currentChapter) return;

    setVaultError(null);
    setVaultNotice(null);
    try {
      const meta = await saveOfflineVideoFile(currentChapter.id, file);
      const rec = await getOfflineVideo(currentChapter.id);
      if (rec) {
        if (offlineBlobUrlRef.current) {
          URL.revokeObjectURL(offlineBlobUrlRef.current);
        }
        const nextUrl = URL.createObjectURL(rec.blob);
        offlineBlobUrlRef.current = nextUrl;
        setOfflineMeta(meta);
        setOfflineBlobUrl(nextUrl);
        setPlayerMode('offline');
        setPlayerError(null);
        setVaultNotice(`Saved "${meta.fileName}" (${formatBytes(meta.sizeBytes)}) to your device for offline study.`);
      }
    } catch (err: any) {
      setVaultError(err?.message || 'Failed to save video file to device storage.');
    }
  };

  const handleDownloadDirectUrl = async () => {
    if (!currentChapter) return;
    if (!isOnline) {
      setVaultError('Connect to the internet first to download a remote MP4/WebM file.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsDownloading(true);
    setDownloadProgress({ loaded: 0 });
    setVaultError(null);
    setVaultNotice(null);

    try {
      const meta = await downloadOfflineVideoFromUrl(
        currentChapter.id,
        vaultUrlInput,
        (loaded, total) => setDownloadProgress({ loaded, total }),
        controller.signal
      );
      const rec = await getOfflineVideo(currentChapter.id);
      if (rec) {
        if (offlineBlobUrlRef.current) {
          URL.revokeObjectURL(offlineBlobUrlRef.current);
        }
        const nextUrl = URL.createObjectURL(rec.blob);
        offlineBlobUrlRef.current = nextUrl;
        setOfflineMeta(meta);
        setOfflineBlobUrl(nextUrl);
        setPlayerMode('offline');
        setPlayerError(null);
        setVaultUrlInput('');
        setVaultNotice(`Downloaded "${meta.fileName}" (${formatBytes(meta.sizeBytes)}) for offline playback.`);
      }
    } catch (err: any) {
      setVaultError(err?.message || 'Unable to download video from this URL.');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(null);
      abortControllerRef.current = null;
    }
  };

  const handleCancelDownload = () => {
    abortControllerRef.current?.abort();
  };

  const handleDeleteOfflineCopy = async () => {
    if (!currentChapter) return;
    try {
      await deleteOfflineVideo(currentChapter.id);
      if (offlineBlobUrlRef.current) {
        URL.revokeObjectURL(offlineBlobUrlRef.current);
        offlineBlobUrlRef.current = null;
      }
      setOfflineBlobUrl(null);
      setOfflineMeta(null);
      setPlayerMode('online');
      setVaultNotice('Offline video copy removed from device storage.');
    } catch (err: any) {
      setVaultError(err?.message || 'Failed to remove offline video.');
    }
  };

  const handleManualPercentChange = (val: number) => {
    setManualPercent(val);
    const status = val >= 98 ? 'Completed' : val > 0 ? 'In Progress' : 'Not Started';
    onUpdateChapter(currentChapter.id, {
      theoryPercent: val,
      theoryStatus: status,
    });
  };

  const handleSaveUrl = () => {
    onUpdateChapter(currentChapter.id, {
      videoUrl: inputUrl,
    });
  };

  const handleAddBookmark = () => {
    if (!bookmarkNote.trim() && currentTime === 0) return;
    const newBookmark: VideoBookmark = {
      id: 'bm-' + Date.now(),
      timeSeconds: currentTime,
      label: bookmarkNote.trim() || `Bookmark at ${formatSeconds(currentTime)}`,
      timestampFormatted: formatSeconds(currentTime),
      createdAt: new Date().toISOString(),
    };

    const existingBookmarks = currentChapter.bookmarks || [];
    onUpdateChapter(currentChapter.id, {
      bookmarks: [...existingBookmarks, newBookmark],
    });
    setBookmarkNote('');
    showToast(`Bookmark saved at ${formatSeconds(currentTime)}`, 3000);
  };

  const handleDeleteBookmark = (bmId: string) => {
    const updated = (currentChapter.bookmarks || []).filter((b) => b.id !== bmId);
    onUpdateChapter(currentChapter.id, { bookmarks: updated });
    showToast('Bookmark removed', 2500);
  };

  const handleNotesChange = (val: string) => {
    setTheoryNotes(val);
    notesDirtyRef.current = true;
    setNotesSaveStatus('saving');
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    const targetChapterId = currentChapter.id;
    notesTimerRef.current = window.setTimeout(() => {
      notesTimerRef.current = null;
      if (notesDirtyRef.current) {
        onUpdateChapter(targetChapterId, { theoryNotes: val });
        notesDirtyRef.current = false;
        setNotesSaveStatus('saved');
      }
    }, 600);
  };

  const handleSaveNotes = () => {
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    notesDirtyRef.current = false;
    onUpdateChapter(currentChapter.id, { theoryNotes });
    setNotesSaveStatus('saved');
  };

  const allChaptersSavedCount = useMemo(() => {
    return chapters.reduce((acc, ch) => {
      return acc + (ch.bookmarks?.length || 0) + (ch.theoryNotes?.trim() ? 1 : 0);
    }, 0);
  }, [chapters]);

  const hubEntries = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    return chapters
      .map((ch) => {
        const bms = ch.bookmarks || [];
        const hasNotes = Boolean(ch.theoryNotes && ch.theoryNotes.trim().length > 0);
        if (bms.length === 0 && !hasNotes) return null;

        const matchingBookmarks =
          hubFilter === 'notes'
            ? []
            : bms.filter(
                (bm) =>
                  !q ||
                  bm.label.toLowerCase().includes(q) ||
                  ch.name.toLowerCase().includes(q) ||
                  ch.subject.toLowerCase().includes(q)
              );

        const notesMatches =
          hubFilter === 'bookmarks' || !hasNotes
            ? false
            : !q ||
              (ch.theoryNotes || '').toLowerCase().includes(q) ||
              ch.name.toLowerCase().includes(q) ||
              ch.subject.toLowerCase().includes(q);

        if (matchingBookmarks.length === 0 && !notesMatches) return null;

        return {
          chapter: ch,
          bookmarks: matchingBookmarks,
          showNotes: notesMatches,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [chapters, hubSearch, hubFilter]);

  const handleJumpToChapterTimestamp = (chapterId: string, timeSeconds?: number) => {
    if (chapterId === currentChapter.id) {
      if (typeof timeSeconds === 'number') {
        handleSeek(timeSeconds);
      }
    } else {
      if (typeof timeSeconds === 'number') {
        pendingSeekRef.current = timeSeconds;
      }
      onSelectChapter(chapterId);
    }
    setShowBookmarksHub(false);
  };

  const filteredChapters = chapters.filter(
    (c) => selectedSubjectFilter === 'All' || c.subject === selectedSubjectFilter
  );

  const curatedVideo = getCuratedVideo(currentChapter.id);

  const handlePrevChapter = () => {
    const list = filteredChapters.length > 0 ? filteredChapters : chapters;
    const currentIndex = list.findIndex((c) => c.id === currentChapter.id);
    if (currentIndex > 0) {
      onSelectChapter(list[currentIndex - 1].id);
    } else {
      onSelectChapter(list[list.length - 1].id);
    }
  };

  const handleNextChapter = () => {
    const list = filteredChapters.length > 0 ? filteredChapters : chapters;
    const currentIndex = list.findIndex((c) => c.id === currentChapter.id);
    if (currentIndex >= 0 && currentIndex < list.length - 1) {
      onSelectChapter(list[currentIndex + 1].id);
    } else {
      onSelectChapter(list[0].id);
    }
  };

  // Helper to cleanly separate main title and parenthetical subtopic metadata
  const splitChapterTitle = (fullName: string) => {
    const match = fullName.match(/^(.*?)\s*\((.*?)\)$/);
    if (match) {
      return {
        mainTitle: match[1].trim(),
        subtitle: match[2].trim(),
      };
    }
    return {
      mainTitle: fullName,
      subtitle: null,
    };
  };

  const { mainTitle, subtitle } = splitChapterTitle(currentChapter.name);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Bar with Chapter Selector */}
      <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4 sm:gap-5">
          {/* Chapter Title & Hierarchical Badges */}
          <div className="space-y-2 flex-1 min-w-0">
            {/* Top Structured Badge Row */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1.5 text-cyan-400 text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider bg-cyan-950/60 border border-cyan-800/40 px-2 py-0.5 rounded-lg">
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-400" />
                <span>Theory Mastery</span>
              </div>

              <span className={`text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-semibold border ${
                currentChapter.subject === 'Physics' ? 'bg-indigo-950/70 text-indigo-300 border-indigo-700/50' :
                currentChapter.subject === 'Chemistry' ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/50' :
                'bg-cyan-950/70 text-cyan-300 border-cyan-700/50'
              }`}>
                {currentChapter.subject}
              </span>

              <span className="text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-medium bg-white/[0.04] text-slate-300 border border-white/[0.06]">
                {currentChapter.unit}
              </span>

              <span className={`text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-bold border ${
                currentChapter.priority === 'Critical' ? 'bg-rose-950/80 text-rose-300 border-rose-700/60' :
                currentChapter.priority === 'High' ? 'bg-amber-950/80 text-amber-300 border-amber-700/60' :
                'bg-slate-800 text-slate-400 border-slate-700'
              }`}>
                {currentChapter.priority}
              </span>

              {currentChapter.strategicTier && (
                <span className="text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-mono font-medium text-cyan-300 bg-cyan-950/60 border border-cyan-800/40">
                  {currentChapter.strategicTier}
                </span>
              )}

              {currentChapter.historicalWeightage && (
                <span className="text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-mono text-slate-300 bg-white/[0.04] border border-white/[0.08]">
                  Weight: <strong className="text-white">{currentChapter.historicalWeightage}</strong> • ~{currentChapter.avgQsPerShift} Qs/Shift
                </span>
              )}

              <span className="text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg font-mono text-cyan-300 bg-white/[0.03] border border-white/[0.06]">
                Ch #{currentChapter.id.split('-')[1]}
              </span>
            </div>

            {/* Main Headline & Subtitle */}
            <div className="pt-0.5">
              <h1 className="text-lg sm:text-2xl lg:text-3xl font-bold text-white tracking-tight leading-snug break-words">
                {mainTitle}
              </h1>
              {subtitle && (
                <div className="mt-1 flex items-start gap-1.5 text-xs text-slate-300">
                  <span className="text-cyan-400 font-semibold shrink-0 text-[11px]">Key Topics:</span>
                  <span className="text-slate-300 bg-white/[0.03] border border-white/[0.06] px-2 py-0.5 rounded-md font-mono text-[11px] leading-relaxed">
                    {subtitle}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Subject Filter + Quick Jump Navigation */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 xl:self-start shrink-0 pt-0.5">
            {/* Subject Filter Pills */}
            <div className="flex rounded-xl bg-[#080c14] p-1 border border-white/[0.08] self-start sm:self-auto">
              {(['All', 'Physics', 'Chemistry', 'Mathematics'] as const).map((sub) => (
                <button
                  key={sub}
                  onClick={() => setSelectedSubjectFilter(sub)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-all ${
                    selectedSubjectFilter === sub
                      ? 'bg-cyan-500 text-slate-950 font-bold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {sub === 'Mathematics' ? 'Math' : sub === 'All' ? 'All' : sub.slice(0, 4)}
                </button>
              ))}
            </div>

            {/* Prev / Dropdown / Next Controls */}
            <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
              <button
                onClick={handlePrevChapter}
                title="Previous Chapter"
                className="p-2 rounded-xl bg-[#080c14] border border-white/[0.08] text-slate-300 hover:text-cyan-300 hover:border-white/20 transition-all shrink-0 active:scale-95"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="relative flex-1 sm:flex-initial">
                <select
                  value={currentChapter.id}
                  onChange={(e) => onSelectChapter(e.target.value)}
                  className="w-full sm:w-64 lg:w-72 bg-[#080c14] border border-white/[0.08] text-white rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-cyan-500 truncate cursor-pointer shadow-sm"
                >
                  {filteredChapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      [{c.subject.slice(0, 1)}] {c.name} ({c.theoryPercent}%)
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={handleNextChapter}
                title="Next Chapter"
                className="p-2 rounded-xl bg-[#080c14] border border-white/[0.08] text-slate-300 hover:text-cyan-300 hover:border-white/20 transition-all shrink-0 active:scale-95"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Video URL Input, Source Toggle & Offline Video Vault Trigger */}
        <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
          <div className="flex flex-col lg:flex-row gap-2.5 items-stretch">
            <div className="relative flex-1">
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                placeholder="Paste YouTube Lecture / One-Shot URL (e.g. https://www.youtube.com/watch?v=...)"
                className="w-full min-h-[44px] sm:min-h-0 bg-[#080c14] border border-white/[0.08] text-slate-100 rounded-xl pl-3 pr-20 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono"
              />
              {inputUrl && (
                <a
                  href={inputUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-cyan-400 text-[11px] flex items-center gap-1 bg-white/[0.04] hover:bg-white/[0.08] px-2 py-1 rounded-lg border border-white/[0.08] transition-colors"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveUrl}
                className="min-h-[44px] sm:min-h-0 px-3.5 py-2 bg-white/[0.05] hover:bg-white/[0.1] text-white text-xs font-semibold rounded-xl transition-all border border-white/[0.08] flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
              >
                <Save className="w-3.5 h-3.5 text-cyan-400" />
                <span>Set Video</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputUrl(curatedVideo.url);
                  setPlayerError(null);
                  setPlayerMode('online');
                  onUpdateChapter(currentChapter.id, { videoUrl: curatedVideo.url });
                }}
                title="Load curated high-yield PW Manzil / community lecture"
                className="min-h-[44px] sm:min-h-0 px-3.5 py-2 bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-700/50 text-cyan-300 text-xs font-semibold rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
              >
                <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                <span>Verified Preset</span>
              </button>

              <button
                type="button"
                onClick={() => setShowVaultPanel((v) => !v)}
                className={`col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-semibold rounded-xl transition-all flex items-center justify-center gap-1.5 border shadow-sm active:scale-95 ${
                  offlineMeta
                    ? 'bg-emerald-950/60 hover:bg-emerald-900/60 border-emerald-500/40 text-emerald-300'
                    : showVaultPanel
                    ? 'bg-indigo-950/70 border-indigo-500/50 text-indigo-200'
                    : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.08] text-slate-200'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5 shrink-0" />
                <span>{offlineMeta ? 'Offline Copy Ready' : 'Offline Video Vault'}</span>
              </button>
            </div>
          </div>

          {/* Playback Source Toggle when an offline copy is available */}
          {offlineBlobUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/30 border border-emerald-500/25 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-emerald-200">
                <Film className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate font-medium">
                  Offline copy: <strong className="text-white">{offlineMeta?.fileName}</strong>
                </span>
                {offlineMeta && (
                  <span className="font-mono text-[11px] text-emerald-300/80 tabular-nums shrink-0">
                    ({formatBytes(offlineMeta.sizeBytes)})
                  </span>
                )}
              </div>

              <div className="flex rounded-lg bg-[#080c14] p-0.5 border border-white/[0.08] shrink-0">
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => setPlayerMode('online')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    playerMode === 'online'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed'
                  }`}
                >
                  YouTube Online
                </button>
                <button
                  type="button"
                  onClick={() => setPlayerMode('offline')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    playerMode === 'offline'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Offline Vault
                </button>
              </div>
            </div>
          )}

          {/* Expandable Offline Video Vault Panel */}
          {(showVaultPanel || isDownloading || vaultError || vaultNotice) && (
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#080c14]/90 border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div>
                    <h4 className="text-xs font-bold text-white">Offline Video Vault (This Chapter)</h4>
                    <p className="text-[11px] text-slate-400">
                      Store lecture MP4/WebM files on this device to watch anywhere without internet—with auto-resume, bookmarks &amp; notes.
                    </p>
                  </div>
                </div>

                {offlineMeta && (
                  <button
                    type="button"
                    onClick={handleDeleteOfflineCopy}
                    className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Offline Copy</span>
                  </button>
                )}
              </div>

              <input
                ref={localFileInputRef}
                type="file"
                accept="video/*,.mp4,.webm,.mkv,.mov,.m4v"
                onChange={handleImportLocalVideo}
                className="hidden"
              />

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch">
                {/* Import from Device */}
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  className="md:col-span-4 min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-95"
                >
                  <Upload className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Import Video File (MP4/WebM)</span>
                </button>

                {/* Direct MP4/WebM URL Download */}
                <div className="md:col-span-8 flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={vaultUrlInput}
                    onChange={(e) => setVaultUrlInput(e.target.value)}
                    disabled={isDownloading}
                    placeholder="Or paste direct .mp4 / .webm URL to download to device..."
                    className="flex-1 min-h-[44px] sm:min-h-0 bg-slate-950 border border-white/[0.08] text-slate-100 rounded-xl px-3 py-2 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500 disabled:opacity-50"
                  />
                  {!isDownloading ? (
                    <button
                      type="button"
                      onClick={handleDownloadDirectUrl}
                      disabled={!vaultUrlInput.trim() || !isOnline}
                      className="min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 disabled:cursor-not-allowed border border-white/[0.1] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shrink-0"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Download MP4</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCancelDownload}
                      className="min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                </div>
              </div>

              {isDownloading && downloadProgress && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-cyan-300">
                    <span>Downloading into Offline Vault...</span>
                    <span>
                      {formatBytes(downloadProgress.loaded)}
                      {downloadProgress.total ? ` / ${formatBytes(downloadProgress.total)} (${Math.min(100, Math.round((downloadProgress.loaded / downloadProgress.total) * 100))}%)` : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden border border-white/[0.06]">
                    <div
                      className="h-full bg-cyan-400 transition-all"
                      style={{
                        width: downloadProgress.total
                          ? `${Math.min(100, Math.round((downloadProgress.loaded / downloadProgress.total) * 100))}%`
                          : '45%',
                      }}
                    />
                  </div>
                </div>
              )}

              {vaultNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{vaultNotice}</span>
                </div>
              )}

              {vaultError && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px] flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{vaultError}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Note: Browsers cannot extract or download raw video streams directly from YouTube links. To study offline, import an MP4/WebM saved on your phone or laptop, or download from any direct MP4 URL.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Main Study Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Left Column: Dual-Mode Player (Offline Vault HTML5 Video or YouTube Iframe) & Video Stats */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden">
            {/* Player Container */}
            <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-black border border-white/[0.08] shadow-inner flex items-center justify-center">
              {showOfflinePlayer && offlineBlobUrl ? (
                <video
                  ref={htmlVideoRef}
                  key={offlineBlobUrl}
                  src={offlineBlobUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-contain bg-black"
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    const dur = Math.round(vid.duration || 0);
                    if (dur > 0) {
                      setDuration(dur);
                      onUpdateChapter(currentChapter.id, { videoDuration: dur });
                    }
                    const resumeAt = pendingSeekRef.current ?? (currentChapter.videoCurrentTime || 0);
                    pendingSeekRef.current = null;
                    if (resumeAt > 0 && (dur === 0 || resumeAt < dur)) {
                      vid.currentTime = resumeAt;
                      setCurrentTime(Math.round(resumeAt));
                    }
                    vid.playbackRate = currentSpeed;
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={(e) => {
                    setIsPlaying(false);
                    const vid = e.currentTarget;
                    const sec = Math.round(vid.currentTime || 0);
                    const dur = Math.round(vid.duration || duration || 0);
                    savePlaybackState(sec, dur);
                  }}
                  onTimeUpdate={(e) => {
                    const vid = e.currentTarget;
                    const sec = Math.round(vid.currentTime || 0);
                    const dur = Math.round(vid.duration || duration || 0);
                    setCurrentTime(sec);
                    if (dur > 0 && dur !== duration) {
                      setDuration(dur);
                    }
                    if (dur > 0) {
                      const autoPercent = Math.min(100, Math.round((sec / dur) * 100));
                      setManualPercent(autoPercent);
                      const status = autoPercent >= 98 ? 'Completed' : autoPercent > 0 ? 'In Progress' : 'Not Started';
                      if ((sec !== lastSavedVaultSecRef.current && sec % 5 === 0) || autoPercent >= 98) {
                        lastSavedVaultSecRef.current = sec;
                        onUpdateChapter(currentChapter.id, {
                          videoCurrentTime: sec,
                          videoDuration: dur,
                          theoryPercent: autoPercent,
                          theoryStatus: status,
                        });
                      }
                    }
                  }}
                  onEnded={(e) => {
                    setIsPlaying(false);
                    const vid = e.currentTarget;
                    const dur = Math.round(vid.duration || duration || 0);
                    setManualPercent(100);
                    onUpdateChapter(currentChapter.id, {
                      videoCurrentTime: dur > 0 ? dur : currentTime,
                      videoDuration: dur > 0 ? dur : duration,
                      theoryPercent: 100,
                      theoryStatus: 'Completed',
                    });
                  }}
                />
              ) : (
                <>
                  <div
                    ref={playerContainerRef}
                    className={`w-full h-full ${!videoId || !isOnline ? 'hidden' : 'block'}`}
                  />
                  {!isOnline ? (
                    <div className="text-center p-4 sm:p-6 space-y-3 max-w-md mx-auto">
                      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
                        <WifiOff className="w-6 h-6 sm:w-7 sm:h-7" />
                      </div>
                      <h3 className="text-sm sm:text-base text-white font-semibold">You&apos;re Offline</h3>
                      <p className="text-slate-400 text-xs leading-relaxed">
                        YouTube streaming requires internet, but you can import an MP4/WebM lecture stored on your device to watch offline right here. Notes, bookmarks &amp; progress save locally and auto-sync later.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setShowVaultPanel(true);
                          localFileInputRef.current?.click();
                        }}
                        className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center gap-2 transition-all active:scale-95"
                      >
                        <Upload className="w-4 h-4 stroke-[2.5]" />
                        <span>Import Offline Video File</span>
                      </button>
                    </div>
                  ) : !videoId ? (
                    <div className="text-center p-6 space-y-3">
                      <div className="w-16 h-16 rounded-full bg-slate-800/80 flex items-center justify-center mx-auto text-cyan-400 border border-slate-700">
                        <Play className="w-8 h-8 ml-1" />
                      </div>
                      <h3 className="text-white font-semibold">No YouTube Video Configured</h3>
                      <p className="text-slate-400 text-xs max-w-md mx-auto">
                        Paste a YouTube link above, select a verified preset, or import an offline MP4 file to start tracking auto-progress.
                      </p>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {playerError && !showOfflinePlayer && isOnline && (
              <div className="mt-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-300 text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <span className="leading-relaxed">{playerError}</span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1 border-t border-amber-500/20">
                  <button
                    onClick={() => {
                      setInputUrl(curatedVideo.url);
                      setPlayerError(null);
                      onUpdateChapter(currentChapter.id, { videoUrl: curatedVideo.url });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded-lg text-xs font-semibold transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    Load Verified {curatedVideo.channel} Lecture
                  </button>
                  <a
                    href={`https://www.youtube.com/results?search_query=${encodeURIComponent(curatedVideo.searchQuery)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs transition-colors"
                  >
                    <ExternalLink className="w-3 h-3 text-slate-400" />
                    Search on YouTube
                  </a>
                </div>
              </div>
            )}

            {/* Playback Progress Indicator & Fast Action Controls */}
            <div className="mt-4 pt-3 border-t border-white/[0.08] space-y-3">
              {/* Row 1: Time, Resume button, Theory Status */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 bg-slate-950/80 px-2.5 py-1.5 rounded-xl border border-white/[0.08] text-xs font-mono tabular-nums text-cyan-300">
                    <Clock className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{formatSeconds(currentTime)}</span>
                    <span className="text-slate-600">/</span>
                    <span className="text-slate-400">{formatSeconds(duration)}</span>
                  </div>

                  {(currentChapter.videoCurrentTime ?? 0) > 0 && (
                    <button
                      onClick={() => handleSeek(currentChapter.videoCurrentTime || 0)}
                      className="min-h-[40px] sm:min-h-0 px-2.5 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 text-xs font-mono tabular-nums rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Resume ({formatSeconds(currentChapter.videoCurrentTime || 0)})</span>
                    </button>
                  )}
                </div>

                {/* Status Badge */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Theory Status:</span>
                  <span className={`text-xs px-2.5 py-1 rounded-full font-semibold border tabular-nums ${
                    currentChapter.theoryStatus === 'Completed'
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : currentChapter.theoryStatus === 'In Progress'
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      : 'bg-slate-800/80 text-slate-400 border-slate-700'
                  }`}>
                    {currentChapter.theoryStatus} ({currentChapter.theoryPercent}%)
                  </span>
                </div>
              </div>

              {/* Row 2: Built-in Playback Speed Control + 2.5x/3x Guide */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 bg-slate-950/60 border border-white/[0.06] rounded-xl text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1 mr-1">
                    <Gauge className="w-3.5 h-3.5 text-amber-400" />
                    Speed:
                  </span>
                  {(showOfflinePlayer ? [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] : [0.75, 1, 1.25, 1.5, 1.75, 2]).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => handleSetSpeed(rate)}
                      className={`min-h-[34px] sm:min-h-0 px-2 py-0.5 rounded-lg font-mono text-[11px] font-medium transition-all cursor-pointer tabular-nums ${
                        currentSpeed === rate
                          ? 'bg-amber-400 text-slate-950 font-bold shadow-sm'
                          : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white border border-white/[0.06]'
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {!showOfflinePlayer && (
                    <button
                      type="button"
                      onClick={() => setShowSpeedModal(true)}
                      className="text-[11px] text-amber-300 hover:text-amber-200 underline decoration-amber-400/40 hover:decoration-amber-300 flex items-center gap-1 cursor-pointer font-medium"
                      title="Learn why bookmarklets don't work on iframes & how to watch in 2.5x/3x"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>Need 2.5x or 3x?</span>
                    </button>
                  )}

                  {videoId && (
                    <a
                      href={`https://www.youtube.com/watch?v=${videoId}${currentTime > 0 ? `&t=${currentTime}s` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 hover:text-white text-[11px] rounded-lg transition-all flex items-center gap-1 font-mono tabular-nums"
                      title="Open video at this exact second on YouTube"
                    >
                      <ExternalLink className="w-3 h-3 text-slate-400" />
                      <span>Open on YouTube ({formatSeconds(currentTime)})</span>
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Manual Override Slider */}
            <div className="mt-4 p-3 bg-slate-950/70 border border-slate-800 rounded-xl">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-slate-300 font-medium flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-indigo-400" />
                  Manual Theory Completion Override
                </span>
                <span className="font-mono font-bold text-cyan-400">{manualPercent}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={manualPercent}
                onChange={(e) => handleManualPercentChange(Number(e.target.value))}
                className="w-full h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-400"
              />
              <div className="flex justify-between text-[10px] text-slate-500 mt-1 font-mono">
                <span>0% (Not Started)</span>
                <span>50% (Midway)</span>
                <span>100% (Fully Mastered)</span>
              </div>
            </div>
          </div>

          {/* Quick Notes for this Chapter */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-cyan-400" />
                <span>Lecture Key Takeaways & Derivation Notes</span>
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] font-mono ${
                  notesSaveStatus === 'saving' ? 'text-amber-300' : 'text-emerald-400'
                }`}>
                  {notesSaveStatus === 'saving' ? 'Saving...' : 'Saved'}
                </span>
                <button
                  onClick={handleSaveNotes}
                  className="text-xs px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold rounded transition-colors"
                >
                  Save Now
                </button>
              </div>
            </div>
            <textarea
              value={theoryNotes}
              onChange={(e) => handleNotesChange(e.target.value)}
              placeholder="Jot down key formula conditions, boundary values, standard traps, or teacher caveats (auto-saves as you type)..."
              rows={4}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-cyan-500 font-mono"
            />
          </div>
        </div>

        {/* Right Column: Bookmarks, Prereqs, and Suggested Videos */}
        <div className="lg:col-span-4 space-y-4">
          {/* Timestamp Bookmarks Card */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-cyan-400" />
                <span>Timestamp Bookmarks</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowBookmarksHub(true)}
                className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-colors"
              >
                <Library className="w-3 h-3" />
                <span>All ({allChaptersSavedCount})</span>
              </button>
            </div>

            {/* Add Bookmark form */}
            <div className="space-y-2 mb-4 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800/80">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono tabular-nums text-cyan-300 bg-slate-900 px-2 py-1 rounded border border-slate-800">
                  {formatSeconds(currentTime)}
                </span>
                <input
                  type="text"
                  value={bookmarkNote}
                  onChange={(e) => setBookmarkNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddBookmark();
                    }
                  }}
                  placeholder="e.g. Inelastic Collision Derivation"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
              <button
                onClick={handleAddBookmark}
                className="w-full py-1.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-medium rounded transition-colors flex items-center justify-center gap-1 border border-slate-700 font-mono tabular-nums"
              >
                <Bookmark className="w-3 h-3 text-cyan-400" />
                Bookmark Current Second ({formatSeconds(currentTime)})
              </button>
            </div>

            {/* Bookmark Toast Confirmation */}
            {bookmarkToast && (
              <div className="mb-2 p-2 bg-emerald-950/80 border border-emerald-500/40 rounded-lg text-emerald-300 text-[11px] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{bookmarkToast}</span>
              </div>
            )}

            {/* Bookmarks List */}
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {!currentChapter.bookmarks || currentChapter.bookmarks.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4 italic">
                  No bookmarks saved yet. Pause the lecture and bookmark key formulas!
                </p>
              ) : (
                currentChapter.bookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="flex items-center justify-between p-2 rounded-lg bg-slate-950/80 border border-slate-800 hover:border-slate-700 transition-colors text-xs"
                  >
                    <button
                      onClick={() => handleSeek(bm.timeSeconds)}
                      className="flex items-center gap-2 text-left truncate flex-1 hover:text-cyan-300"
                    >
                      <span className="font-mono text-cyan-400 bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-800/50">
                        {bm.timestampFormatted}
                      </span>
                      <span className="truncate text-slate-200">{bm.label}</span>
                    </button>
                    <button
                      onClick={() => handleDeleteBookmark(bm.id)}
                      className="text-slate-500 hover:text-rose-400 ml-2 p-1"
                      title="Delete bookmark"
                    >
                      ×
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Chapter Metadata & Prerequisites */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Info className="w-4 h-4 text-cyan-400" />
              Syllabus Context
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-800">
                <span className="text-slate-400">Subject:</span>
                <span className="font-semibold text-white">{currentChapter.subject}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-800">
                <span className="text-slate-400">Unit:</span>
                <span className="text-slate-200">{currentChapter.unit}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-800">
                <span className="text-slate-400">JEE Priority:</span>
                <span className={`font-semibold ${
                  currentChapter.priority === 'Critical' ? 'text-rose-400' :
                  currentChapter.priority === 'High' ? 'text-amber-400' : 'text-slate-300'
                }`}>
                  {currentChapter.priority}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block mb-1">Prerequisites:</span>
                <div className="flex flex-wrap gap-1.5">
                  {currentChapter.prerequisites && currentChapter.prerequisites.length > 0 ? (
                    currentChapter.prerequisites.map((p, idx) => (
                      <span
                        key={idx}
                        className="bg-slate-800 text-slate-300 px-2 py-0.5 rounded text-[11px] border border-slate-700"
                      >
                        {p}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-500 italic">None (Foundation Chapter)</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Suggested High-Yield Lectures */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-400" />
                High-Yield One-Shot Presets
              </h3>
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-400 border border-emerald-700/50">
                Verified Playable
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Click to load top community-verified, full-chapter one-shot for {currentChapter.name}:
            </p>
            <div className="space-y-2">
              <button
                onClick={() => {
                  setInputUrl(curatedVideo.url);
                  setPlayerError(null);
                  onUpdateChapter(currentChapter.id, { videoUrl: curatedVideo.url });
                }}
                className="w-full text-left p-3 rounded-xl bg-slate-950/90 border border-cyan-500/40 hover:border-cyan-400 hover:bg-slate-800/60 text-xs transition-all flex items-center justify-between group shadow-sm"
              >
                <div className="space-y-1 pr-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white group-hover:text-cyan-300 transition-colors">
                      Default Curated One-Shot
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium border ${
                      curatedVideo.badge === 'PW Manzil 2026'
                        ? 'bg-indigo-950 text-indigo-300 border-indigo-700'
                        : 'bg-cyan-950 text-cyan-300 border-cyan-800'
                    }`}>
                      {curatedVideo.badge || curatedVideo.channel}
                    </span>
                    {curatedVideo.durationEstimate && (
                      <span className="text-[10px] text-slate-400 font-mono">
                        ~{curatedVideo.durationEstimate}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-300 line-clamp-1 font-medium">
                    {curatedVideo.title}
                  </div>
                  <div className="text-[11px] text-cyan-400/90 flex items-center gap-1 font-sans">
                    <Play className="w-3 h-3 fill-cyan-400 text-cyan-400" /> Click to play inside Study Room
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-slate-500 group-hover:text-cyan-400 transition-colors shrink-0" />
              </button>

              {/* Alternative Presets for Chapters with 2 parts (e.g. Chemical vs Ionic Eq, Electrochemistry vs Redox) */}
              {curatedVideo.alternatives && curatedVideo.alternatives.map((alt, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    setInputUrl(alt.url);
                    setPlayerError(null);
                    onUpdateChapter(currentChapter.id, { videoUrl: alt.url });
                  }}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-cyan-500/40 hover:bg-slate-800/50 text-xs transition-all flex items-center justify-between group"
                >
                  <div className="space-y-0.5 pr-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-200 group-hover:text-cyan-300 transition-colors">
                        {alt.badge || 'Alternative Preset'}
                      </span>
                      {alt.durationEstimate && (
                        <span className="text-[10px] text-slate-400 font-mono">
                          ~{alt.durationEstimate}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 line-clamp-1">
                      {alt.title}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-cyan-400 transition-colors shrink-0" />
                </button>
              ))}

              {/* Official Manzil Playlist Links */}
              {currentChapter.subject === 'Physics' ? (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-cyan-400" />
                    <span>Official PW Manzil Physics Playlists:</span>
                  </div>
                  <a
                    href="https://www.youtube.com/playlist?list=PLxyGaR3hEy3ieFuXAdtlenRNcey9Cxo6I"
                    target="_blank"
                    rel="noreferrer"
                    className="w-full p-2 rounded-xl bg-cyan-950/40 border border-cyan-700/50 hover:bg-cyan-900/40 text-xs text-cyan-300 hover:text-cyan-200 transition-colors flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Play className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span className="font-semibold">Manzil 2026 Physics (Saleem &amp; RJ Sir)</span>
                    </div>
                    <span className="text-[10px] text-cyan-400 font-mono">Open ↗</span>
                  </a>
                  <a
                    href="https://www.youtube.com/playlist?list=PLxyGaR3hEy3gYPGsrnKx-XAi3yV6rocEx"
                    target="_blank"
                    rel="noreferrer"
                    className="w-full p-2 rounded-xl bg-indigo-950/40 border border-indigo-700/50 hover:bg-indigo-900/40 text-xs text-indigo-300 hover:text-indigo-200 transition-colors flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Play className="w-3 h-3 text-indigo-400 shrink-0" />
                      <span className="font-semibold">Manzil 2025 Physics (Saleem &amp; RJ Sir)</span>
                    </div>
                    <span className="text-[10px] text-indigo-400 font-mono">Open ↗</span>
                  </a>
                  <a
                    href="https://www.youtube.com/playlist?list=PLxyGaR3hEy3gvV4VbbP8pza7MtoJkGu6M"
                    target="_blank"
                    rel="noreferrer"
                    className="w-full p-2 rounded-xl bg-slate-950/80 border border-slate-700 hover:border-slate-600 text-xs text-slate-300 hover:text-white transition-colors flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Play className="w-3 h-3 text-amber-400 shrink-0" />
                      <span className="font-semibold">Manzil Comeback Physics (Detailed)</span>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">Open ↗</span>
                  </a>
                </div>
              ) : curatedVideo.playlistUrl ? (
                <a
                  href={curatedVideo.playlistUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full p-2.5 rounded-xl bg-indigo-950/40 border border-indigo-700/50 hover:bg-indigo-900/40 text-xs text-indigo-300 hover:text-indigo-200 transition-colors flex items-center justify-between"
                >
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="font-medium">{curatedVideo.playlistName || 'PW Manzil Playlist'}</span>
                  </div>
                  <span className="text-[10px] text-indigo-400 font-mono">Open Playlist ↗</span>
                </a>
              ) : null}

              <a
                href={`https://www.youtube.com/results?search_query=${encodeURIComponent(curatedVideo.searchQuery)}`}
                target="_blank"
                rel="noreferrer"
                className="w-full p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 hover:border-slate-700 hover:bg-slate-800/40 text-xs text-slate-300 hover:text-white transition-colors flex items-center justify-between"
              >
                <div className="flex items-center gap-2">
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                  <span>Search Other Lectures on YouTube</span>
                </div>
                <span className="text-[10px] text-slate-500 font-mono">Open Search ↗</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* All-Chapters Bookmarks & Notes Explorer Modal */}
      {showBookmarksHub && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md"
          onClick={() => setShowBookmarksHub(false)}
        >
          <div
            className="bg-[#0c1220] border border-white/[0.1] rounded-2xl sm:rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-white/[0.02]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                  <Library className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">All Saved Bookmarks & Notes</h3>
                  <p className="text-[11px] text-slate-400 font-mono truncate">
                    Search across all {chapters.length} chapters and jump directly to any timestamp
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowBookmarksHub(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors shrink-0"
                aria-label="Close explorer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 sm:p-4 border-b border-white/[0.06] flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={hubSearch}
                  onChange={(e) => setHubSearch(e.target.value)}
                  placeholder="Search bookmark label, note text, or chapter..."
                  className="w-full bg-[#080c14] border border-white/[0.08] text-white rounded-xl pl-8 pr-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
              <div className="flex rounded-xl bg-[#080c14] p-1 border border-white/[0.08] shrink-0">
                {(['all', 'bookmarks', 'notes'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setHubFilter(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg capitalize transition-colors ${
                      hubFilter === tab
                        ? 'bg-cyan-500 text-slate-950 font-bold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
              {hubEntries.length === 0 ? (
                <div className="text-center py-10 space-y-2 text-xs text-slate-400">
                  <Bookmark className="w-7 h-7 text-slate-600 mx-auto" />
                  <div className="font-semibold text-white">No saved bookmarks or notes found</div>
                  <p className="text-[11px] text-slate-500">
                    Add timestamp bookmarks or lecture notes in any chapter to see them organized here.
                  </p>
                </div>
              ) : (
                hubEntries.map(({ chapter, bookmarks, showNotes }) => (
                  <div
                    key={chapter.id}
                    className="bg-white/[0.02] border border-white/[0.07] rounded-xl p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-mono text-cyan-400">
                          {chapter.subject} · {chapter.unit}
                        </div>
                        <div className="text-xs sm:text-sm font-bold text-white truncate">{chapter.name}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleJumpToChapterTimestamp(chapter.id)}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-cyan-300 text-[11px] font-semibold shrink-0 border border-white/[0.08]"
                      >
                        Open
                      </button>
                    </div>

                    {bookmarks.length > 0 && (
                      <div className="space-y-1.5">
                        {bookmarks.map((bm) => (
                          <button
                            key={bm.id}
                            type="button"
                            onClick={() => handleJumpToChapterTimestamp(chapter.id, bm.timeSeconds)}
                            className="w-full flex items-center justify-between gap-2 p-2 rounded-lg bg-[#080c14] border border-white/[0.06] hover:border-cyan-500/40 text-left text-xs transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono tabular-nums text-[11px] text-cyan-400 bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-800/50 shrink-0">
                                {bm.timestampFormatted}
                              </span>
                              <span className="text-slate-200 truncate">{bm.label}</span>
                            </div>
                            <Play className="w-3 h-3 text-cyan-400 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}

                    {showNotes && chapter.theoryNotes && (
                      <div className="p-2.5 rounded-lg bg-[#080c14] border border-white/[0.06] text-[11px] text-slate-300 font-mono whitespace-pre-wrap break-words">
                        {chapter.theoryNotes}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2.5x / 3x Speed Unlocker Guide Modal */}
      {showSpeedModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setShowSpeedModal(false)}
        >
          <div 
            className="bg-[#0c1220] border border-white/[0.1] rounded-2xl sm:rounded-3xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-white/[0.08] flex items-center justify-between bg-white/[0.02]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">How to Watch at 2.5x or 3x Speed</h3>
                  <p className="text-[11px] text-slate-400 font-mono">Fast Revision & One-Shot Playback</p>
                </div>
              </div>
              <button
                onClick={() => setShowSpeedModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs leading-relaxed custom-scrollbar">
              {/* Why the bookmarklet said 'No video element found' */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-white/[0.08] space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-xs">
                  <HelpCircle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Why does your bookmarklet say "No video element found"?</span>
                </div>
                <p className="text-slate-300 text-[11px]">
                  Your bookmarklet runs <code className="px-1.5 py-0.5 rounded bg-white/[0.06] text-amber-200 font-mono text-[10px]">document.querySelectorAll('video')</code> on the main page. Because YouTube runs inside an isolated <code className="px-1.5 py-0.5 rounded bg-white/[0.06] text-cyan-200 font-mono text-[10px]">&lt;iframe&gt;</code>, browser security (<strong>Same-Origin Policy</strong>) prevents scripts on one website from accessing the video element inside a third-party frame.
                </p>
              </div>

              {/* Solution 1: Free Browser Extension (Best for in-app watching) */}
              <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-emerald-300 text-xs">
                    <span className="w-5 h-5 rounded-full bg-emerald-500/20 flex items-center justify-center text-[10px] text-emerald-300">1</span>
                    <span>Best In-App: "Video Speed Controller" Extension</span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                    Recommended
                  </span>
                </div>
                <p className="text-slate-300 text-[11px]">
                  Browser extensions have native frame-injection permissions (<code className="text-emerald-300 font-mono text-[10px]">all_frames: true</code>), so they can control YouTube video playback directly inside this webapp up to <strong>4x or even 10x</strong>!
                </p>
                <div className="p-2.5 rounded-lg bg-black/40 border border-white/[0.06] space-y-1 font-mono text-[11px]">
                  <div className="text-slate-400">• Press <kbd className="px-1.5 py-0.5 bg-slate-800 text-emerald-300 rounded border border-slate-700 font-bold">D</kbd> on your keyboard to speed up (+0.1x per press, easily reaching 2.5x or 3x).</div>
                  <div className="text-slate-400">• Press <kbd className="px-1.5 py-0.5 bg-slate-800 text-rose-300 rounded border border-slate-700 font-bold">S</kbd> to slow down.</div>
                  <div className="text-slate-400">• Press <kbd className="px-1.5 py-0.5 bg-slate-800 text-cyan-300 rounded border border-slate-700 font-bold">R</kbd> to reset back to normal 1.0x speed.</div>
                </div>
                <div className="pt-1">
                  <a
                    href="https://chromewebstore.google.com/detail/video-speed-controller/nffaoalbilbmmfgbnbgppjihopabppdk"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] transition-colors"
                  >
                    <span>Get Video Speed Controller (Chrome / Edge / Brave)</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {/* Solution 2: One-Click Open on YouTube at Current Timestamp */}
              <div className="p-3.5 rounded-xl bg-cyan-500/5 border border-cyan-500/20 space-y-2">
                <div className="flex items-center gap-2 font-bold text-cyan-300 text-xs">
                  <span className="w-5 h-5 rounded-full bg-cyan-500/20 flex items-center justify-center text-[10px] text-cyan-300">2</span>
                  <span>Use Your Bookmarklet Directly on YouTube</span>
                </div>
                <p className="text-slate-300 text-[11px]">
                  Click the <strong>"Open on YouTube"</strong> button below the video. It opens this exact lecture on YouTube at your current timestamp ({formatSeconds(currentTime)}), where your JavaScript bookmarklet works without any restrictions!
                </p>
                {videoId && (
                  <a
                    href={`https://www.youtube.com/watch?v=${videoId}${currentTime > 0 ? `&t=${currentTime}s` : ''}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-[11px] transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Launch on YouTube at {formatSeconds(currentTime)}</span>
                  </a>
                )}
              </div>

              {/* Solution 3: Native WebApp Toolbar */}
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-1">
                <div className="flex items-center gap-2 font-bold text-slate-200 text-xs">
                  <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center text-[10px] text-slate-300">3</span>
                  <span>Built-in Speed Buttons (Up to 2.0x)</span>
                </div>
                <p className="text-slate-400 text-[11px]">
                  For speeds between 0.75x and 2.0x, you don't need any extension or bookmarklet. Simply tap the <strong>0.75x, 1x, 1.25x, 1.5x, 1.75x, or 2x</strong> buttons directly below the player.
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-3 sm:p-4 border-t border-white/[0.08] flex justify-end bg-white/[0.01]">
              <button
                onClick={() => setShowSpeedModal(false)}
                className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.1] text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
