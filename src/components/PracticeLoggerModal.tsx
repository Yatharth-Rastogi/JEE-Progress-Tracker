import React, { useState, useEffect, useRef } from 'react';
import { X, Check, AlertCircle, Calculator, Clock } from 'lucide-react';
import { Chapter, PracticeSession, Subject } from '../types/jee';
import {
  calculateJeeScore,
  compareChaptersCanonical,
  formatDurationMinutes,
  formatQuestionPace,
  getTodayLocalDateString,
} from '../utils/calculations';

interface PracticeLoggerModalProps {
  isOpen: boolean;
  onClose: () => void;
  chapters: Chapter[];
  defaultChapterId?: string;
  editingSession?: PracticeSession | null;
  onSaveSession: (
    session: Omit<PracticeSession, 'id' | 'createdAt'>,
    existingId?: string
  ) => void;
}

const SET_SIZE_PRESETS = [10, 15, 20, 25, 30];
const TIME_PRESETS = [15, 30, 45, 60, 90];
const PRACTICE_DRAFT_KEY = 'jee_practice_logger_draft_v1';
const NUMBER_INPUT_NO_SPIN =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

interface PracticeDraft {
  selectedSubject: Subject;
  selectedChapterId: string;
  practiceType: 'PYQ Practice' | 'Basic Practice';
  source: string;
  date: string;
  totalQuestionsStr: string;
  durationMinutesStr: string;
  attemptedStr: string;
  correctStr: string;
  wrongStr: string;
  guessedCorrectStr: string;
  guessedWrongStr: string;
  notes: string;
}

