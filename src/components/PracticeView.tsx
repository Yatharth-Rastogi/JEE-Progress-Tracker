import React, { useMemo, useState } from 'react';
import { PlusCircle, Search, Trash2, Pencil, FileText, Brain } from 'lucide-react';
import { PracticeSession, Subject } from '../types/jee';
import {
  calculateJeeScore,
  formatDurationMinutes,
  formatQuestionPace,
} from '../utils/calculations';

interface PracticeViewProps {
  practiceSessions: PracticeSession[];
  onOpenLogModal: () => void;
  onEditSession: (session: PracticeSession) => void;
  onDeleteSession: (sessionId: string) => void;
}

type PracticeSort = 'newest' | 'highestScore' | 'lowestAccuracy' | 'mostTime';

export const PracticeView: React.FC<PracticeViewProps> = ({
  practiceSessions,
  onOpenLogModal,
  onEditSession,
  onDeleteSession,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<Subject | 'All'>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | 'PYQ Practice' | 'Basic Practice'>('All');
  const [sortBy, setSortBy] = useState<PracticeSort>('newest');

  const filteredSessions = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    const list = practiceSessions.filter((s) => {
      const matchesSubject = subjectFilter === 'All' || s.subject === subjectFilter;
      const matchesType = typeFilter === 'All' || s.type === typeFilter;
      const matchesSearch =
        !query ||
        s.chapterName.toLowerCase().includes(query) ||
        s.source.toLowerCase().includes(query) ||
        (s.notes && s.notes.toLowerCase().includes(query));

      return matchesSubject && matchesType && matchesSearch;
    });

    if (sortBy === 'highestScore') {
      return [...list].sort((a, b) => b.score - a.score);
    }
    if (sortBy === 'lowestAccuracy') {
      return [...list].sort((a, b) => a.accuracy - b.accuracy);
    }
    if (sortBy === 'mostTime') {
      return [...list].sort((a, b) => (b.durationMinutes || 0) - (a.durationMinutes || 0));
    }
    return list;
  }, [practiceSessions, searchTerm, subjectFilter, typeFilter, sortBy]);

  // Aggregate metrics
  const totalAttempted = practiceSessions.reduce((acc, s) => acc + s.attempted, 0);
  const totalCorrect = practiceSessions.reduce((acc, s) => acc + s.correct, 0);
  const totalWrong = practiceSessions.reduce((acc, s) => acc + s.wrong, 0);
  const totalGenuine = practiceSessions.reduce((acc, s) => acc + s.genuineSolves, 0);
  const totalGuessed = practiceSessions.reduce(
    (acc, s) => acc + (s.guessCorrect + s.guessWrong),
    0
  );
  const avgAccuracy = totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : 0;
  const genuineRate = totalCorrect > 0 ? Math.round((totalGenuine / totalCorrect) * 100) : 0;

  // Tracked fixed-set totals (only sessions where totalQuestions was explicitly logged)
  const trackedSetSessions = practiceSessions.filter(
    (s) => typeof s.totalQuestions === 'number' && s.totalQuestions >= s.attempted
  );
  const trackedSetTotalQs = trackedSetSessions.reduce(
    (acc, s) => acc + (s.totalQuestions || 0),
    0
  );
  const trackedSetAttempted = trackedSetSessions.reduce((acc, s) => acc + s.attempted, 0);
  const trackedSetSkipped = Math.max(0, trackedSetTotalQs - trackedSetAttempted);

  // Timed sessions & pace
  const timedSessions = practiceSessions.filter(
    (s) => typeof s.durationMinutes === 'number' && s.durationMinutes > 0
  );
  const totalLoggedMinutes = timedSessions.reduce(
    (acc, s) => acc + (s.durationMinutes || 0),
    0
  );
  const timedAttempted = timedSessions.reduce((acc, s) => acc + s.attempted, 0);
  const avgPaceLabel = formatQuestionPace(totalLoggedMinutes, timedAttempted);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header & KPI Strip */}
      <section className="bg-slate-900/50 border border-white/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-400">
              <Brain className="w-3.5 h-3.5" />
              <span>Practice & PYQ Analytics</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Question Practice Log
            </h1>
            <p className="text-slate-400 text-xs sm:text-sm max-w-2xl">
              Track attempted vs. skipped questions, time pace, and genuine solves across PYQs and practice sheets.
            </p>
          </div>

          <button
            onClick={onOpenLogModal}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition-colors shrink-0 whitespace-nowrap"
          >
            <PlusCircle className="w-4 h-4 stroke-[2.5]" />
            <span>Log Practice Session</span>
          </button>
        </div>

        {/* Hairline-divided 4-metric KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] lg:divide-x divide-white/[0.08]">
          <div className="p-3.5 sm:p-4 border-r border-b lg:border-r-0 lg:border-b-0 border-white/[0.08]">
            <span className="text-xs text-slate-400 block">Questions Attempted</span>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono tabular-nums mt-0.5">
              {totalAttempted}
            </div>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
              {trackedSetSessions.length > 0
                ? `${trackedSetSkipped} skipped in ${trackedSetSessions.length} fixed sets`
                : `${practiceSessions.length} sessions logged`}
            </span>
          </div>

          <div className="p-3.5 sm:p-4 border-b lg:border-b-0 border-white/[0.08]">
            <span className="text-xs text-slate-400 block">Attempt Accuracy</span>
            <div className="text-xl sm:text-2xl font-bold text-cyan-400 font-mono tabular-nums mt-0.5">
              {avgAccuracy}%
            </div>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
              {totalCorrect} right · {totalWrong} wrong
            </span>
          </div>

          <div className="p-3.5 sm:p-4 border-r lg:border-r-0 border-white/[0.08]">
            <span className="text-xs text-slate-400 block">Genuine Solves</span>
            <div className="text-xl sm:text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
              {totalGenuine}
            </div>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
              {genuineRate}% unguessed · {totalGuessed} guesses
            </span>
          </div>

          <div className="p-3.5 sm:p-4">
            <span className="text-xs text-slate-400 block">Timed Pace</span>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono tabular-nums mt-0.5">
              {avgPaceLabel || (totalLoggedMinutes > 0 ? formatDurationMinutes(totalLoggedMinutes) : '—')}
            </div>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
              {totalLoggedMinutes > 0
                ? `${formatDurationMinutes(totalLoggedMinutes)} across ${timedSessions.length} timed logs`
                : 'Add time to track speed'}
            </span>
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-3 sm:p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search chapter, paper source, or takeaway..."
            className="w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] text-white rounded-xl pl-9 pr-4 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-cyan-500 placeholder:text-slate-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-4 sm:flex rounded-xl bg-[#080c14] p-1 border border-white/[0.08] w-full sm:w-auto">
            {(['All', 'Physics', 'Chemistry', 'Mathematics'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSubjectFilter(s)}
                className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  subjectFilter === s
                    ? 'bg-cyan-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {s === 'Mathematics' ? 'Maths' : s}
              </button>
            ))}
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'All' | 'PYQ Practice' | 'Basic Practice')}
            className="flex-1 sm:flex-none min-h-[40px] bg-[#080c14] border border-white/[0.08] text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-cyan-500"
          >
            <option value="All">All Types</option>
            <option value="PYQ Practice">PYQ Practice</option>
            <option value="Basic Practice">Basic Practice</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as PracticeSort)}
            className="flex-1 sm:flex-none min-h-[40px] bg-[#080c14] border border-white/[0.08] text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-cyan-500"
          >
            <option value="newest">Newest First</option>
            <option value="highestScore">Highest Score</option>
            <option value="lowestAccuracy">Lowest Accuracy</option>
            <option value="mostTime">Longest Duration</option>
          </select>
        </div>
      </div>

      {/* Sessions List */}
      <div className="space-y-3">
        {filteredSessions.length === 0 ? (
          <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-10 sm:p-12 text-center space-y-3">
            <FileText className="w-8 h-8 text-slate-600 mx-auto" />
            <h3 className="text-white font-semibold text-sm">No Practice Sessions Match</h3>
            <p className="text-slate-400 text-xs max-w-sm mx-auto">
              Log your next PYQ set or timed practice block to track accuracy, skips, and solving speed.
            </p>
            <button
              onClick={onOpenLogModal}
              className="min-h-[40px] px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl transition-colors"
            >
              Log Practice Session
            </button>
          </div>
        ) : (
          filteredSessions.map((session) => {
            const hasFixedSet =
              typeof session.totalQuestions === 'number' &&
              session.totalQuestions >= session.attempted;
            const sessionTotal = hasFixedSet ? session.totalQuestions! : null;
            const skipped = sessionTotal !== null ? Math.max(0, sessionTotal - session.attempted) : null;
            const maxScore = sessionTotal !== null ? sessionTotal * 4 : null;
            const attemptRate =
              sessionTotal !== null && sessionTotal > 0
                ? Math.round((session.attempted / sessionTotal) * 100)
                : null;
            const durationText = formatDurationMinutes(session.durationMinutes);
            const paceText = formatQuestionPace(session.durationMinutes, session.attempted);
            const trueScore = calculateJeeScore(session.genuineSolves, session.wrong);

            const subjectColor =
              session.subject === 'Physics'
                ? 'text-indigo-300'
                : session.subject === 'Chemistry'
                ? 'text-emerald-300'
                : 'text-cyan-300';

            return (
              <article
                key={session.id}
                className="bg-slate-900/50 border border-white/[0.08] hover:border-white/[0.14] rounded-2xl transition-colors overflow-hidden"
              >
                {/* Primary Row */}
                <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    {/* Unboxed typographic metadata line */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 font-mono tabular-nums">
                      <span className={`font-sans font-semibold ${subjectColor}`}>
                        {session.subject}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{session.type}</span>
                      <span aria-hidden="true">·</span>
                      <span>{session.date}</span>
                      {durationText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-200">
                            {durationText}
                            {paceText ? ` (${paceText})` : ''}
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-white truncate">
                      {session.chapterName}
                    </h3>
                    <div className="text-xs text-slate-400 truncate">{session.source}</div>
                  </div>

                  {/* Right Metrics + Actions */}
                  <div className="flex items-center justify-between sm:justify-end gap-4 pt-3 sm:pt-0 border-t sm:border-t-0 border-white/[0.06] shrink-0">
                    <div className="text-left sm:text-right font-mono tabular-nums">
                      <div className="text-base sm:text-lg font-bold flex items-baseline gap-2 sm:justify-end flex-wrap">
                        <span className={session.score >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {session.score >= 0 ? `+${session.score}` : session.score}
                          {maxScore !== null ? ` / ${maxScore}` : ''} Marks
                        </span>
                        <span className="text-xs text-cyan-300 font-medium">
                          {session.accuracy}% acc
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {sessionTotal !== null
                          ? `${session.attempted}/${sessionTotal} attempted · ${skipped} skipped (${attemptRate}%)`
                          : `${session.attempted} attempted · open set`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onEditSession(session)}
                        title="Edit session"
                        aria-label="Edit session"
                        className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-cyan-300 hover:bg-white/[0.05] transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onDeleteSession(session.id)}
                        title="Delete session"
                        aria-label="Delete session"
                        className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-400 hover:bg-white/[0.05] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Hairline Breakdown Strip */}
                <div className="px-4 py-2.5 sm:px-5 border-t border-white/[0.06] bg-white/[0.015] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-[11px] text-slate-300">
                    <span>
                      <strong className="text-emerald-400">{session.correct}</strong> Right ·{' '}
                      <strong className="text-rose-400">{session.wrong}</strong> Wrong
                    </span>
                    <span>
                      Genuine: <strong className="text-emerald-300">{session.genuineSolves}</strong>
                    </span>
                    {(session.guessCorrect > 0 || session.guessWrong > 0) && (
                      <span className="text-amber-300">
                        Guesses: {session.guessCorrect} right / {session.guessWrong} wrong
                        <span className="text-slate-400"> (no-luck: {trueScore})</span>
                      </span>
                    )}
                  </div>

                  {session.notes && (
                    <p className="text-slate-400 italic text-xs truncate sm:max-w-md">
                      &ldquo;{session.notes}&rdquo;
                    </p>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
