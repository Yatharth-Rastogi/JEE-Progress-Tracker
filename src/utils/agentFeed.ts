import { AppState, Chapter, Subject } from '../types/jee';
import {
  extractYouTubeVideoId as getCuratedVideoId,
  getCuratedVideo,
  getValidVideoUrlForChapter,
} from '../data/curatedVideos';
import {
  calculateMasteryPercent,
  calculateWeaknessLevel,
  compareChaptersCanonical,
  formatSeconds,
  getBasicAccuracy,
  getJeeExamCountdown,
  getPracticeGoalStats,
  getPyqAccuracy,
  safeJsonStringify,
} from './calculations';

export interface AgentApiConfig {
  token: string;
  enabled: boolean;
  includeNotes: boolean;
  includeErrorLogs: boolean;
  createdAt: string;
  lastPublishedAt?: string;
}

export function generateAgentApiToken(): string {
  const bytes = new Uint8Array(30);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Url = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `jee_${base64Url}`;
}

function parseDurationEstimateMinutes(estimate?: string): number | null {
  if (!estimate) return null;
  const hoursMatch = estimate.match(/(\d+)\s*h/i);
  const minsMatch = estimate.match(/(\d+)\s*m/i);
  const hours = hoursMatch ? parseInt(hoursMatch[1], 10) : 0;
  const mins = minsMatch ? parseInt(minsMatch[1], 10) : 0;
  const total = hours * 60 + mins;
  return total > 0 ? total : null;
}

function resolveChapterVideoMeta(ch: Chapter) {
  const curated = getCuratedVideo(ch.id);
  const trimmedUrl = ch.videoUrl?.trim();
  const videoUrl = trimmedUrl || getValidVideoUrlForChapter(ch.id, ch.videoUrl);
  const resolvedVideoId = getCuratedVideoId(videoUrl);

  let matchedEstimate: string | undefined;
  if (resolvedVideoId && resolvedVideoId === curated.videoId) {
    matchedEstimate = curated.durationEstimate;
  } else if (resolvedVideoId && Array.isArray(curated.alternatives)) {
    matchedEstimate = curated.alternatives.find((alt) => alt.videoId === resolvedVideoId)?.durationEstimate;
  }

  const playerDurationSec =
    typeof ch.videoDuration === 'number' && !isNaN(ch.videoDuration) && ch.videoDuration > 0
      ? Math.round(ch.videoDuration)
      : 0;
  const watchedSec =
    typeof ch.videoCurrentTime === 'number' && !isNaN(ch.videoCurrentTime) && ch.videoCurrentTime > 0
      ? Math.round(ch.videoCurrentTime)
      : 0;

  const videoDurationSource: 'player' | 'estimate' | null =
    playerDurationSec > 0 ? 'player' : matchedEstimate ? 'estimate' : null;
  const videoDuration =
    playerDurationSec > 0
      ? formatSeconds(playerDurationSec)
      : matchedEstimate
      ? `~${matchedEstimate}`
      : null;
  const videoDurationMinutes =
    playerDurationSec > 0
      ? Math.max(1, Math.round(playerDurationSec / 60))
      : parseDurationEstimateMinutes(matchedEstimate);
  const videoWatchedMinutes = watchedSec > 0 ? Math.round(watchedSec / 60) : 0;
  const videoRemainingMinutes =
    videoDurationMinutes !== null
      ? Math.max(0, videoDurationMinutes - videoWatchedMinutes)
      : null;

  return {
    videoUrl,
    videoDuration,
    videoDurationFormatted: playerDurationSec > 0 ? formatSeconds(playerDurationSec) : videoDuration || '00:00',
    videoDurationMinutes,
    videoDurationSource,
    videoCurrentTimeFormatted: formatSeconds(watchedSec),
    videoWatchedMinutes,
    videoRemainingMinutes,
  };
}

