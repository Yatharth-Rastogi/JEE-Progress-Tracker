import { Chapter, WeaknessLevel } from '../types/jee';

export function getBasicAccuracy(chapter: Pick<Chapter, 'basicAttempted' | 'basicCorrect'>): number {
  if (!chapter.basicAttempted || chapter.basicAttempted === 0) return 0;
  return Math.min(100, Math.round((chapter.basicCorrect / chapter.basicAttempted) * 100));
}

export function getPyqAccuracy(chapter: Pick<Chapter, 'pyqAttempted' | 'pyqCorrect'>): number {
  if (!chapter.pyqAttempted || chapter.pyqAttempted === 0) return 0;
  return Math.min(100, Math.round((chapter.pyqCorrect / chapter.pyqAttempted) * 100));
}

export function getGenuineSolvesPercent(chapter: Pick<Chapter, 'pyqAttempted' | 'genuineSolves'>): number {
  if (!chapter.pyqAttempted || chapter.pyqAttempted === 0) return 0;
  return Math.min(100, Math.round((chapter.genuineSolves / chapter.pyqAttempted) * 100));
}

/**
 * Weakness Level rule:
 * - Very Weak:
 *   - Untouched or early theory (< 50% theory) with 0 or minimal practice (< 5 questions)
 *   - Practiced with severe failure (accuracy < 40% or >= 6 errors)
 * - Weak:
 *   - Partial or completed theory (>= 50%) but 0 questions practiced (untested in exam conditions)
 *   - Practiced with low accuracy (accuracy < 55% or > 3 errors)
 *   - Minimal question sample (< 5 questions) even if theory >= 50%
 * - Moderate:
 *   - Substantial theory (>= 50%) AND verified practice (>= 5 questions solved with >= 55% accuracy and no severe errors)
 * - Strong:
 *   - High mastery (>= 50% theory, >= 10 PYQs attempted with >= 75% accuracy and >= 10 genuine solves)
 */
export function calculateWeaknessLevel(
  chapter: Pick<Chapter, 'pyqAttempted' | 'pyqCorrect' | 'genuineSolves'> & {
    basicAttempted?: number;
    basicCorrect?: number;
    theoryPercent?: number;
    theoryStatus?: string;
  }
): WeaknessLevel {
  const pyqAttempted = chapter.pyqAttempted || 0;
  const pyqCorrect = chapter.pyqCorrect || 0;
  const genuineSolves = chapter.genuineSolves || 0;
  const basicAttempted = chapter.basicAttempted || 0;
  const basicCorrect = chapter.basicCorrect || 0;
  const theoryPercent = chapter.theoryPercent || 0;

  const totalAttempted = pyqAttempted + basicAttempted;
  const totalCorrect = pyqCorrect + basicCorrect;
  const pyqAccuracy = pyqAttempted > 0 ? (pyqCorrect / pyqAttempted) * 100 : 0;
  const overallAccuracy = totalAttempted > 0 ? (totalCorrect / totalAttempted) * 100 : 0;
  const pyqErrorCount = pyqAttempted - pyqCorrect;
  const totalErrorCount = totalAttempted - totalCorrect;

  // 1. Zero Questions Practiced
  if (totalAttempted === 0) {
    // If student hasn't reached at least 50% theory, it is Very Weak
    if (theoryPercent < 50) {
      return 'Very Weak';
    }
    // If theory is >= 50% but 0 questions have been tested, it remains Weak (needs practice)
    return 'Weak';
  }

  // 2. High Mastery: At least 10 PYQs with >= 75% accuracy and >= 10 genuine solves, plus solid theory
  if (theoryPercent >= 50 && pyqAttempted >= 10 && pyqAccuracy >= 75 && genuineSolves >= 10) {
    return 'Strong';
  }

  // 3. Severe Practice Issues (Accuracy < 40% or >= 6 errors)
  if (
    (pyqAttempted > 0 && pyqAccuracy < 40) ||
    (totalAttempted >= 5 && overallAccuracy < 40) ||
    pyqErrorCount >= 6 ||
    totalErrorCount >= 6
  ) {
    return 'Very Weak';
  }

  // 4. Low Accuracy / Noticeable Struggle (Accuracy < 55% or > 3 errors)
  if (
    (pyqAttempted > 0 && pyqAccuracy < 55) ||
    (totalAttempted >= 5 && overallAccuracy < 55) ||
    pyqErrorCount > 3 ||
    totalErrorCount > 3
  ) {
    return 'Weak';
  }

  // 5. Minimal Practice Sample Size (< 5 questions attempted)
  if (totalAttempted < 5) {
    return theoryPercent < 50 ? 'Very Weak' : 'Weak';
  }

  // 6. Moderate: Decent theory (>= 50%) AND at least 5 questions solved with >= 55% accuracy
  if (theoryPercent >= 50 && overallAccuracy >= 55) {
    return 'Moderate';
  }

  return theoryPercent < 50 ? 'Very Weak' : 'Weak';
}