function loadPracticeDraft(): PracticeDraft | null {
  try {
    const raw = sessionStorage.getItem(PRACTICE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PracticeDraft;
    if (parsed && typeof parsed === 'object' && parsed.selectedSubject) {
      return parsed;
    }
  } catch {}
  return null;
}

function clearPracticeDraft() {
  try {
    sessionStorage.removeItem(PRACTICE_DRAFT_KEY);
  } catch {}
}

export const PracticeLoggerModal: React.FC<PracticeLoggerModalProps> = ({
  isOpen,
  onClose,
  chapters,
  defaultChapterId,
  editingSession,
  onSaveSession,
}) => {
  const [selectedSubject, setSelectedSubject] = useState<Subject>('Physics');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [practiceType, setPracticeType] = useState<'PYQ Practice' | 'Basic Practice'>('PYQ Practice');
  const [source, setSource] = useState('JEE Main PYQs');
  const [date, setDate] = useState(getTodayLocalDateString());

  // String-backed numeric inputs for smooth typing without cursor/backspace glitches
  const [totalQuestionsStr, setTotalQuestionsStr] = useState<string>('');
  const [durationMinutesStr, setDurationMinutesStr] = useState<string>('');
  const [attemptedStr, setAttemptedStr] = useState<string>('');
  const [correctStr, setCorrectStr] = useState<string>('');
  const [wrongStr, setWrongStr] = useState<string>('');

  // Guess diagnostics
  const [guessedCorrectStr, setGuessedCorrectStr] = useState<string>('0');
  const [guessedWrongStr, setGuessedWrongStr] = useState<string>('0');
  const [notes, setNotes] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sortedChapters = React.useMemo(
    () => [...chapters].sort(compareChaptersCanonical),
    [chapters]
  );
  const sortedChaptersRef = useRef(sortedChapters);
  sortedChaptersRef.current = sortedChapters;

  const wasOpenRef = useRef(false);
  const lastEditingIdRef = useRef<string | null>(null);
  const draftHydratedRef = useRef(false);

  // Only initialize when transitioning closed -> open (or switching edited session),
  // NEVER when chapters array updates in the background (e.g. cloud sync on tab focus).
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      lastEditingIdRef.current = null;
      draftHydratedRef.current = false;
      return;
    }

    const currentEditingId = editingSession?.id || null;
    const justOpened = !wasOpenRef.current;
    const editingTargetChanged = currentEditingId !== lastEditingIdRef.current;

    if (!justOpened && !editingTargetChanged) {
      return;
    }

    wasOpenRef.current = true;
    lastEditingIdRef.current = currentEditingId;
    setErrorMessage(null);

    if (editingSession) {
      draftHydratedRef.current = false;
      setSelectedSubject(editingSession.subject);
      setSelectedChapterId(editingSession.chapterId);
      setPracticeType(editingSession.type);
      setSource(editingSession.source);
      setDate(editingSession.date);
      setTotalQuestionsStr(
        typeof editingSession.totalQuestions === 'number'
          ? String(editingSession.totalQuestions)
          : ''
      );
      setDurationMinutesStr(
        typeof editingSession.durationMinutes === 'number'
          ? String(editingSession.durationMinutes)
          : ''
      );
      setAttemptedStr(String(editingSession.attempted));
      setCorrectStr(String(editingSession.correct));
      setWrongStr(String(editingSession.wrong));
      setGuessedCorrectStr(String(editingSession.guessCorrect || 0));
      setGuessedWrongStr(String(editingSession.guessWrong || 0));
      setNotes(editingSession.notes || '');
      return;
    }

    const available = sortedChaptersRef.current;
    const existingDraft = loadPracticeDraft();
    if (existingDraft) {
      setSelectedSubject(existingDraft.selectedSubject);
      if (defaultChapterId) {
        const foundDefault = available.find((c) => c.id === defaultChapterId);
        if (foundDefault) {
          setSelectedSubject(foundDefault.subject);
          setSelectedChapterId(foundDefault.id);
        } else {
          setSelectedChapterId(existingDraft.selectedChapterId);
        }
      } else {
        setSelectedChapterId(existingDraft.selectedChapterId);
      }
      setPracticeType(existingDraft.practiceType || 'PYQ Practice');
      setSource(existingDraft.source ?? 'JEE Main PYQs');
      setDate(existingDraft.date || getTodayLocalDateString());
      setTotalQuestionsStr(existingDraft.totalQuestionsStr || '');
      setDurationMinutesStr(existingDraft.durationMinutesStr || '');
      setAttemptedStr(existingDraft.attemptedStr || '');
      setCorrectStr(existingDraft.correctStr || '');
      setWrongStr(existingDraft.wrongStr || '');
      setGuessedCorrectStr(existingDraft.guessedCorrectStr || '0');
      setGuessedWrongStr(existingDraft.guessedWrongStr || '0');
      setNotes(existingDraft.notes || '');
      draftHydratedRef.current = true;
      return;
    }

    setPracticeType('PYQ Practice');
    setSource('JEE Main PYQs');
    setDate(getTodayLocalDateString());
    setTotalQuestionsStr('');
    setDurationMinutesStr('');
    setAttemptedStr('');
    setCorrectStr('');
    setWrongStr('');
    setGuessedCorrectStr('0');
    setGuessedWrongStr('0');
    setNotes('');

    if (defaultChapterId) {
      const found = available.find((c) => c.id === defaultChapterId);
      if (found) {
        setSelectedSubject(found.subject);
        setSelectedChapterId(found.id);
        draftHydratedRef.current = true;
        return;
      }
    }

    const firstPhysics = available.find((c) => c.subject === 'Physics') || available[0];
    if (firstPhysics) {
      setSelectedSubject(firstPhysics.subject);
      setSelectedChapterId(firstPhysics.id);
    }
    draftHydratedRef.current = true;
  }, [isOpen, defaultChapterId, editingSession]);

  // Persist in-progress new session draft so switching tabs or browser reloads never loses typed inputs
  useEffect(() => {
    if (!isOpen || editingSession || !draftHydratedRef.current) return;
    try {
      const draft: PracticeDraft = {
        selectedSubject,
        selectedChapterId,
        practiceType,
        source,
        date,
        totalQuestionsStr,
        durationMinutesStr,
        attemptedStr,
        correctStr,
        wrongStr,
        guessedCorrectStr,
        guessedWrongStr,
        notes,
      };
      sessionStorage.setItem(PRACTICE_DRAFT_KEY, JSON.stringify(draft));
    } catch {}
  }, [
    isOpen,
    editingSession,
    selectedSubject,
    selectedChapterId,
    practiceType,
    source,
    date,
    totalQuestionsStr,
    durationMinutesStr,
    attemptedStr,
    correctStr,
    wrongStr,
    guessedCorrectStr,
    guessedWrongStr,
    notes,
  ]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const parseNonNegativeInt = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.floor(parsed);
  };

  const handleSubjectChange = (newSub: Subject) => {
    setSelectedSubject(newSub);
    const firstSubCh = sortedChapters.find((c) => c.subject === newSub);
    if (firstSubCh) {
      setSelectedChapterId(firstSubCh.id);
    }
  };

  const handleAttemptedChange = (raw: string) => {
    setAttemptedStr(raw);
    const nextAttempted = parseNonNegativeInt(raw);
    if (nextAttempted === null) return;

    const currentCorrect = parseNonNegativeInt(correctStr);
    if (currentCorrect !== null) {
      if (currentCorrect > nextAttempted) {
        setCorrectStr(String(nextAttempted));
        setWrongStr('0');
        const gCorrect = parseNonNegativeInt(guessedCorrectStr) || 0;
        if (gCorrect > nextAttempted) setGuessedCorrectStr(String(nextAttempted));
        setGuessedWrongStr('0');
      } else {
        const nextWrong = nextAttempted - currentCorrect;
        setWrongStr(String(nextWrong));
        const gWrong = parseNonNegativeInt(guessedWrongStr) || 0;
        if (gWrong > nextWrong) setGuessedWrongStr(String(nextWrong));
      }
    }
  };

  const handleCorrectChange = (raw: string) => {
    setCorrectStr(raw);
    const nextCorrect = parseNonNegativeInt(raw);
    const currentAttempted = parseNonNegativeInt(attemptedStr);

    if (nextCorrect === null) return;

    if (currentAttempted !== null) {
      const clampedCorrect = Math.min(currentAttempted, nextCorrect);
      if (clampedCorrect !== nextCorrect) {
        setCorrectStr(String(clampedCorrect));
      }
      const nextWrong = currentAttempted - clampedCorrect;
      setWrongStr(String(nextWrong));

      const gCorrect = parseNonNegativeInt(guessedCorrectStr) || 0;
      if (gCorrect > clampedCorrect) setGuessedCorrectStr(String(clampedCorrect));
      const gWrong = parseNonNegativeInt(guessedWrongStr) || 0;
      if (gWrong > nextWrong) setGuessedWrongStr(String(nextWrong));
    }
  };

  const handleWrongChange = (raw: string) => {
    setWrongStr(raw);
    const nextWrong = parseNonNegativeInt(raw);
    const currentAttempted = parseNonNegativeInt(attemptedStr);

    if (nextWrong === null) return;

    if (currentAttempted !== null) {
      const clampedWrong = Math.min(currentAttempted, nextWrong);
      if (clampedWrong !== nextWrong) {
        setWrongStr(String(clampedWrong));
      }
      const nextCorrect = currentAttempted - clampedWrong;
      setCorrectStr(String(nextCorrect));

      const gWrong = parseNonNegativeInt(guessedWrongStr) || 0;
      if (gWrong > clampedWrong) setGuessedWrongStr(String(clampedWrong));
      const gCorrect = parseNonNegativeInt(guessedCorrectStr) || 0;
      if (gCorrect > nextCorrect) setGuessedCorrectStr(String(nextCorrect));
    }
  };

  // Derived live metrics
  const totalQuestionsVal = parseNonNegativeInt(totalQuestionsStr);
  const durationVal = parseNonNegativeInt(durationMinutesStr);
  const attemptedVal = parseNonNegativeInt(attemptedStr) ?? 0;
  const correctVal = parseNonNegativeInt(correctStr) ?? 0;
  const wrongVal = parseNonNegativeInt(wrongStr) ?? 0;
  const guessedCorrectVal = Math.min(correctVal, parseNonNegativeInt(guessedCorrectStr) ?? 0);
  const guessedWrongVal = Math.min(wrongVal, parseNonNegativeInt(guessedWrongStr) ?? 0);

  const hasValidSetTotal = totalQuestionsVal !== null && totalQuestionsVal >= attemptedVal && totalQuestionsVal > 0;
  const skippedCount = hasValidSetTotal ? Math.max(0, totalQuestionsVal - attemptedVal) : null;
  const attemptRate =
    hasValidSetTotal && totalQuestionsVal > 0
      ? Math.round((attemptedVal / totalQuestionsVal) * 100)
      : null;

  const genuineSolves = Math.max(0, correctVal - guessedCorrectVal);
  const score = calculateJeeScore(correctVal, wrongVal);
  const trueScore = calculateJeeScore(genuineSolves, wrongVal);
  const maxPossibleScore = hasValidSetTotal ? totalQuestionsVal * 4 : null;
  const accuracy = attemptedVal > 0 ? Math.round((correctVal / attemptedVal) * 100) : 0;
  const paceLabel = formatQuestionPace(durationVal, attemptedVal);

  const currentSelectedChapter = sortedChapters.find((c) => c.id === selectedChapterId);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!selectedChapterId) {
      setErrorMessage('Please select a target chapter.');
      return;
    }

    const att = parseNonNegativeInt(attemptedStr);
    const cor = parseNonNegativeInt(correctStr) ?? 0;
    const wrg = parseNonNegativeInt(wrongStr) ?? (att !== null ? Math.max(0, att - cor) : 0);

    if (att === null || att <= 0) {
      setErrorMessage('Enter the number of questions you attempted (at least 1).');
      return;
    }

    if (totalQuestionsStr.trim() !== '') {
      if (totalQuestionsVal === null || totalQuestionsVal <= 0) {
        setErrorMessage('Total Qs in Set must be a positive number, or leave it blank for open practice.');
        return;
      }
      if (totalQuestionsVal < att) {
        setErrorMessage('Total Qs in Set cannot be smaller than Attempted questions.');
        return;
      }
    }

    if (durationMinutesStr.trim() !== '' && (durationVal === null || durationVal <= 0)) {
      setErrorMessage('Time spent must be at least 1 minute, or leave it blank if untimed.');
      return;
    }

    if (cor + wrg !== att) {
      setErrorMessage(`Correct (${cor}) + Wrong (${wrg}) must equal Attempted (${att}).`);
      return;
    }

    if (guessedCorrectVal > cor) {
      setErrorMessage('Guessed Correct cannot exceed Total Correct.');
      return;
    }

    if (guessedWrongVal > wrg) {
      setErrorMessage('Guessed Wrong cannot exceed Total Wrong.');
      return;
    }

    const chapterName = currentSelectedChapter ? currentSelectedChapter.name : 'Unknown Chapter';
    const computedAccuracy = Math.round((cor / att) * 100);

    const payload: Omit<PracticeSession, 'id' | 'createdAt'> = {
      chapterId: selectedChapterId,
      chapterName,
      subject: selectedSubject,
      date,
      type: practiceType,
      source: source.trim() || 'General Practice',
      ...(totalQuestionsVal !== null && totalQuestionsVal >= att ? { totalQuestions: totalQuestionsVal } : {}),
      ...(durationVal !== null && durationVal > 0 ? { durationMinutes: durationVal } : {}),
      attempted: att,
      correct: cor,
      wrong: wrg,
      genuineSolves: Math.max(0, cor - guessedCorrectVal),
      guessCorrect: guessedCorrectVal,
      guessWrong: guessedWrongVal,
      score: calculateJeeScore(cor, wrg),
      accuracy: computedAccuracy,
      notes: notes.trim(),
    };

    if (!editingSession) {
      clearPracticeDraft();
    }
    onSaveSession(payload, editingSession?.id);
    onClose();
  };

  const handleDiscardAndClose = () => {
    if (!editingSession) {
      clearPracticeDraft();
    }
    onClose();
  };

  if (!isOpen) return null;

  const availableChapters = sortedChapters.filter((c) => c.subject === selectedSubject);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="bg-[#0c1220] border border-white/[0.1] rounded-t-2xl sm:rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 shrink-0">
              <Calculator className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
                {editingSession ? 'Edit Practice Session' : 'Log Practice Session'}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Track set size, time pace, and verified vs. guessed accuracy
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDiscardAndClose}
            aria-label="Close modal"
            className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Subject & Practice Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Subject</label>
              <div className="grid grid-cols-3 gap-1 bg-[#080c14] p-1 rounded-xl border border-white/[0.08]">
                {(['Physics', 'Chemistry', 'Mathematics'] as Subject[]).map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => handleSubjectChange(sub)}
                    className={`min-h-[38px] sm:min-h-[34px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      selectedSubject === sub
                        ? 'bg-cyan-500 text-slate-950 font-bold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sub === 'Mathematics' ? 'Maths' : sub}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Practice Mode</label>
              <div className="grid grid-cols-2 gap-1 bg-[#080c14] p-1 rounded-xl border border-white/[0.08]">
                {(['PYQ Practice', 'Basic Practice'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setPracticeType(type)}
                    className={`min-h-[38px] sm:min-h-[34px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      practiceType === type
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Target Chapter + Source & Date */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Chapter ({availableChapters.length} in {selectedSubject})
              </label>
              <select
                value={selectedChapterId}
                onChange={(e) => setSelectedChapterId(e.target.value)}
                className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] text-white rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-cyan-500"
              >
                {availableChapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name} ({ch.priority} Priority)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Source / Sheet / Test Name
                </label>
                <input
                  type="text"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="e.g. NTA Abhyas Test 12, JEE Main 2024 PYQs"
                  className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] text-white rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Date</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] text-white rounded-xl px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
            </div>
          </div>

          {/* Section: Optional Context (Set Size & Time Taken) */}
          <div className="pt-4 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-200">
                  Total Qs in Test / Set <span className="text-slate-500 font-normal">(Optional)</span>
                </label>
                {totalQuestionsStr && (
                  <button
                    type="button"
                    onClick={() => setTotalQuestionsStr('')}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                type="number"
                min="1"
                max="500"
                inputMode="numeric"
                value={totalQuestionsStr}
                onChange={(e) => setTotalQuestionsStr(e.target.value)}
                placeholder="Leave blank if open practice"
                className={`w-full min-h-[42px] bg-[#080c14] border rounded-xl px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-1 ${NUMBER_INPUT_NO_SPIN} ${
                  totalQuestionsStr.trim() !== '' &&
                  attemptedVal > 0 &&
                  (totalQuestionsVal === null || totalQuestionsVal < attemptedVal)
                    ? 'border-rose-500/60 text-rose-300 focus:ring-rose-500'
                    : 'border-white/[0.1] text-white focus:ring-cyan-500'
                }`}
              />
              <div className="flex flex-wrap gap-1.5">
                {SET_SIZE_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setTotalQuestionsStr(String(n))}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums transition-colors ${
                      totalQuestionsStr === String(n)
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-[#080c14] text-slate-400 border border-white/[0.06] hover:text-white'
                    }`}
                  >
                    {n} Qs
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    Time Spent (mins) <span className="text-slate-500 font-normal">(Optional)</span>
                  </span>
                </label>
                {durationMinutesStr && (
                  <button
                    type="button"
                    onClick={() => setDurationMinutesStr('')}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                type="number"
                min="1"
                max="600"
                inputMode="numeric"
                value={durationMinutesStr}
                onChange={(e) => setDurationMinutesStr(e.target.value)}
                placeholder="e.g. 25 (leave blank if untimed)"
                className={`w-full min-h-[42px] bg-[#080c14] border border-white/[0.1] rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:ring-1 focus:ring-cyan-500 ${NUMBER_INPUT_NO_SPIN}`}
              />
              <div className="flex flex-wrap gap-1.5">
                {TIME_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setDurationMinutesStr(String(mins))}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums transition-colors ${
                      durationMinutesStr === String(mins)
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-[#080c14] text-slate-400 border border-white/[0.06] hover:text-white'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Section: Attempt & Outcome Counts */}
          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">Attempt & Outcome (+4 / -1)</span>
              <span className="text-[11px] text-slate-400">
                Leave Total Qs blank if it wasn&apos;t a fixed paper
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-300">Attempted *</label>
                <input
                  type="number"
                  min="1"
                  max="500"
                  inputMode="numeric"
                  value={attemptedStr}
                  onChange={(e) => handleAttemptedChange(e.target.value)}
                  placeholder="0"
                  className={`w-full min-h-[46px] bg-[#080c14] border border-white/[0.12] rounded-xl px-2 text-center text-lg font-bold font-mono tabular-nums text-white focus:outline-none focus:ring-1 focus:ring-cyan-500 ${NUMBER_INPUT_NO_SPIN}`}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-emerald-400">Correct (+4)</label>
                <input
                  type="number"
                  min="0"
                  max={attemptedVal || 500}
                  inputMode="numeric"
                  value={correctStr}
                  onChange={(e) => handleCorrectChange(e.target.value)}
                  placeholder="0"
                  className={`w-full min-h-[46px] bg-[#080c14] border border-emerald-500/30 rounded-xl px-2 text-center text-lg font-bold font-mono tabular-nums text-emerald-300 focus:outline-none focus:ring-1 focus:ring-emerald-500 ${NUMBER_INPUT_NO_SPIN}`}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-rose-400">Wrong (-1)</label>
                <input
                  type="number"
                  min="0"
                  max={attemptedVal || 500}
                  inputMode="numeric"
                  value={wrongStr}
                  onChange={(e) => handleWrongChange(e.target.value)}
                  placeholder="0"
                  className={`w-full min-h-[46px] bg-[#080c14] border border-rose-500/30 rounded-xl px-2 text-center text-lg font-bold font-mono tabular-nums text-rose-300 focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                />
              </div>
            </div>

            {/* Guess Diagnostic */}
            <div className="pt-3 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <label className="text-emerald-300 font-medium">Guessed Correct (out of {correctVal})</label>
                  <span className="text-slate-400 font-mono tabular-nums">Genuine: {genuineSolves}</span>
                </div>
                <input
                  type="number"
                  min="0"
                  max={correctVal}
                  inputMode="numeric"
                  value={guessedCorrectStr}
                  onChange={(e) => setGuessedCorrectStr(e.target.value)}
                  className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-sm font-mono tabular-nums text-emerald-300 focus:outline-none focus:ring-1 focus:ring-emerald-500 ${NUMBER_INPUT_NO_SPIN}`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <label className="text-rose-300 font-medium">Guessed Wrong (out of {wrongVal})</label>
                  <span className="text-slate-400 font-mono tabular-nums">Penalty: -{guessedWrongVal}</span>
                </div>
                <input
                  type="number"
                  min="0"
                  max={wrongVal}
                  inputMode="numeric"
                  value={guessedWrongStr}
                  onChange={(e) => setGuessedWrongStr(e.target.value)}
                  className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-sm font-mono tabular-nums text-rose-300 focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                />
              </div>
            </div>
          </div>

          {/* Live Readout Bar */}
          <div className="p-3.5 rounded-xl bg-[#080c14] border border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div>
              <span className="text-[10px] text-slate-400 block font-sans">Score</span>
              <span className={`font-bold ${score >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {score >= 0 ? `+${score}` : score}
                {maxPossibleScore !== null ? ` / ${maxPossibleScore}` : ''} Marks
              </span>
              {guessedCorrectVal > 0 && (
                <span className="text-[10px] text-slate-400 block">No-luck: {trueScore}</span>
              )}
            </div>

            <div>
              <span className="text-[10px] text-slate-400 block font-sans">Attempt Accuracy</span>
              <span className="font-bold text-cyan-400">{accuracy}%</span>
              <span className="text-[10px] text-slate-400 block">
                {correctVal}R · {wrongVal}W
              </span>
            </div>

            <div>
              <span className="text-[10px] text-slate-400 block font-sans">Set Coverage</span>
              {hasValidSetTotal ? (
                <>
                  <span className="font-bold text-white">{attemptRate}% attempted</span>
                  <span className="text-[10px] text-slate-400 block">{skippedCount} skipped</span>
                </>
              ) : (
                <>
                  <span className="font-bold text-slate-300">Open set</span>
                  <span className="text-[10px] text-slate-500 block">Set size omitted</span>
                </>
              )}
            </div>

            <div>
              <span className="text-[10px] text-slate-400 block font-sans">Speed & Pace</span>
              {durationVal && durationVal > 0 ? (
                <>
                  <span className="font-bold text-white">{formatDurationMinutes(durationVal)}</span>
                  <span className="text-[10px] text-cyan-300 block">{paceLabel || '—'}</span>
                </>
              ) : (
                <>
                  <span className="font-bold text-slate-400">Untimed</span>
                  <span className="text-[10px] text-slate-500 block">No time logged</span>
                </>
              )}
            </div>
          </div>

          {/* Takeaways */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Takeaways / Mistakes to Remember
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Skipped 7 uncertain ones to protect accuracy; need to revise common-ion trap."
              rows={2}
              className="w-full bg-[#080c14] border border-white/[0.08] rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={handleDiscardAndClose}
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl hover:bg-white/[0.05] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[40px] px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>{editingSession ? 'Update Practice Log' : 'Save Practice Log'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
