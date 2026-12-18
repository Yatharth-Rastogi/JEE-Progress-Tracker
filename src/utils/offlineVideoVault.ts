export interface OfflineVideoMeta {
  chapterId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sourceType: 'file' | 'url';
  sourceUrl?: string;
  savedAt: string;
}

export interface OfflineVideoRecord extends OfflineVideoMeta {
  blob: Blob;
}

const DB_NAME = 'jee_offline_video_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'videos';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'chapterId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open Offline Video Vault database.'));
  });
}

function stripBlob(record: OfflineVideoRecord): OfflineVideoMeta {
  const { blob: _blob, ...meta } = record;
  return meta;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export async function saveOfflineVideoFile(chapterId: string, file: File): Promise<OfflineVideoMeta> {
  const isVideo =
    file.type.startsWith('video/') ||
    /\.(mp4|webm|mkv|mov|m4v|ogg)$/i.test(file.name);
  if (!isVideo) {
    throw new Error('Please choose a valid video file (.mp4, .webm, .mkv, .mov).');
  }

  const record: OfflineVideoRecord = {
    chapterId,
    fileName: file.name,
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    sourceType: 'file',
    savedAt: new Date().toISOString(),
    blob: file,
  };

  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve(stripBlob(record));
    };
    tx.onerror = () => {
      const err = tx.error;
      db.close();
      if (err && (err.name === 'QuotaExceededError' || err.message?.toLowerCase().includes('quota'))) {
        reject(new Error('Device storage quota exceeded. Free up space or remove unused offline videos.'));
      } else {
        reject(err || new Error('Failed to store video in device vault.'));
      }
    };
  });
}

export function isYouTubeHostUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    );
  } catch {
    return false;
  }
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match172 = host.match(/^172\.(\d{1,3})\./);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  return false;
}

export async function downloadOfflineVideoFromUrl(
  chapterId: string,
  rawUrl: string,
  onProgress?: (loadedBytes: number, totalBytes?: number) => void,
  signal?: AbortSignal
): Promise<OfflineVideoMeta> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Please enter a direct MP4 or WebM video URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Include https:// at the start.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure HTTPS video URLs can be downloaded.');
  }

  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error('Local or private network URLs are blocked for security.');
  }

  if (isYouTubeHostUrl(trimmed)) {
    throw new Error(
      'YouTube links cannot be downloaded directly inside a browser due to YouTube playback restrictions. Download the lecture file onto your device and use "Import Video File", or paste a direct .mp4 / .webm URL.'
    );
  }

  let response: Response;
  try {
    response = await fetch(trimmed, { mode: 'cors', signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Download cancelled.');
    }
    throw new Error(
      'Could not download from this URL (network error or CORS blocked by host). Try downloading the MP4 on your device and using "Import Video File".'
    );
  }

  if (!response.ok) {
    throw new Error(`Server returned HTTP ${response.status}. Verify the link is publicly downloadable.`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(
      'This URL points to a webpage rather than a raw video stream. Use a direct .mp4 / .webm file URL or import a local video file.'
    );
  }

  const totalHeader = response.headers.get('content-length');
  const totalBytes = totalHeader ? parseInt(totalHeader, 10) : undefined;

  let blob: Blob;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        onProgress?.(loadedBytes, Number.isFinite(totalBytes) ? totalBytes : undefined);
      }
    }

    const mime = contentType.startsWith('video/')
      ? contentType.split(';')[0]
      : trimmed.toLowerCase().includes('.webm')
      ? 'video/webm'
      : 'video/mp4';
    blob = new Blob(chunks as BlobPart[], { type: mime });
  } else {
    blob = await response.blob();
    onProgress?.(blob.size, blob.size);
  }

  if (blob.size < 1024) {
    throw new Error('Downloaded file was empty or invalid.');
  }

  const pathPart = parsed.pathname.split('/').filter(Boolean).pop() || '';
  const fallbackName = pathPart && /\.[a-z0-9]{2,5}$/i.test(pathPart)
    ? decodeURIComponent(pathPart)
    : `${chapterId}-lecture.${blob.type.includes('webm') ? 'webm' : 'mp4'}`;

  const record: OfflineVideoRecord = {
    chapterId,
    fileName: fallbackName,
    mimeType: blob.type || 'video/mp4',
    sizeBytes: blob.size,
    sourceType: 'url',
    sourceUrl: trimmed,
    savedAt: new Date().toISOString(),
    blob,
  };

  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve(stripBlob(record));
    };
    tx.onerror = () => {
      const err = tx.error;
      db.close();
      if (err && (err.name === 'QuotaExceededError' || err.message?.toLowerCase().includes('quota'))) {
        reject(new Error('Device storage quota exceeded while saving downloaded video.'));
      } else {
        reject(err || new Error('Failed to save downloaded video to IndexedDB.'));
      }
    };
  });
}

export async function getOfflineVideo(chapterId: string): Promise<OfflineVideoRecord | null> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(chapterId);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as OfflineVideoRecord) || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function getOfflineVideoMeta(chapterId: string): Promise<OfflineVideoMeta | null> {
  const rec = await getOfflineVideo(chapterId);
  return rec ? stripBlob(rec) : null;
}

export async function listOfflineVideosMeta(): Promise<OfflineVideoMeta[]> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        const records = (req.result as OfflineVideoRecord[]) || [];
        resolve(records.map(stripBlob));
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return [];
  }
}

export async function deleteOfflineVideo(chapterId: string): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(chapterId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to remove offline video.'));
    };
  });
}

export async function clearAllOfflineVideos(): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to clear offline video vault.'));
    };
  });
}

export async function getStorageQuotaEstimate(): Promise<{ usageBytes: number; quotaBytes: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return null;
  }
  try {
    const est = await navigator.storage.estimate();
    return {
      usageBytes: est.usage || 0,
      quotaBytes: est.quota || 0,
    };
  } catch {
    return null;
  }
}