/**
 * Overall Mastery % formula:
 * Mastery % = (0.3 * Theory %) + (0.3 * Basic Q Accuracy %) + (0.4 * PYQ Accuracy %)
 */
export function calculateMasteryPercent(chapter: Chapter): number {
  const theory = Math.min(100, Math.max(0, chapter.theoryPercent || 0));
  const basicAcc = getBasicAccuracy(chapter);
  const pyqAcc = getPyqAccuracy(chapter);

  const mastery = (0.3 * theory) + (0.3 * basicAcc) + (0.4 * pyqAcc);
  return Math.min(100, Math.max(0, Math.round(mastery)));
}

/**
 * Calculate JEE Score: +4 for correct, -1 for wrong
 */
export function calculateJeeScore(correct: number, wrong: number): number {
  return (correct * 4) - (wrong * 1);
}

/**
 * Extracts YouTube Video ID from any standard URL
 */
export function extractYouTubeVideoId(url: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  
  // Standard full or short patterns
  // https://www.youtube.com/watch?v=dQw4w9WgXcQ
  // https://youtu.be/dQw4w9WgXcQ
  // https://www.youtube.com/embed/dQw4w9WgXcQ
  // https://www.youtube.com/shorts/dQw4w9WgXcQ
  // https://www.youtube.com/live/dQw4w9WgXcQ
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|shorts\/|live\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = trimmed.match(regExp);

  if (match && match[2].length === 11) {
    return match[2];
  }
  
  // If user pasted pure 11-char ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Formats seconds into HH:MM:SS or MM:SS
 */
export function formatSeconds(totalSeconds: number): string {
  if (isNaN(totalSeconds) || totalSeconds <= 0) return '00:00';
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);

  const pad = (n: number) => n.toString().padStart(2, '0');

  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Formats a minute duration cleanly (e.g. "45m", "1h 20m", "3h")
 */
export function formatDurationMinutes(minutes?: number | null): string {
  if (typeof minutes !== 'number' || isNaN(minutes) || minutes <= 0) return '';
  const rounded = Math.round(minutes);
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

/**
 * Computes and formats average time per attempted question (e.g. "1.8m/Q" or "45s/Q")
 */
export function formatQuestionPace(durationMinutes?: number | null, attempted?: number): string {
  if (
    typeof durationMinutes !== 'number' ||
    isNaN(durationMinutes) ||
    durationMinutes <= 0 ||
    !attempted ||
    attempted <= 0
  ) {
    return '';
  }
  const avgSec = Math.round((durationMinutes * 60) / attempted);
  if (avgSec < 90) {
    return `${avgSec}s/Q`;
  }
  const avgMins = (durationMinutes / attempted).toFixed(1).replace(/\.0$/, '');
  return `${avgMins}m/Q`;
}

/**
 * Safely stringifies an object without throwing TypeError: Converting circular structure to JSON.
 * Ignores circular references and DOM nodes/React fibers.
 */
function isDomOrFiberNode(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (
    typeof window !== 'undefined' &&
    (value instanceof Element || value instanceof Node || value instanceof Window)
  ) {
    return true;
  }
  return 'nodeType' in value || 'stateNode' in value;
}

function sanitizeForJson(value: unknown, ancestors: WeakSet<object>): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  if (isDomOrFiberNode(value)) {
    return undefined;
  }
  if (ancestors.has(value)) {
    return undefined;
  }
  const maybeToJson = (value as { toJSON?: () => unknown }).toJSON;
  if (typeof maybeToJson === 'function') {
    return maybeToJson.call(value);
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => {
        const sanitized = sanitizeForJson(item, ancestors);
        return sanitized === undefined ? null : sanitized;
      });
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const sanitized = sanitizeForJson(v, ancestors);
      if (sanitized !== undefined) {
        out[k] = sanitized;
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

export function safeJsonStringify(obj: any, indent?: number): string {
  const sanitized = sanitizeForJson(obj, new WeakSet<object>());
  return JSON.stringify(sanitized, null, indent);
}

/**
 * Returns local YYYY-MM-DD date string
 */
export function getTodayLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Computes questions attempted today and active consecutive practice streak (in days)
 */
export function getPracticeGoalStats(
  practiceSessions: { date: string; attempted: number }[]
): { attemptedToday: number; streakDays: number } {
  if (!Array.isArray(practiceSessions) || practiceSessions.length === 0) {
    return { attemptedToday: 0, streakDays: 0 };
  }

  const todayStr = getTodayLocalDateString();
  const byDate = new Map<string, number>();

  for (const s of practiceSessions) {
    if (!s.date) continue;
    byDate.set(s.date, (byDate.get(s.date) || 0) + (s.attempted || 0));
  }

  const attemptedToday = byDate.get(todayStr) || 0;

  // Count consecutive days with at least 1 question starting from today (or yesterday if today hasn't started yet)
  let streakDays = 0;
  const cursor = new Date();
  if (!byDate.has(todayStr)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (byDate.has(getTodayLocalDateString(cursor))) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
    if (streakDays > 3650) break;
  }

  return { attemptedToday, streakDays };
}

/**
 * Calculates days remaining until JEE Main Session 1 (Jan 22) and Session 2 (Apr 2) for targetExamYear
 */
export function getJeeExamCountdown(targetExamYear: number): {
  daysLeft: number;
  sessionLabel: string;
  targetDateLabel: string;
  isPast: boolean;
} {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const year = targetExamYear || 2026;

  const session1 = new Date(year, 0, 22); // Jan 22
  const session2 = new Date(year, 3, 2);  // Apr 2

  const msPerDay = 1000 * 60 * 60 * 24;

  if (todayStart <= session1) {
    return {
      daysLeft: Math.ceil((session1.getTime() - todayStart.getTime()) / msPerDay),
      sessionLabel: `JEE Main ${year} · Session 1`,
      targetDateLabel: `Jan 22, ${year}`,
      isPast: false,
    };
  }

  if (todayStart <= session2) {
    return {
      daysLeft: Math.ceil((session2.getTime() - todayStart.getTime()) / msPerDay),
      sessionLabel: `JEE Main ${year} · Session 2`,
      targetDateLabel: `Apr 2, ${year}`,
      isPast: false,
    };
  }

  return {
    daysLeft: 0,
    sessionLabel: `JEE ${year} Window Completed`,
    targetDateLabel: `Apr ${year}`,
    isPast: true,
  };
}

/**
 * Canonical sort key for chapters: Physics (1) -> Chemistry (2) -> Mathematics (3), then numeric suffix
 */
export function compareChaptersCanonical(a: Pick<Chapter, 'id' | 'subject'>, b: Pick<Chapter, 'id' | 'subject'>): number {
  const subjectRank: Record<string, number> = {
    Physics: 1,
    Chemistry: 2,
    Mathematics: 3,
  };
  const rankDiff = (subjectRank[a.subject] || 99) - (subjectRank[b.subject] || 99);
  if (rankDiff !== 0) return rankDiff;

  const numA = parseInt(a.id.split('-')[1] || '0', 10);
  const numB = parseInt(b.id.split('-')[1] || '0', 10);
  if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
    return numA - numB;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Returns UTF-8 byte length of a string
 */
export function getUtf8ByteSize(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
}

/**
 * Validates and normalizes an external URL, strictly permitting only http: and https: schemes
 * to block javascript:, data:, vbscript:, and file: injection vectors.
 */
export function sanitizeHttpUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively clones plain JSON data while stripping prototype-polluting keys
 */
export function stripUnsafeObjectKeys<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUnsafeObjectKeys(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (UNSAFE_OBJECT_KEYS.has(k)) continue;
    clean[k] = stripUnsafeObjectKeys(v);
  }
  return clean as T;
}