function summarizeChapterCompact(ch: Chapter) {
  const pyqAccuracyPercent = getPyqAccuracy(ch);
  const basicAccuracyPercent = getBasicAccuracy(ch);
  const masteryPercent = calculateMasteryPercent(ch);
  const weaknessLevel = calculateWeaknessLevel(ch);
  const revisionsDone = [ch.revision1, ch.revision2, ch.revision3].filter(Boolean).length;
  const videoMeta = resolveChapterVideoMeta(ch);

  return {
    id: ch.id,
    subject: ch.subject,
    unit: ch.unit,
    name: ch.name,
    priority: ch.priority,
    strategicTier: ch.strategicTier || null,
    historicalWeightage: ch.historicalWeightage || null,
    avgQsPerShift: ch.avgQsPerShift || null,
    theoryStatus: ch.theoryStatus,
    theoryPercent: ch.theoryPercent || 0,
    videoUrl: videoMeta.videoUrl,
    videoDuration: videoMeta.videoDuration,
    videoDurationMinutes: videoMeta.videoDurationMinutes,
    videoDurationSource: videoMeta.videoDurationSource,
    videoWatchedMinutes: videoMeta.videoWatchedMinutes,
    basicAttempted: ch.basicAttempted || 0,
    basicAccuracyPercent,
    pyqAttempted: ch.pyqAttempted || 0,
    pyqCorrect: ch.pyqCorrect || 0,
    genuineSolves: ch.genuineSolves || 0,
    pyqAccuracyPercent,
    masteryPercent,
    weaknessLevel,
    revisionsDone,
    lastUpdated: ch.lastUpdated || null,
  };
}

