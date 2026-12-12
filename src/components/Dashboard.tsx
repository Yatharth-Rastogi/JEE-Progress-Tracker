import React, { useMemo, useState } from 'react';
import { 
  Trophy, Target, Flame, Brain, CheckCircle2,
  ArrowRight, Play, PlusCircle, Clock, Zap, BookCheck, TrendingUp,
  BarChart3, ShieldAlert, Sparkles, CalendarClock
} from 'lucide-react';
import { Chapter, MockTest, PracticeSession, Subject } from '../types/jee';
import { 
  calculateMasteryPercent, calculateWeaknessLevel, 
  getPyqAccuracy, getPracticeGoalStats, getJeeExamCountdown 
} from '../utils/calculations';

interface DashboardProps {
  chapters: Chapter[];
  practiceSessions: PracticeSession[];
  mockTests: MockTest[];
  dailyGoalQuestions: number;
  targetExamYear: number;
  onOpenStudyRoom: (chapterId: string) => void;
  onOpenQuickLogModal: (chapterId?: string) => void;
  onNavigateTab: (tabIndex: number) => void;
  onUpdateChapter: (chapterId: string, updates: Partial<Chapter>) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  chapters,
  practiceSessions,
  mockTests,
  dailyGoalQuestions,
  targetExamYear,
  onOpenStudyRoom,
  onOpenQuickLogModal,
  onNavigateTab,
  onUpdateChapter,
}) => {
  const [hoveredMockIdx, setHoveredMockIdx] = useState<number | null>(null);

  const goalStats = useMemo(() => getPracticeGoalStats(practiceSessions), [practiceSessions]);
  const countdown = useMemo(() => getJeeExamCountdown(targetExamYear), [targetExamYear]);
  const goalTarget = Math.max(1, dailyGoalQuestions || 40);
  const dailyGoalPercent = Math.min(100, Math.round((goalStats.attemptedToday / goalTarget) * 100));

  // Chronological mock tests for trajectory chart
  const chronologicalMocks = useMemo(() => {
    return [...mockTests].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }, [mockTests]);

  // Aggregate Metrics
  const metrics = useMemo(() => {
    let totalMasterySum = 0;
    let chaptersMasteredCount = 0; // Mastery >= 75% or Strong
    let totalPyqAttempted = 0;
    let totalPyqCorrect = 0;
    let totalGenuineSolves = 0;
    let totalGuesses = 0;
    let totalGuessesCorrect = 0;

    // Subject aggregates
    const subjectStats: Record<Subject, {
      total: number;
      masterySum: number;
      theoryDone: number;
      pyqAttempted: number;
      pyqCorrect: number;
      weakCount: number;
      masteredCount: number;
    }> = {
      Physics: { total: 0, masterySum: 0, theoryDone: 0, pyqAttempted: 0, pyqCorrect: 0, weakCount: 0, masteredCount: 0 },
      Chemistry: { total: 0, masterySum: 0, theoryDone: 0, pyqAttempted: 0, pyqCorrect: 0, weakCount: 0, masteredCount: 0 },
      Mathematics: { total: 0, masterySum: 0, theoryDone: 0, pyqAttempted: 0, pyqCorrect: 0, weakCount: 0, masteredCount: 0 },
    };

    // Action needed candidates
    const actionNeededChapters: {
      chapter: Chapter;
      reason: string;
      severity: 'high' | 'medium';
    }[] = [];

    chapters.forEach((c) => {
      const mastery = calculateMasteryPercent(c);
      const weakness = calculateWeaknessLevel(c);
      const pyqAcc = getPyqAccuracy(c);
      const pyqAtt = c.pyqAttempted || 0;
      const pyqCor = c.pyqCorrect || 0;
      const pyqErrors = Math.max(0, pyqAtt - pyqCor);

      totalMasterySum += mastery;
      if (mastery >= 75 || weakness === 'Strong') {
        chaptersMasteredCount++;
      }

      totalPyqAttempted += pyqAtt;
      totalPyqCorrect += pyqCor;
      totalGenuineSolves += c.genuineSolves || 0;
      totalGuesses += c.guessAttempts || 0;
      totalGuessesCorrect += c.guessCorrect || 0;

      const sub = subjectStats[c.subject];
      if (sub) {
        sub.total++;
        sub.masterySum += mastery;
        if (c.theoryPercent >= 98 || c.theoryStatus === 'Completed') sub.theoryDone++;
        sub.pyqAttempted += pyqAtt;
        sub.pyqCorrect += pyqCor;
        if (weakness === 'Weak' || weakness === 'Very Weak') sub.weakCount++;
        if (mastery >= 75 || weakness === 'Strong') sub.masteredCount++;
      }

      // Action Needed Evaluation:
      // 1. Critical Priority + Weak / Very Weak Level
      if (c.priority === 'Critical' && (weakness === 'Weak' || weakness === 'Very Weak')) {
        const reason =
          pyqAtt === 0
            ? `Critical Priority · Untested (0 PYQs attempted, ${c.theoryPercent}% theory)`
            : `Critical Priority · Low PYQ Accuracy (${pyqAcc}% / ${pyqErrors} errors)`;
        actionNeededChapters.push({
          chapter: c,
          reason,
          severity: 'high',
        });
      }
      // 2. High error count (> 5 wrong)
      else if (pyqAtt > 0 && pyqErrors > 5) {
        actionNeededChapters.push({
          chapter: c,
          reason: `High Error Rate (${pyqErrors} wrong out of ${pyqAtt} attempts)`,
          severity: 'high',
        });
      }
      // 3. Theory finished but Revision 1 pending
      else if ((c.theoryPercent >= 90 || c.theoryStatus === 'Completed') && !c.revision1) {
        actionNeededChapters.push({
          chapter: c,
          reason: 'Theory completed · Spaced Revision 1 (24–48h) pending',
          severity: 'medium',
        });
      }
      // 4. Practiced PYQs but Revision 2 pending
      else if (pyqAtt >= 15 && c.revision1 && !c.revision2) {
        actionNeededChapters.push({
          chapter: c,
          reason: 'Solid PYQ practice logged · Spaced Revision 2 (7-Day) due',
          severity: 'medium',
        });
      }
    });

    // Best mock test score
    let bestMockScore = 0;
    let bestMockMax = 300;
    let avgMockScore = 0;
    if (mockTests.length > 0) {
      const best = mockTests.reduce((acc, m) => (m.totalScore > acc.totalScore ? m : acc), mockTests[0]);
      bestMockScore = best.totalScore;
      bestMockMax = best.maxScore || 300;
      avgMockScore = Math.round(
        mockTests.reduce((acc, m) => acc + m.totalScore, 0) / mockTests.length
      );
    }

    const overallPyqAcc = totalPyqAttempted > 0 ? Math.round((totalPyqCorrect / totalPyqAttempted) * 100) : 0;
    const overallSyllabusMastery = Math.round(totalMasterySum / (chapters.length || 1));
    const genuinePercent = totalPyqAttempted > 0 ? Math.round((totalGenuineSolves / totalPyqAttempted) * 100) : 0;

    return {
      chaptersMasteredCount,
      overallSyllabusMastery,
      totalPyqAttempted,
      totalPyqCorrect,
      overallPyqAcc,
      totalGenuineSolves,
      genuinePercent,
      totalGuesses,
      totalGuessesCorrect,
      bestMockScore,
      bestMockMax,
      avgMockScore,
      subjectStats,
      actionNeededChapters: actionNeededChapters.slice(0, 6),
    };
  }, [chapters, mockTests]);

  const activeMockPoint =
    hoveredMockIdx !== null && chronologicalMocks[hoveredMockIdx]
      ? chronologicalMocks[hoveredMockIdx]
      : chronologicalMocks[chronologicalMocks.length - 1];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Banner / Hero */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-900/90 via-[#0d1424] to-[#080c14] border border-white/[0.08] rounded-2xl sm:rounded-3xl p-5 sm:p-7 shadow-xl">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-cyan-300 text-[11px] font-semibold tracking-wider uppercase">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              <span>JEE Mastery Command Center</span>
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight">
              Diagnostic Mastery Engine
            </h1>
            <p className="text-slate-300/90 text-xs sm:text-sm leading-relaxed max-w-xl">
              Track lecture theory duration, genuine vs. guessed question accuracy, spaced revisions, and mock test trajectories to maximize JEE percentile.
            </p>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
            <button
              onClick={() => onOpenQuickLogModal()}
              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl shadow-sm hover:shadow-cyan-500/25 flex items-center justify-center gap-2 transition-all active:scale-95"
            >
              <PlusCircle className="w-4 h-4 stroke-[2.5]" />
              <span>Log PYQ Session</span>
            </button>
            <button
              onClick={() => onNavigateTab(2)}
              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 px-4 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] text-white font-semibold text-xs rounded-xl border border-white/[0.1] flex items-center justify-center gap-2 transition-all active:scale-95"
            >
              <Play className="w-4 h-4 text-cyan-400" />
              <span>Study Room</span>
            </button>
          </div>
        </div>

        {/* Subtle background glow */}
        <div className="absolute -right-20 -top-20 w-80 h-80 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute right-1/3 -bottom-20 w-80 h-80 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
      </div>

      {/* 5 Core Metric Cards - Responsive Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-4">
        {/* Metric 1: Chapters Mastered */}
        <div className="bg-slate-900/60 border border-white/[0.08] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 hover:border-white/15 transition-all">
          <div className="flex items-center justify-between text-slate-400 text-[11px] sm:text-xs mb-1.5 sm:mb-2">
            <span className="truncate">Mastered</span>
            <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums">
              {metrics.chaptersMasteredCount}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 font-mono tabular-nums">/ {chapters.length}</span>
          </div>
          <div className="mt-2 text-[10px] sm:text-[11px] text-slate-400 truncate flex items-center gap-1">
            <span className="text-emerald-400 font-medium font-mono tabular-nums">
              {Math.round((metrics.chaptersMasteredCount / (chapters.length || 1)) * 100)}%
            </span>
            <span>of syllabus</span>
          </div>
        </div>

        {/* Metric 2: Overall Syllabus Mastery */}
        <div className="bg-slate-900/60 border border-white/[0.08] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 hover:border-white/15 transition-all">
          <div className="flex items-center justify-between text-slate-400 text-[11px] sm:text-xs mb-1.5 sm:mb-2">
            <span className="truncate">Syllabus %</span>
            <Target className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-cyan-400 font-mono tabular-nums">
              {metrics.overallSyllabusMastery}%
            </span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-1 sm:h-1.5 overflow-hidden mt-2 border border-white/5">
            <div
              className="bg-gradient-to-r from-cyan-500 to-sky-400 h-full rounded-full transition-all"
              style={{ width: `${metrics.overallSyllabusMastery}%` }}
            />
          </div>
        </div>

        {/* Metric 3: Total PYQs Logged */}
        <div className="bg-slate-900/60 border border-white/[0.08] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 hover:border-white/15 transition-all">
          <div className="flex items-center justify-between text-slate-400 text-[11px] sm:text-xs mb-1.5 sm:mb-2">
            <span className="truncate">PYQs Solved</span>
            <BookCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums">
              {metrics.totalPyqAttempted}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 font-mono">Qs</span>
          </div>
          <div className="mt-2 text-[10px] sm:text-[11px] text-slate-400 truncate flex items-center gap-1">
            <span className="text-indigo-400 font-medium font-mono tabular-nums">{metrics.totalPyqCorrect}</span>
            <span>correct</span>
          </div>
        </div>

        {/* Metric 4: Overall PYQ Accuracy */}
        <div className="bg-slate-900/60 border border-white/[0.08] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 hover:border-white/15 transition-all">
          <div className="flex items-center justify-between text-slate-400 text-[11px] sm:text-xs mb-1.5 sm:mb-2">
            <span className="truncate">Accuracy</span>
            <Brain className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className={`text-2xl sm:text-3xl font-black font-mono tabular-nums ${
              metrics.overallPyqAcc >= 75 ? 'text-emerald-400' :
              metrics.overallPyqAcc >= 50 ? 'text-amber-400' : 'text-slate-300'
            }`}>
              {metrics.overallPyqAcc}%
            </span>
          </div>
          <div className="mt-2 text-[10px] sm:text-[11px] text-slate-400 truncate flex items-center gap-1">
            <span>Genuine: </span>
            <span className="text-cyan-400 font-bold font-mono tabular-nums">{metrics.genuinePercent}%</span>
          </div>
        </div>

        {/* Metric 5: Best Mock Test Score */}
        <div className="col-span-2 sm:col-span-1 bg-slate-900/60 border border-white/[0.08] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 hover:border-white/15 transition-all">
          <div className="flex items-center justify-between text-slate-400 text-[11px] sm:text-xs mb-1.5 sm:mb-2">
            <span className="truncate">Best Mock</span>
            <Flame className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums">
              {metrics.bestMockScore}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 font-mono tabular-nums">/ {metrics.bestMockMax}</span>
          </div>
          <div className="mt-2 text-[10px] sm:text-[11px] text-slate-400 truncate flex items-center gap-1">
            <span>Avg: </span>
            <span className="text-amber-400 font-mono font-medium tabular-nums">{metrics.avgMockScore}M</span>
            <span className="text-slate-500 font-mono tabular-nums">· {mockTests.length} tests</span>
          </div>
        </div>
      </div>

      {/* Daily Practice Goal & JEE Exam Countdown Strip */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5">
        {/* Daily Target & Streak (7 cols) */}
        <div className="md:col-span-7 bg-slate-900/50 border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400 shrink-0" />
              <h2 className="text-sm font-bold text-white tracking-tight">Daily Question Target</h2>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-slate-400">
                Streak: <strong className={goalStats.streakDays > 0 ? 'text-amber-300' : 'text-slate-300'}>{goalStats.streakDays}d</strong>
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-cyan-300 font-bold">
                {goalStats.attemptedToday} / {goalTarget} Qs today
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-white/[0.06]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  dailyGoalPercent >= 100 ? 'bg-emerald-400' : 'bg-gradient-to-r from-cyan-500 to-sky-400'
                }`}
                style={{ width: `${dailyGoalPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
              <span>
                {dailyGoalPercent >= 100
                  ? 'Daily target complete'
                  : `${Math.max(0, goalTarget - goalStats.attemptedToday)} Qs remaining today (${dailyGoalPercent}%)`}
              </span>
              <button
                onClick={() => onOpenQuickLogModal()}
                className="text-cyan-400 hover:text-cyan-300 font-sans font-semibold"
              >
                + Log Session
              </button>
            </div>
          </div>
        </div>

        {/* JEE Exam Countdown (5 cols) */}
        <div className="md:col-span-5 bg-slate-900/50 border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-indigo-400 shrink-0" />
              <span className="text-xs font-bold text-white truncate">{countdown.sessionLabel}</span>
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate">
              Target Window: {countdown.targetDateLabel}
            </div>
            <button
              onClick={() => onNavigateTab(5)}
              className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium inline-flex items-center gap-1 pt-0.5"
            >
              <span>Configure goal & year</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="text-right shrink-0 bg-slate-950/70 border border-white/[0.07] rounded-xl px-3.5 py-2.5">
            <div className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums leading-none">
              {countdown.isPast ? '—' : countdown.daysLeft}
            </div>
            <div className="text-[10px] text-slate-400 font-mono uppercase tracking-wider mt-1">
              {countdown.isPast ? 'Completed' : 'Days Left'}
            </div>
          </div>
        </div>
      </div>

      {/* Middle Row: Subject-Wise Progress & Action Needed Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Subject-Wise Progress Cards (7 cols) */}
        <div className="lg:col-span-7 bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm space-y-4 sm:space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400" />
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">Subject Mastery Breakdown</h2>
            </div>
            <button
              onClick={() => onNavigateTab(1)}
              className="text-[11px] sm:text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-semibold font-mono tabular-nums"
            >
              <span>{chapters.length} Chapters</span>
              <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>

          <div className="space-y-3 sm:space-y-4">
            {(['Physics', 'Chemistry', 'Mathematics'] as const).map((subKey) => {
              const sub = metrics.subjectStats[subKey];
              const subMastery = Math.round(sub.masterySum / (sub.total || 1));
              const subAccuracy = sub.pyqAttempted > 0 ? Math.round((sub.pyqCorrect / sub.pyqAttempted) * 100) : 0;

              return (
                <div
                  key={subKey}
                  className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-3.5 sm:p-4 space-y-2.5 sm:space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 sm:gap-2.5">
                      <span className={`w-2.5 h-2.5 rounded-full ${
                        subKey === 'Physics' ? 'bg-indigo-400' :
                        subKey === 'Chemistry' ? 'bg-emerald-400' : 'bg-cyan-400'
                      }`} />
                      <span className="font-bold text-white text-xs sm:text-sm">{subKey}</span>
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums">({sub.total} Ch)</span>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <span className="text-[11px] text-slate-400">Mastery:</span>
                      <span className="text-xs sm:text-sm font-bold font-mono tabular-nums text-white">{subMastery}%</span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full bg-slate-950 rounded-full h-1.5 sm:h-2 overflow-hidden border border-white/5">
                    <div
                      className={`h-full rounded-full transition-all ${
                        subKey === 'Physics' ? 'bg-indigo-500' :
                        subKey === 'Chemistry' ? 'bg-emerald-500' : 'bg-cyan-500'
                      }`}
                      style={{ width: `${subMastery}%` }}
                    />
                  </div>

                  {/* Sub metrics stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                    <div className="bg-white/[0.02] sm:bg-transparent p-1.5 sm:p-0 rounded-lg">
                      <span className="text-slate-500 block text-[10px]">Theory Done</span>
                      <span className="text-slate-200 font-semibold">{sub.theoryDone} / {sub.total}</span>
                    </div>
                    <div className="bg-white/[0.02] sm:bg-transparent p-1.5 sm:p-0 rounded-lg">
                      <span className="text-slate-500 block text-[10px]">PYQ Accuracy</span>
                      <span className={`font-semibold ${
                        subAccuracy >= 75 ? 'text-emerald-400' : subAccuracy >= 50 ? 'text-amber-400' : 'text-slate-300'
                      }`}>
                        {sub.pyqAttempted > 0 ? `${subAccuracy}%` : '0 Qs'}
                      </span>
                    </div>
                    <div className="bg-white/[0.02] sm:bg-transparent p-1.5 sm:p-0 rounded-lg">
                      <span className="text-slate-500 block text-[10px]">Mastered</span>
                      <span className="text-emerald-400 font-semibold">{sub.masteredCount} ch</span>
                    </div>
                    <div className="bg-white/[0.02] sm:bg-transparent p-1.5 sm:p-0 rounded-lg">
                      <span className="text-slate-500 block text-[10px]">Needs Focus</span>
                      <span className={`font-semibold ${sub.weakCount > 0 ? 'text-rose-400' : 'text-slate-500'}`}>
                        {sub.weakCount} ch
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Guess Tracker Analysis Insight */}
          <div className="p-3 sm:p-3.5 bg-amber-500/[0.04] border border-amber-500/20 rounded-xl flex items-start gap-2.5 sm:gap-3">
            <div className="p-1.5 sm:p-2 rounded-lg bg-amber-500/10 text-amber-400 shrink-0">
              <Zap className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold text-white flex flex-wrap items-center gap-2">
                <span>Guess Tracker Diagnostic</span>
                <span className="text-[11px] text-amber-300 font-mono tabular-nums">
                  · {metrics.totalGuesses} Total Guesses
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
                You logged <span className="text-white font-mono tabular-nums">{metrics.totalGenuineSolves}</span> genuine solves and <span className="text-amber-300 font-mono tabular-nums">{metrics.totalGuesses}</span> guesses (<span className="font-mono tabular-nums">{metrics.totalGuessesCorrect}</span> lucky). Keep genuine solves above 85% to protect negative marking.
              </p>
            </div>
          </div>
        </div>

        {/* Action Needed Panel (5 cols) */}
        <div className="lg:col-span-5 bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 sm:w-5 sm:h-5 text-rose-400" />
                <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">Priority Focus Radar</h2>
              </div>
              <span className="text-[11px] text-rose-300 font-mono tabular-nums font-bold">
                {metrics.actionNeededChapters.length} Urgent
              </span>
            </div>

            <p className="text-[11px] sm:text-xs text-slate-400 mb-3 leading-relaxed">
              Targeted recommendations based on Critical priority errors, untested high-weightage chapters, or due revisions.
            </p>

            {metrics.actionNeededChapters.length === 0 ? (
              <div className="text-center py-8 space-y-2 bg-white/[0.02] rounded-xl border border-white/[0.06]">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                <div className="text-xs sm:text-sm font-semibold text-white">No Critical Weaknesses</div>
                <div className="text-[11px] text-slate-400 max-w-xs mx-auto">
                  You are caught up on revisions and high priority accuracy. Keep practicing PYQs.
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {metrics.actionNeededChapters.map(({ chapter, reason, severity }) => (
                  <div
                    key={chapter.id}
                    className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl hover:border-white/15 transition-colors space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${
                            severity === 'high' ? 'bg-rose-400' : 'bg-amber-400'
                          }`} />
                          <span className="truncate">{chapter.name}</span>
                        </div>
                        <div className="text-[10px] sm:text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                          {chapter.subject} · {chapter.unit} · <span className="text-rose-400 font-semibold">{chapter.priority}</span>
                        </div>
                      </div>

                      <span className={`text-[10px] font-mono font-semibold shrink-0 ${
                        severity === 'high' ? 'text-rose-300' : 'text-amber-300'
                      }`}>
                        {severity === 'high' ? 'Immediate' : 'Review'}
                      </span>
                    </div>

                    <div className="text-[10px] sm:text-[11px] text-amber-300/90 font-mono bg-amber-500/[0.05] px-2 py-1 rounded border border-amber-500/20">
                      {reason}
                    </div>

                    {/* Quick Action buttons */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        onClick={() => onOpenStudyRoom(chapter.id)}
                        className="px-2.5 py-1.5 min-h-[34px] bg-white/[0.04] hover:bg-white/[0.08] text-cyan-300 text-[11px] font-medium rounded-lg flex items-center gap-1 transition-colors border border-white/[0.08]"
                      >
                        <Play className="w-3 h-3 text-cyan-400" /> Theory
                      </button>
                      <button
                        onClick={() => onOpenQuickLogModal(chapter.id)}
                        className="px-2.5 py-1.5 min-h-[34px] bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-300 text-[11px] font-medium rounded-lg flex items-center gap-1 transition-colors border border-cyan-800/60"
                      >
                        <PlusCircle className="w-3 h-3" /> Log PYQs
                      </button>
                      {!chapter.revision1 && (
                        <button
                          onClick={() => onUpdateChapter(chapter.id, { revision1: true })}
                          className="px-2.5 py-1.5 min-h-[34px] bg-white/[0.03] hover:bg-emerald-950/60 text-slate-400 hover:text-emerald-300 text-[11px] rounded-lg transition-colors ml-auto border border-white/[0.06]"
                        >
                          Mark R1 Done
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={() => onNavigateTab(1)}
            className="w-full py-2.5 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 text-xs font-semibold rounded-xl transition-colors border border-white/[0.08] text-center"
          >
            Explore Master Syllabus
          </button>
        </div>
      </div>

      {/* Mock Test Score Trajectory Chart */}
      {chronologicalMocks.length > 0 && (
        <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">Mock Test Score Trajectory</h3>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Hover or tap any test point to inspect subject marks and accuracy.
              </p>
            </div>
            {activeMockPoint && (
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums bg-slate-950/70 border border-white/[0.07] px-3 py-1.5 rounded-xl">
                <span className="text-white font-semibold truncate max-w-[160px]">{activeMockPoint.title}</span>
                <span className="text-cyan-400 font-bold">{activeMockPoint.totalScore}/{activeMockPoint.maxScore}</span>
                <span className="text-indigo-300">P:{activeMockPoint.physics.score}</span>
                <span className="text-emerald-300">C:{activeMockPoint.chemistry.score}</span>
                <span className="text-sky-300">M:{activeMockPoint.maths.score}</span>
              </div>
            )}
          </div>

          <div className="w-full overflow-x-auto">
            <svg viewBox="0 0 640 160" className="w-full min-w-[340px] h-40 select-none" role="img" aria-label="Mock Test Score Trajectory">
              {/* Grid lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 130 - ratio * 105;
                return (
                  <g key={ratio}>
                    <line x1="36" y1={y} x2="620" y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                    <text x="4" y={y + 4} fill="#64748b" fontSize="10" fontFamily="JetBrains Mono, monospace">
                      {Math.round(ratio * 100)}%
                    </text>
                  </g>
                );
              })}

              {/* Polyline if >= 2 tests */}
              {chronologicalMocks.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={chronologicalMocks
                    .map((m, idx) => {
                      const x = 52 + (idx / Math.max(1, chronologicalMocks.length - 1)) * 550;
                      const pct = Math.max(0, Math.min(1, m.totalScore / (m.maxScore || 300)));
                      const y = 130 - pct * 105;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
              )}

              {/* Data points */}
              {chronologicalMocks.map((m, idx) => {
                const x =
                  chronologicalMocks.length === 1
                    ? 320
                    : 52 + (idx / Math.max(1, chronologicalMocks.length - 1)) * 550;
                const pct = Math.max(0, Math.min(1, m.totalScore / (m.maxScore || 300)));
                const y = 130 - pct * 105;
                const isSelected = hoveredMockIdx === idx || (hoveredMockIdx === null && idx === chronologicalMocks.length - 1);

                return (
                  <g
                    key={m.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredMockIdx(idx)}
                    onClick={() => setHoveredMockIdx(idx)}
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 6 : 4.5}
                      fill={isSelected ? '#22d3ee' : '#0c1220'}
                      stroke="#22d3ee"
                      strokeWidth="2"
                    />
                    <text
                      x={x}
                      y={y - 10}
                      textAnchor="middle"
                      fill={isSelected ? '#e2e8f0' : '#94a3b8'}
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {m.totalScore}
                    </text>
                    <text
                      x={x}
                      y="150"
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {m.date.slice(5)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}

      {/* Bottom Row: Recent Practice Activity & Recent Mock Tests */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
        {/* Recent Practice Sessions */}
        <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 sm:space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" />
              Recent Practice & PYQs
            </h3>
            <button
              onClick={() => onNavigateTab(3)}
              className="text-[11px] sm:text-xs text-cyan-400 hover:text-cyan-300 font-medium font-mono tabular-nums"
            >
              All Practice ({practiceSessions.length})
            </button>
          </div>

          {practiceSessions.length === 0 ? (
            <div className="text-center py-6 text-slate-500 text-xs">
              No practice logged yet. Click "Log PYQ Session" above to start recording your solves.
            </div>
          ) : (
            <div className="space-y-2">
              {practiceSessions.slice(0, 3).map((s) => {
                const hasFixedSet =
                  typeof s.totalQuestions === 'number' && s.totalQuestions >= s.attempted;
                const sessionTotal = hasFixedSet ? s.totalQuestions! : null;
                const skipped = sessionTotal !== null ? Math.max(0, sessionTotal - s.attempted) : null;
                const maxScore = sessionTotal !== null ? sessionTotal * 4 : null;
                const durationLabel =
                  typeof s.durationMinutes === 'number' && s.durationMinutes > 0
                    ? `${s.durationMinutes}m`
                    : null;
                return (
                  <div
                    key={s.id}
                    className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl flex items-center justify-between gap-2 text-xs hover:border-white/15 transition-colors"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-semibold text-white truncate">{s.chapterName}</div>
                      <div className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                        {s.source} · <span className="font-mono text-slate-500 tabular-nums">{s.date}</span>
                        {durationLabel && (
                          <span className="font-mono text-cyan-400/90 tabular-nums"> · {durationLabel}</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono tabular-nums font-bold text-white text-[11px] sm:text-xs">
                        {s.correct}/{s.attempted} ({s.accuracy}%)
                        {sessionTotal !== null && (
                          <span className="text-slate-400 font-normal ml-1">· {s.attempted}/{sessionTotal} att</span>
                        )}
                      </div>
                      <div className={`text-[10px] font-mono tabular-nums font-semibold ${
                        s.score >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {s.score >= 0 ? `+${s.score}` : s.score}
                        {maxScore !== null ? `/${maxScore}` : ''} Marks
                        {skipped !== null && skipped > 0 ? ` · ${skipped} skipped` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Mock Tests */}
        <div className="bg-slate-900/50 backdrop-blur-md border border-white/[0.08] rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 sm:space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              Recent Mock Tests
            </h3>
            <button
              onClick={() => onNavigateTab(4)}
              className="text-[11px] sm:text-xs text-cyan-400 hover:text-cyan-300 font-medium font-mono tabular-nums"
            >
              All Tests ({mockTests.length})
            </button>
          </div>

          {mockTests.length === 0 ? (
            <div className="text-center py-6 text-slate-500 text-xs">
              No mock tests recorded yet. Open Mock Tests & Error Log tab to record your first test.
            </div>
          ) : (
            <div className="space-y-2">
              {mockTests.slice(0, 3).map((m) => {
                const actualMins = m.timeTakenMinutes || m.durationMinutes;
                return (
                  <div
                    key={m.id}
                    className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl flex items-center justify-between gap-2 text-xs hover:border-white/15 transition-colors"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-semibold text-white truncate">{m.title}</div>
                      <div className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                        {m.testType} · <span className="font-mono text-slate-500 tabular-nums">{m.date}</span>
                        {actualMins > 0 && (
                          <span className="font-mono text-slate-400 tabular-nums"> · {actualMins}m</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono tabular-nums font-bold text-cyan-400 text-sm">
                        {m.totalScore} <span className="text-[10px] text-slate-500">/ {m.maxScore || 300}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                        {m.overallAccuracy}% acc
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