export function buildAgentStatusSnapshot(
  state: AppState,
  options: { includeNotes: boolean; includeErrorLogs: boolean }
): string {
  const chapters = [...(state.chapters || [])].sort(compareChaptersCanonical);
  const compactChapters = chapters.map(summarizeChapterCompact);
  const totalChapters = compactChapters.length || 1;

  const overallMasteryPercent = Math.round(
    compactChapters.reduce((sum, c) => sum + c.masteryPercent, 0) / totalChapters
  );
  const averageTheoryPercent = Math.round(
    compactChapters.reduce((sum, c) => sum + c.theoryPercent, 0) / totalChapters
  );

  const completedChaptersCount = compactChapters.filter((c) => c.theoryPercent >= 98).length;
  const inProgressChaptersCount = compactChapters.filter((c) => c.theoryPercent > 0 && c.theoryPercent < 98).length;
  const notStartedChaptersCount = compactChapters.filter((c) => c.theoryPercent === 0).length;

  const weaknessDistribution = {
    strong: compactChapters.filter((c) => c.weaknessLevel === 'Strong').length,
    moderate: compactChapters.filter((c) => c.weaknessLevel === 'Moderate').length,
    weak: compactChapters.filter((c) => c.weaknessLevel === 'Weak').length,
    veryWeak: compactChapters.filter((c) => c.weaknessLevel === 'Very Weak').length,
  };

  const dailyGoalQuestions = state.dailyGoalQuestions || 40;
  const targetExamYear = state.targetExamYear || 2026;
  const { attemptedToday, streakDays } = getPracticeGoalStats(state.practiceSessions || []);
  const examCountdown = getJeeExamCountdown(targetExamYear);

  const subjectNames: Subject[] = ['Physics', 'Chemistry', 'Mathematics'];
  const subjects = subjectNames.map((sub) => {
    const list = compactChapters.filter((c) => c.subject === sub);
    const count = list.length || 1;
    const pyqAttempted = list.reduce((s, c) => s + c.pyqAttempted, 0);
    const pyqCorrect = list.reduce((s, c) => s + c.pyqCorrect, 0);
    const basicAttempted = list.reduce((s, c) => s + c.basicAttempted, 0);
    const rawList = chapters.filter((c) => c.subject === sub);
    const basicCorrect = rawList.reduce((s, c) => s + (c.basicCorrect || 0), 0);

    return {
      subject: sub,
      chapterCount: list.length,
      masteryPercent: Math.round(list.reduce((s, c) => s + c.masteryPercent, 0) / count),
      theoryPercent: Math.round(list.reduce((s, c) => s + c.theoryPercent, 0) / count),
      pyqAttempted,
      pyqAccuracyPercent: pyqAttempted > 0 ? Math.round((pyqCorrect / pyqAttempted) * 100) : 0,
      basicAttempted,
      basicAccuracyPercent: basicAttempted > 0 ? Math.round((basicCorrect / basicAttempted) * 100) : 0,
      strongCount: list.filter((c) => c.weaknessLevel === 'Strong').length,
      weakOrVeryWeakCount: list.filter(
        (c) => c.weaknessLevel === 'Weak' || c.weaknessLevel === 'Very Weak'
      ).length,
    };
  });

  const priorityRank: Record<string, number> = { Critical: 0, High: 1, Medium: 2 };
  const criticalAndHighWeakChapters = compactChapters
    .filter(
      (c) =>
        (c.priority === 'Critical' || c.priority === 'High') &&
        (c.weaknessLevel === 'Very Weak' || c.weaknessLevel === 'Weak')
    )
    .sort((a, b) => {
      const pDiff = (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9);
      if (pDiff !== 0) return pDiff;
      return a.masteryPercent - b.masteryPercent;
    })
    .slice(0, 15);

  const dueForRevision = chapters
    .filter((c) => (c.theoryPercent || 0) >= 50 && (!c.revision1 || !c.revision2 || !c.revision3))
    .map((c) => {
      const nextRevisionStep = !c.revision1
        ? 'Revision 1 (24h/Initial)'
        : !c.revision2
        ? 'Revision 2 (7-Day)'
        : 'Revision 3 (Final Exam Cycle)';
      return {
        id: c.id,
        subject: c.subject,
        name: c.name,
        priority: c.priority,
        masteryPercent: calculateMasteryPercent(c),
        nextRevisionStep,
      };
    })
    .sort((a, b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9))
    .slice(0, 15);

  const inProgressLectures = chapters
    .filter((c) => ((c.theoryPercent || 0) > 0 || (c.videoCurrentTime || 0) > 0) && (c.theoryPercent || 0) < 98)
    .map((c) => {
      const videoMeta = resolveChapterVideoMeta(c);
      return {
        id: c.id,
        subject: c.subject,
        name: c.name,
        theoryPercent: c.theoryPercent || 0,
        videoUrl: videoMeta.videoUrl,
        videoCurrentTimeFormatted: videoMeta.videoCurrentTimeFormatted,
        videoDurationFormatted: videoMeta.videoDurationFormatted,
        videoDuration: videoMeta.videoDuration,
        videoDurationMinutes: videoMeta.videoDurationMinutes,
        videoDurationSource: videoMeta.videoDurationSource,
        videoRemainingMinutes: videoMeta.videoRemainingMinutes,
      };
    })
    .slice(0, 20);

  const activeCh =
    chapters.find((c) => c.id === state.activeChapterIdForStudyRoom) || chapters[0] || null;
  const activeVideoMeta = activeCh ? resolveChapterVideoMeta(activeCh) : null;
  const activeStudyRoomChapter =
    activeCh && activeVideoMeta
      ? {
          id: activeCh.id,
          subject: activeCh.subject,
          name: activeCh.name,
          theoryPercent: activeCh.theoryPercent || 0,
          videoUrl: activeVideoMeta.videoUrl,
          videoCurrentTimeFormatted: activeVideoMeta.videoCurrentTimeFormatted,
          videoDurationFormatted: activeVideoMeta.videoDurationFormatted,
          videoDuration: activeVideoMeta.videoDuration,
          videoDurationMinutes: activeVideoMeta.videoDurationMinutes,
          videoDurationSource: activeVideoMeta.videoDurationSource,
          videoRemainingMinutes: activeVideoMeta.videoRemainingMinutes,
        }
      : null;

  const recentPracticeSessions = (state.practiceSessions || []).slice(0, 12).map((s) => {
    const setSizeTracked =
      typeof s.totalQuestions === 'number' && s.totalQuestions >= s.attempted && s.totalQuestions > 0;
    const totalQuestions = setSizeTracked ? s.totalQuestions! : null;
    const skipped = totalQuestions !== null ? Math.max(0, totalQuestions - s.attempted) : null;
    const durationMinutes =
      typeof s.durationMinutes === 'number' && s.durationMinutes > 0 ? s.durationMinutes : null;
    const avgSecondsPerQuestion =
      durationMinutes !== null && s.attempted > 0
        ? Math.round((durationMinutes * 60) / s.attempted)
        : null;
    return {
      date: s.date,
      chapterId: s.chapterId,
      chapterName: s.chapterName,
      subject: s.subject,
      type: s.type,
      source: s.source,
      setSizeTracked,
      totalQuestions,
      attempted: s.attempted,
      skipped,
      attemptRatePercent:
        totalQuestions !== null && totalQuestions > 0
          ? Math.round((s.attempted / totalQuestions) * 100)
          : null,
      correct: s.correct,
      wrong: s.wrong,
      accuracy: s.accuracy,
      score: s.score,
      maxScore: totalQuestions !== null ? totalQuestions * 4 : null,
      durationMinutes,
      avgSecondsPerQuestion,
      genuineSolves: s.genuineSolves,
      guessCorrect: s.guessCorrect || 0,
      guessWrong: s.guessWrong || 0,
    };
  });

  const mocks = state.mockTests || [];
  const totalMocksTaken = mocks.length;
  const averageScore =
    totalMocksTaken > 0
      ? Math.round(mocks.reduce((s, m) => s + m.totalScore, 0) / totalMocksTaken)
      : 0;
  const bestScore =
    totalMocksTaken > 0 ? Math.max(...mocks.map((m) => m.totalScore)) : 0;
  const averageAccuracyPercent =
    totalMocksTaken > 0
      ? Math.round(mocks.reduce((s, m) => s + m.overallAccuracy, 0) / totalMocksTaken)
      : 0;

  const recentMocks = mocks.slice(0, 8).map((m) => {
    const subTotalSum =
      (m.physics?.totalQuestions || 0) +
      (m.chemistry?.totalQuestions || 0) +
      (m.maths?.totalQuestions || 0);
    const totalQuestions =
      typeof m.totalQuestions === 'number' && m.totalQuestions >= m.totalAttempted
        ? m.totalQuestions
        : subTotalSum >= m.totalAttempted && subTotalSum > 0
        ? subTotalSum
        : null;
    const skipped = totalQuestions !== null ? Math.max(0, totalQuestions - m.totalAttempted) : null;
    const totalGuessCorrect =
      (m.physics?.guessCorrect || 0) +
      (m.chemistry?.guessCorrect || 0) +
      (m.maths?.guessCorrect || 0);

    return {
      title: m.title,
      date: m.date,
      testType: m.testType,
      durationMinutes: m.durationMinutes,
      timeTakenMinutes:
        typeof m.timeTakenMinutes === 'number' && m.timeTakenMinutes > 0
          ? m.timeTakenMinutes
          : null,
      totalQuestions,
      totalAttempted: m.totalAttempted,
      skipped,
      attemptRatePercent:
        totalQuestions !== null && totalQuestions > 0
          ? Math.round((m.totalAttempted / totalQuestions) * 100)
          : null,
      totalScore: m.totalScore,
      trueScoreWithoutGuesses: m.totalScore - totalGuessCorrect * 4,
      maxScore: m.maxScore,
      overallAccuracy: m.overallAccuracy,
      physicsScore: m.physics?.score ?? 0,
      physicsTimeMinutes: m.physics?.timeMinutes ?? null,
      chemistryScore: m.chemistry?.score ?? 0,
      chemistryTimeMinutes: m.chemistry?.timeMinutes ?? null,
      mathsScore: m.maths?.score ?? 0,
      mathsTimeMinutes: m.maths?.timeMinutes ?? null,
    };
  });

  const errorLogs = state.errorLogs || [];
  const unresolved = errorLogs.filter((e) => !e.resolved);
  const byErrorType: Record<string, number> = {};
  for (const e of unresolved) {
    byErrorType[e.errorType] = (byErrorType[e.errorType] || 0) + 1;
  }

  const errorLogSummary = {
    totalLogged: errorLogs.length,
    unresolvedCount: unresolved.length,
    resolvedCount: errorLogs.length - unresolved.length,
    byErrorType,
    ...(options.includeErrorLogs
      ? {
          unresolvedItems: unresolved.slice(0, 25).map((e) => ({
            chapterId: e.chapterId,
            chapterName: e.chapterName,
            subject: e.subject,
            errorType: e.errorType,
            questionSource: e.questionSource,
            correctConcept: e.correctConcept.slice(0, 400),
            actionItem: e.actionItem.slice(0, 400),
            loggedAt: e.loggedAt,
          })),
        }
      : {}),
  };

  const studyNotesAndBookmarks = options.includeNotes
    ? chapters
        .filter((c) => (c.bookmarks && c.bookmarks.length > 0) || Boolean(c.theoryNotes?.trim()))
        .slice(0, 40)
        .map((c) => ({
          chapterId: c.id,
          subject: c.subject,
          chapterName: c.name,
          bookmarks: (c.bookmarks || []).slice(0, 20).map((bm) => ({
            timestamp: bm.timestampFormatted,
            label: bm.label.slice(0, 200),
          })),
          theoryNotes: c.theoryNotes ? c.theoryNotes.slice(0, 1200) : '',
        }))
    : undefined;

  const payload = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    overview: {
      targetExamYear,
      examCountdown: {
        daysLeft: examCountdown.daysLeft,
        sessionLabel: examCountdown.sessionLabel,
        targetDateLabel: examCountdown.targetDateLabel,
      },
      dailyGoalQuestions,
      attemptedToday,
      dailyGoalProgressPercent: Math.min(
        100,
        Math.round((attemptedToday / Math.max(1, dailyGoalQuestions)) * 100)
      ),
      streakDays,
      totalChapters: compactChapters.length,
      overallMasteryPercent,
      averageTheoryPercent,
      completedChaptersCount,
      inProgressChaptersCount,
      notStartedChaptersCount,
      weaknessDistribution,
    },
    subjects,
    priorityFocus: {
      criticalAndHighWeakChapters,
      dueForRevision,
      inProgressLectures,
      activeStudyRoomChapter,
    },
    recentPracticeSessions,
    mockTests: {
      totalMocksTaken,
      averageScore,
      bestScore,
      averageAccuracyPercent,
      recentMocks,
    },
    errorLogSummary,
    ...(studyNotesAndBookmarks ? { studyNotesAndBookmarks } : {}),
    allChaptersCompact: compactChapters,
  };

  let serialized = safeJsonStringify(payload);
  if (serialized.length > 360000 && payload.studyNotesAndBookmarks) {
    delete payload.studyNotesAndBookmarks;
    serialized = safeJsonStringify(payload);
  }
  if (serialized.length > 360000) {
    payload.allChaptersCompact = compactChapters.map(({ videoUrl: _u, videoDurationSource: _s, ...rest }) => ({
      ...rest,
      videoUrl: '',
      videoDurationSource: null,
    }));
    serialized = safeJsonStringify(payload);
  }
  return serialized;
}
