import React, { useState, useEffect, useMemo } from 'react';
import {
  Trophy,
  PlusCircle,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Pencil,
  PieChart,
  TrendingUp,
  Check,
  X,
  AlertCircle,
  Clock,
} from 'lucide-react';
import {
  Chapter,
  MockTest,
  MockTestSubjectScore,
  ErrorLogEntry,
  ErrorType,
  Subject,
} from '../types/jee';
import {
  calculateJeeScore,
  compareChaptersCanonical,
  formatDurationMinutes,
  formatQuestionPace,
  getTodayLocalDateString,
} from '../utils/calculations';

interface MockTestsAndErrorLogProps {
  chapters: Chapter[];
  mockTests: MockTest[];
  errorLogs: ErrorLogEntry[];
  onAddMockTest: (test: Omit<MockTest, 'id' | 'createdAt'>) => void;
  onUpdateMockTest: (testId: string, test: Omit<MockTest, 'id' | 'createdAt'>) => void;
  onDeleteMockTest: (testId: string) => void;
  onAddErrorLog: (entry: Omit<ErrorLogEntry, 'id' | 'loggedAt'>) => void;
  onToggleErrorResolved: (entryId: string) => void;
  onDeleteErrorLog: (entryId: string) => void;
}

type SubjectFormState = {
  totalQuestions: string;
  attempted: string;
  correct: string;
  wrong: string;
  guessCorrect: string;
  timeMinutes: string;
};

const EMPTY_SUBJECT_FORM: SubjectFormState = {
  totalQuestions: '',
  attempted: '',
  correct: '',
  wrong: '',
  guessCorrect: '0',
  timeMinutes: '',
};

const NUMBER_INPUT_NO_SPIN =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

const FULL_PATTERN_SUBJECT_FORM: SubjectFormState = {
  totalQuestions: '25',
  attempted: '',
  correct: '',
  wrong: '',
  guessCorrect: '0',
  timeMinutes: '',
};

function parseOptInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function subjectToForm(s: MockTestSubjectScore): SubjectFormState {
  return {
    totalQuestions: typeof s.totalQuestions === 'number' ? String(s.totalQuestions) : '',
    attempted: String(s.attempted),
    correct: String(s.correct),
    wrong: String(s.wrong),
    guessCorrect: String(s.guessCorrect || 0),
    timeMinutes: typeof s.timeMinutes === 'number' && s.timeMinutes > 0 ? String(s.timeMinutes) : '',
  };
}

export const MockTestsAndErrorLog: React.FC<MockTestsAndErrorLogProps> = ({
  chapters,
  mockTests,
  errorLogs,
  onAddMockTest,
  onUpdateMockTest,
  onDeleteMockTest,
  onAddErrorLog,
  onToggleErrorResolved,
  onDeleteErrorLog,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'mockTests' | 'errorLog'>(() => {
    try {
      const saved = sessionStorage.getItem('jee_mocks_subtab_v1');
      if (saved === 'errorLog' || saved === 'mockTests') return saved;
    } catch {}
    return 'mockTests';
  });
  const [hoveredMockIdx, setHoveredMockIdx] = useState<number | null>(null);

  const MOCK_DRAFT_KEY = 'jee_mock_logger_draft_v1';
  const MOCK_MODAL_OPEN_KEY = 'jee_mock_modal_open_v1';

  const loadMockDraft = () => {
    try {
      const raw = sessionStorage.getItem(MOCK_DRAFT_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };
  const initialDraft = useMemo(() => loadMockDraft(), []);

  // Modal states
  const [showAddMockModal, setShowAddMockModal] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(MOCK_MODAL_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [editingMockId, setEditingMockId] = useState<string | null>(null);
  const [showAddErrorModal, setShowAddErrorModal] = useState(false);

  // Mock Test Form State
  const [mockTitle, setMockTitle] = useState(
    () => initialDraft?.mockTitle ?? 'JEE Main Full Syllabus Mock'
  );
  const [mockDate, setMockDate] = useState(
    () => initialDraft?.mockDate ?? getTodayLocalDateString()
  );
  const [mockType, setMockType] = useState<'Full 300M Test' | 'Part Test' | 'Subject Mock'>(
    () => initialDraft?.mockType ?? 'Full 300M Test'
  );
  const [mockDurationStr, setMockDurationStr] = useState(
    () => initialDraft?.mockDurationStr ?? '180'
  );
  const [mockTimeTakenStr, setMockTimeTakenStr] = useState(
    () => initialDraft?.mockTimeTakenStr ?? ''
  );
  const [mockMaxScoreStr, setMockMaxScoreStr] = useState(
    () => initialDraft?.mockMaxScoreStr ?? '300'
  );
  const [mockTotalQuestionsStr, setMockTotalQuestionsStr] = useState(
    () => initialDraft?.mockTotalQuestionsStr ?? '75'
  );
  const [mockNotes, setMockNotes] = useState(() => initialDraft?.mockNotes ?? '');
  const [mockError, setMockError] = useState<string | null>(null);

  const [phyForm, setPhyForm] = useState<SubjectFormState>(
    () => initialDraft?.phyForm ?? FULL_PATTERN_SUBJECT_FORM
  );
  const [chemForm, setChemForm] = useState<SubjectFormState>(
    () => initialDraft?.chemForm ?? FULL_PATTERN_SUBJECT_FORM
  );
  const [mathForm, setMathForm] = useState<SubjectFormState>(
    () => initialDraft?.mathForm ?? FULL_PATTERN_SUBJECT_FORM
  );

  useEffect(() => {
    try {
      sessionStorage.setItem('jee_mocks_subtab_v1', activeSubTab);
    } catch {}
  }, [activeSubTab]);

  useEffect(() => {
    try {
      if (showAddMockModal && !editingMockId) {
        sessionStorage.setItem(MOCK_MODAL_OPEN_KEY, '1');
        sessionStorage.setItem(
          MOCK_DRAFT_KEY,
          JSON.stringify({
            mockTitle,
            mockDate,
            mockType,
            mockDurationStr,
            mockTimeTakenStr,
            mockMaxScoreStr,
            mockTotalQuestionsStr,
            mockNotes,
            phyForm,
            chemForm,
            mathForm,
          })
        );
      } else {
        sessionStorage.removeItem(MOCK_MODAL_OPEN_KEY);
      }
    } catch {}
  }, [
    showAddMockModal,
    editingMockId,
    mockTitle,
    mockDate,
    mockType,
    mockDurationStr,
    mockTimeTakenStr,
    mockMaxScoreStr,
    mockTotalQuestionsStr,
    mockNotes,
    phyForm,
    chemForm,
    mathForm,
  ]);

  // Error Log Form State
  const [errorSubject, setErrorSubject] = useState<Subject>('Physics');
  const [errorChapterId, setErrorChapterId] = useState(chapters[0]?.id || '');
  const [errorSource, setErrorSource] = useState('');
  const [errorType, setErrorType] = useState<ErrorType>('Conceptual Error');
  const [errorQuestionText, setErrorQuestionText] = useState('');
  const [errorCorrectConcept, setErrorCorrectConcept] = useState('');
  const [errorActionItem, setErrorActionItem] = useState('');

  // Error Log Filter states
  const [errorFilterSubject, setErrorFilterSubject] = useState<Subject | 'All'>('All');
  const [errorFilterType, setErrorFilterType] = useState<ErrorType | 'All'>('All');
  const [errorFilterResolved, setErrorFilterResolved] = useState<'All' | 'Unresolved' | 'Resolved'>(
    'All'
  );

  const sortedChapters = useMemo(
    () => [...chapters].sort(compareChaptersCanonical),
    [chapters]
  );

  // Chronological mock tests for SVG trend chart
  const chronologicalMocks = useMemo(() => {
    return [...mockTests].sort((a, b) => a.date.localeCompare(b.date));
  }, [mockTests]);

  const activeMockPoint =
    hoveredMockIdx !== null && chronologicalMocks[hoveredMockIdx]
      ? chronologicalMocks[hoveredMockIdx]
      : chronologicalMocks[chronologicalMocks.length - 1];

  // Aggregate mock test KPIs
  const mockKpis = useMemo(() => {
    if (mockTests.length === 0) {
      return {
        avgPercent: 0,
        avgScore: 0,
        bestScore: 0,
        bestMax: 300,
        bestPercent: 0,
        avgAccuracy: 0,
        avgPace: '',
      };
    }
    const pcts = mockTests.map((m) =>
      m.maxScore > 0 ? Math.round((m.totalScore / m.maxScore) * 100) : 0
    );
    const avgPercent = Math.round(pcts.reduce((a, b) => a + b, 0) / mockTests.length);
    const avgScore = Math.round(
      mockTests.reduce((a, m) => a + m.totalScore, 0) / mockTests.length
    );
    let bestIdx = 0;
    for (let i = 1; i < pcts.length; i++) {
      if (pcts[i] > pcts[bestIdx]) bestIdx = i;
    }
    const avgAccuracy = Math.round(
      mockTests.reduce((a, m) => a + m.overallAccuracy, 0) / mockTests.length
    );
    const totalMinutes = mockTests.reduce(
      (a, m) => a + (m.timeTakenMinutes || m.durationMinutes || 0),
      0
    );
    const totalAtt = mockTests.reduce((a, m) => a + (m.totalAttempted || 0), 0);
    return {
      avgPercent,
      avgScore,
      bestScore: mockTests[bestIdx].totalScore,
      bestMax: mockTests[bestIdx].maxScore || 300,
      bestPercent: pcts[bestIdx],
      avgAccuracy,
      avgPace: formatQuestionPace(totalMinutes, totalAtt),
    };
  }, [mockTests]);

  // Close active modal on Escape key
  useEffect(() => {
    if (!showAddMockModal && !showAddErrorModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showAddMockModal) setShowAddMockModal(false);
        if (showAddErrorModal) setShowAddErrorModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAddMockModal, showAddErrorModal]);

  // Keep errorChapterId synchronized with selected subject
  useEffect(() => {
    const matchingChapters = sortedChapters.filter((c) => c.subject === errorSubject);
    if (matchingChapters.length > 0 && !matchingChapters.some((c) => c.id === errorChapterId)) {
      setErrorChapterId(matchingChapters[0].id);
    }
  }, [errorSubject, errorChapterId, sortedChapters]);

  const clearMockDraft = () => {
    try {
      sessionStorage.removeItem(MOCK_DRAFT_KEY);
      sessionStorage.removeItem(MOCK_MODAL_OPEN_KEY);
    } catch {}
  };

  const openAddMockModal = () => {
    setEditingMockId(null);
    const existing = loadMockDraft();
    if (existing) {
      setMockTitle(existing.mockTitle ?? 'JEE Main Full Syllabus Mock');
      setMockDate(existing.mockDate ?? getTodayLocalDateString());
      setMockType(existing.mockType ?? 'Full 300M Test');
      setMockDurationStr(existing.mockDurationStr ?? '180');
      setMockTimeTakenStr(existing.mockTimeTakenStr ?? '');
      setMockMaxScoreStr(existing.mockMaxScoreStr ?? '300');
      setMockTotalQuestionsStr(existing.mockTotalQuestionsStr ?? '75');
      setMockNotes(existing.mockNotes ?? '');
      setPhyForm(existing.phyForm ?? FULL_PATTERN_SUBJECT_FORM);
      setChemForm(existing.chemForm ?? FULL_PATTERN_SUBJECT_FORM);
      setMathForm(existing.mathForm ?? FULL_PATTERN_SUBJECT_FORM);
    } else {
      setMockTitle('JEE Main Full Syllabus Mock');
      setMockDate(getTodayLocalDateString());
      setMockType('Full 300M Test');
      setMockDurationStr('180');
      setMockTimeTakenStr('');
      setMockMaxScoreStr('300');
      setMockTotalQuestionsStr('75');
      setMockNotes('');
      setPhyForm(FULL_PATTERN_SUBJECT_FORM);
      setChemForm(FULL_PATTERN_SUBJECT_FORM);
      setMathForm(FULL_PATTERN_SUBJECT_FORM);
    }
    setMockError(null);
    setShowAddMockModal(true);
  };

  const openEditMockModal = (test: MockTest) => {
    setEditingMockId(test.id);
    setMockTitle(test.title);
    setMockDate(test.date);
    setMockType(test.testType);
    setMockDurationStr(String(test.durationMinutes || 180));
    setMockTimeTakenStr(
      typeof test.timeTakenMinutes === 'number' && test.timeTakenMinutes > 0
        ? String(test.timeTakenMinutes)
        : ''
    );
    setMockMaxScoreStr(String(test.maxScore || 300));
    setMockTotalQuestionsStr(
      typeof test.totalQuestions === 'number' && test.totalQuestions > 0
        ? String(test.totalQuestions)
        : ''
    );
    setMockNotes(test.notes || '');
    setMockError(null);
    setPhyForm(subjectToForm(test.physics));
    setChemForm(subjectToForm(test.chemistry));
    setMathForm(subjectToForm(test.maths));
    setShowAddMockModal(true);
  };

  const openAddErrorModal = () => {
    const defaultSubject: Subject = 'Physics';
    const firstCh = sortedChapters.find((c) => c.subject === defaultSubject) || sortedChapters[0];
    setErrorSubject(firstCh ? firstCh.subject : defaultSubject);
    setErrorChapterId(firstCh ? firstCh.id : '');
    setErrorSource('');
    setErrorType('Conceptual Error');
    setErrorQuestionText('');
    setErrorCorrectConcept('');
    setErrorActionItem('');
    setShowAddErrorModal(true);
  };

  const handleMockTypeChange = (nextType: 'Full 300M Test' | 'Part Test' | 'Subject Mock') => {
    setMockType(nextType);
    if (nextType === 'Full 300M Test') {
      setMockMaxScoreStr('300');
      setMockDurationStr('180');
      setMockTotalQuestionsStr('75');
      setPhyForm((p) => ({ ...p, totalQuestions: p.totalQuestions || '25' }));
      setChemForm((c) => ({ ...c, totalQuestions: c.totalQuestions || '25' }));
      setMathForm((m) => ({ ...m, totalQuestions: m.totalQuestions || '25' }));
    } else if (nextType === 'Subject Mock') {
      setMockMaxScoreStr('100');
      setMockDurationStr('60');
      setMockTotalQuestionsStr('25');
      setPhyForm(EMPTY_SUBJECT_FORM);
      setChemForm(EMPTY_SUBJECT_FORM);
      setMathForm(EMPTY_SUBJECT_FORM);
    } else {
      setMockMaxScoreStr('120');
      setMockDurationStr('90');
      setMockTotalQuestionsStr('30');
      setPhyForm(EMPTY_SUBJECT_FORM);
      setChemForm(EMPTY_SUBJECT_FORM);
      setMathForm(EMPTY_SUBJECT_FORM);
    }
  };

  const updateSubjectForm = (
    setter: React.Dispatch<React.SetStateAction<SubjectFormState>>,
    field: keyof SubjectFormState,
    raw: string
  ) => {
    setter((prev) => {
      const next = { ...prev, [field]: raw };
      const att = parseOptInt(field === 'attempted' ? raw : next.attempted);
      const cor = parseOptInt(field === 'correct' ? raw : next.correct);
      const wrg = parseOptInt(field === 'wrong' ? raw : next.wrong);

      if (field === 'attempted' && att !== null && cor !== null) {
        if (cor > att) {
          next.correct = String(att);
          next.wrong = '0';
          const gc = parseOptInt(next.guessCorrect) || 0;
          if (gc > att) next.guessCorrect = String(att);
        } else {
          next.wrong = String(att - cor);
        }
      } else if (field === 'correct' && att !== null && cor !== null) {
        const clampedCor = Math.min(att, cor);
        if (clampedCor !== cor) next.correct = String(clampedCor);
        next.wrong = String(att - clampedCor);
        const gc = parseOptInt(next.guessCorrect) || 0;
        if (gc > clampedCor) next.guessCorrect = String(clampedCor);
      } else if (field === 'wrong' && att !== null && wrg !== null) {
        const clampedWrg = Math.min(att, wrg);
        if (clampedWrg !== wrg) next.wrong = String(clampedWrg);
        const nextCor = att - clampedWrg;
        next.correct = String(nextCor);
        const gc = parseOptInt(next.guessCorrect) || 0;
        if (gc > nextCor) next.guessCorrect = String(nextCor);
      }

      return next;
    });
  };

  const parseSubjectForm = (form: SubjectFormState) => {
    const totalQuestions = parseOptInt(form.totalQuestions);
    const attempted = parseOptInt(form.attempted) ?? 0;
    const correct = parseOptInt(form.correct) ?? 0;
    const wrong =
      parseOptInt(form.wrong) ?? Math.max(0, attempted - correct);
    const guessCorrect = Math.min(correct, parseOptInt(form.guessCorrect) ?? 0);
    const timeMinutes = parseOptInt(form.timeMinutes);
    return {
      totalQuestions,
      attempted,
      correct,
      wrong,
      guessCorrect,
      timeMinutes,
      score: calculateJeeScore(correct, wrong),
    };
  };

  const livePhy = parseSubjectForm(phyForm);
  const liveChem = parseSubjectForm(chemForm);
  const liveMath = parseSubjectForm(mathForm);

  const liveTotalScore = livePhy.score + liveChem.score + liveMath.score;
  const liveTotalAttempted = livePhy.attempted + liveChem.attempted + liveMath.attempted;
  const liveTotalCorrect = livePhy.correct + liveChem.correct + liveMath.correct;
  const liveSubjectTotalQsSum =
    (livePhy.totalQuestions || 0) +
    (liveChem.totalQuestions || 0) +
    (liveMath.totalQuestions || 0);
  const liveSubjectTimeSum =
    (livePhy.timeMinutes || 0) +
    (liveChem.timeMinutes || 0) +
    (liveMath.timeMinutes || 0);
  const livePaperTotalQs =
    parseOptInt(mockTotalQuestionsStr) ??
    (liveSubjectTotalQsSum > 0 ? liveSubjectTotalQsSum : null);
  const liveDuration = parseOptInt(mockDurationStr) ?? 180;
  const liveTimeTaken =
    parseOptInt(mockTimeTakenStr) ??
    (liveSubjectTimeSum > 0 ? liveSubjectTimeSum : null);

  // Submit Mock Test with validation
  const handleSaveMockTest = (e: React.FormEvent) => {
    e.preventDefault();
    setMockError(null);

    const duration = parseOptInt(mockDurationStr);
    const maxScore = parseOptInt(mockMaxScoreStr);

    if (!duration || duration <= 0) {
      setMockError('Allotted duration must be greater than 0 minutes.');
      return;
    }

    if (!maxScore || maxScore <= 0) {
      setMockError('Maximum marks must be greater than 0.');
      return;
    }

    const totalAttempted = livePhy.attempted + liveChem.attempted + liveMath.attempted;
    const totalCorrect = livePhy.correct + liveChem.correct + liveMath.correct;
    const totalWrong = livePhy.wrong + liveChem.wrong + liveMath.wrong;

    if (totalAttempted <= 0) {
      setMockError('Attempted questions across subjects must be greater than 0.');
      return;
    }

    const subjectsToValidate = [
      { name: 'Physics', m: livePhy },
      { name: 'Chemistry', m: liveChem },
      { name: 'Mathematics', m: liveMath },
    ];
    for (const { name, m } of subjectsToValidate) {
      if (m.correct + m.wrong !== m.attempted) {
        setMockError(
          `${name}: Correct + Wrong (${m.correct + m.wrong}) must equal Attempted (${m.attempted}).`
        );
        return;
      }
      if (m.guessCorrect > m.correct) {
        setMockError(`${name}: Guessed Correct cannot exceed Correct.`);
        return;
      }
      if (m.totalQuestions !== null && m.totalQuestions < m.attempted) {
        setMockError(
          `${name}: Total Qs (${m.totalQuestions}) cannot be less than Attempted (${m.attempted}).`
        );
        return;
      }
    }

    if (livePaperTotalQs !== null && livePaperTotalQs < totalAttempted) {
      setMockError(
        `Paper Total Qs (${livePaperTotalQs}) cannot be less than total Attempted (${totalAttempted}).`
      );
      return;
    }

    const buildSubPayload = (m: ReturnType<typeof parseSubjectForm>): MockTestSubjectScore => ({
      ...(m.totalQuestions !== null && m.totalQuestions > 0 ? { totalQuestions: m.totalQuestions } : {}),
      attempted: m.attempted,
      correct: m.correct,
      wrong: m.wrong,
      guessCorrect: m.guessCorrect,
      ...(m.timeMinutes !== null && m.timeMinutes > 0 ? { timeMinutes: m.timeMinutes } : {}),
      score: m.score,
    });

    const totalGuessCorrect =
      livePhy.guessCorrect + liveChem.guessCorrect + liveMath.guessCorrect;
    const overallAccuracy = Math.round((totalCorrect / totalAttempted) * 100);
    const guessAccuracy =
      totalCorrect > 0 ? Math.round((totalGuessCorrect / totalCorrect) * 100) : 0;

    const payload: Omit<MockTest, 'id' | 'createdAt'> = {
      title: mockTitle.trim() || 'JEE Main Mock',
      date: mockDate || getTodayLocalDateString(),
      testType: mockType,
      durationMinutes: duration,
      ...(liveTimeTaken !== null && liveTimeTaken > 0 ? { timeTakenMinutes: liveTimeTaken } : {}),
      ...(livePaperTotalQs !== null && livePaperTotalQs > 0
        ? { totalQuestions: livePaperTotalQs }
        : {}),
      physics: buildSubPayload(livePhy),
      chemistry: buildSubPayload(liveChem),
      maths: buildSubPayload(liveMath),
      totalScore: liveTotalScore,
      maxScore,
      totalAttempted,
      totalCorrect,
      totalWrong,
      overallAccuracy,
      guessAccuracy,
      notes: mockNotes.trim(),
    };

    if (editingMockId) {
      onUpdateMockTest(editingMockId, payload);
    } else {
      clearMockDraft();
      onAddMockTest(payload);
    }

    setShowAddMockModal(false);
  };

  const handleDiscardMockModal = () => {
    if (!editingMockId) {
      clearMockDraft();
    }
    setShowAddMockModal(false);
  };

  // Submit Error Log
  const handleSaveErrorLog = (e: React.FormEvent) => {
    e.preventDefault();
    const ch = chapters.find((c) => c.id === errorChapterId);

    onAddErrorLog({
      chapterId: errorChapterId,
      chapterName: ch ? ch.name : 'General',
      subject: errorSubject,
      questionSource: errorSource.trim() || 'Mock Practice',
      errorType,
      questionText: errorQuestionText.trim(),
      correctConcept: errorCorrectConcept.trim(),
      actionItem: errorActionItem.trim(),
      resolved: false,
    });

    setErrorSource('');
    setErrorQuestionText('');
    setErrorCorrectConcept('');
    setErrorActionItem('');
    setShowAddErrorModal(false);
  };

  // Error type breakdown metrics
  const errorTypeCounts = errorLogs.reduce((acc, log) => {
    acc[log.errorType] = (acc[log.errorType] || 0) + 1;
    return acc;
  }, {} as Record<ErrorType, number>);

  const filteredErrors = errorLogs.filter((log) => {
    const matchSub = errorFilterSubject === 'All' || log.subject === errorFilterSubject;
    const matchType = errorFilterType === 'All' || log.errorType === errorFilterType;
    const matchRes =
      errorFilterResolved === 'All'
        ? true
        : errorFilterResolved === 'Resolved'
        ? log.resolved
        : !log.resolved;

    return matchSub && matchType && matchRes;
  });

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Banner & Sub-Tabs */}
      <section className="bg-slate-900/50 border border-white/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-rose-400">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Diagnostic Benchmarks</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Mock Tests & Mistake Notebook
            </h1>
            <p className="text-slate-400 text-xs sm:text-sm max-w-2xl">
              Analyze subject-wise scores, time splits, skipped questions, and recurring mistakes across tests.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex rounded-xl bg-[#080c14] p-1 border border-white/[0.08] w-full sm:w-auto shrink-0">
            <button
              onClick={() => setActiveSubTab('mockTests')}
              className={`min-h-[42px] sm:min-h-[36px] px-3 sm:px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeSubTab === 'mockTests'
                  ? 'bg-rose-500 text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span className="tabular-nums">Mocks ({mockTests.length})</span>
            </button>
            <button
              onClick={() => setActiveSubTab('errorLog')}
              className={`min-h-[42px] sm:min-h-[36px] px-3 sm:px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeSubTab === 'errorLog'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span className="tabular-nums">Mistakes ({errorLogs.length})</span>
            </button>
          </div>
        </div>

        {/* Hairline KPI Strip for Mock Tests */}
        {activeSubTab === 'mockTests' && mockTests.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] lg:divide-x divide-white/[0.08]">
            <div className="p-3.5 sm:p-4 border-r border-b lg:border-r-0 lg:border-b-0 border-white/[0.08]">
              <span className="text-xs text-slate-400 block">Average Score</span>
              <div className="text-xl sm:text-2xl font-bold text-white font-mono tabular-nums mt-0.5">
                {mockKpis.avgPercent}%
              </div>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
                {mockKpis.avgScore} avg marks across {mockTests.length} tests
              </span>
            </div>

            <div className="p-3.5 sm:p-4 border-b lg:border-b-0 border-white/[0.08]">
              <span className="text-xs text-slate-400 block">Personal Best</span>
              <div className="text-xl sm:text-2xl font-bold text-cyan-400 font-mono tabular-nums mt-0.5">
                {mockKpis.bestScore}
                <span className="text-sm text-slate-400 font-normal">/{mockKpis.bestMax}</span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
                {mockKpis.bestPercent}% peak test score
              </span>
            </div>

            <div className="p-3.5 sm:p-4 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-xs text-slate-400 block">Mean Accuracy</span>
              <div className="text-xl sm:text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
                {mockKpis.avgAccuracy}%
              </div>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
                Correct out of attempted
              </span>
            </div>

            <div className="p-3.5 sm:p-4">
              <span className="text-xs text-slate-400 block">Avg Solving Pace</span>
              <div className="text-xl sm:text-2xl font-bold text-white font-mono tabular-nums mt-0.5">
                {mockKpis.avgPace || '—'}
              </div>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums block mt-0.5">
                Per attempted question
              </span>
            </div>
          </div>
        )}
      </section>

      {/* ==================================================== */}
      {/* SUB-TAB 1: MOCK TESTS */}
      {/* ==================================================== */}
      {activeSubTab === 'mockTests' && (
        <div className="space-y-4 sm:space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-bold text-white">Mock Test History</h2>
            <button
              onClick={openAddMockModal}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2 bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Record Mock Test</span>
            </button>
          </div>

          {/* Interactive SVG Score Trend Chart */}
          {chronologicalMocks.length > 0 && activeMockPoint && (
            <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Score Percentage & Subject Balance</h3>
                  <p className="text-xs text-slate-400">
                    Tap or hover any point to inspect Physics, Chemistry, and Maths breakdown
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
                  <span className="text-white font-semibold truncate max-w-[180px]">
                    {activeMockPoint.title}
                  </span>
                  <span className="text-cyan-300 font-bold">
                    {activeMockPoint.totalScore}/{activeMockPoint.maxScore || 300} (
                    {Math.round(
                      (activeMockPoint.totalScore / (activeMockPoint.maxScore || 300)) * 100
                    )}
                    %)
                  </span>
                  <span className="text-indigo-300">P {activeMockPoint.physics.score}</span>
                  <span className="text-emerald-300">C {activeMockPoint.chemistry.score}</span>
                  <span className="text-cyan-300">M {activeMockPoint.maths.score}</span>
                </div>
              </div>

              <div className="w-full overflow-x-auto pb-1">
                <div className="min-w-[340px]">
                  <svg viewBox="0 0 640 155" className="w-full h-36 sm:h-40 overflow-visible">
                    <defs>
                      <linearGradient id="mockSubArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {[0, 25, 50, 75, 100].map((pct) => {
                      const y = 124 - (pct / 100) * 104;
                      return (
                        <g key={pct}>
                          <line
                            x1="38"
                            y1={y}
                            x2="622"
                            y2={y}
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                          />
                          <text x="0" y={y + 4} fill="#64748b" fontSize="10" fontFamily="monospace">
                            {pct}%
                          </text>
                        </g>
                      );
                    })}

                    {(() => {
                      const pts = chronologicalMocks.map((m, idx) => {
                        const x =
                          chronologicalMocks.length === 1
                            ? 330
                            : 50 + (idx / (chronologicalMocks.length - 1)) * 560;
                        const maxVal = m.maxScore > 0 ? m.maxScore : 300;
                        const pct = Math.max(0, Math.min(100, (m.totalScore / maxVal) * 100));
                        const y = 124 - (pct / 100) * 104;
                        return { x, y, m, pct: Math.round(pct), idx };
                      });

                      const linePath = pts
                        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                        .join(' ');
                      const areaPath =
                        pts.length > 1
                          ? `${linePath} L ${pts[pts.length - 1].x} 124 L ${pts[0].x} 124 Z`
                          : '';

                      return (
                        <>
                          {areaPath && <path d={areaPath} fill="url(#mockSubArea)" />}
                          {pts.length > 1 && (
                            <path
                              d={linePath}
                              fill="none"
                              stroke="#fb7185"
                              strokeWidth="2.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          )}
                          {pts.map((p) => {
                            const isActive =
                              hoveredMockIdx === p.idx ||
                              (hoveredMockIdx === null && p.idx === pts.length - 1);
                            return (
                              <g
                                key={p.m.id}
                                className="cursor-pointer"
                                onMouseEnter={() => setHoveredMockIdx(p.idx)}
                                onClick={() => setHoveredMockIdx(p.idx)}
                              >
                                <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
                                <circle
                                  cx={p.x}
                                  cy={p.y}
                                  r={isActive ? 6 : 4}
                                  fill={isActive ? '#22d3ee' : '#fb7185'}
                                  stroke="#080c14"
                                  strokeWidth="2"
                                />
                                <text
                                  x={p.x}
                                  y={144}
                                  textAnchor="middle"
                                  fill={isActive ? '#e2e8f0' : '#64748b'}
                                  fontSize="9"
                                  fontFamily="monospace"
                                >
                                  {p.m.date.slice(5)}
                                </text>
                              </g>
                            );
                          })}
                        </>
                      );
                    })()}
                  </svg>
                </div>
              </div>
            </div>
          )}

          {/* Mock Test Cards */}
          <div className="space-y-4">
            {mockTests.length === 0 ? (
              <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-10 sm:p-12 text-center space-y-3">
                <Trophy className="w-9 h-9 text-slate-600 mx-auto" />
                <h3 className="text-white font-semibold">No Mock Tests Logged Yet</h3>
                <p className="text-slate-400 text-xs max-w-sm mx-auto">
                  Record full tests, part tests, or single-subject mocks to track scores, time splits, and skips.
                </p>
                <button
                  onClick={openAddMockModal}
                  className="min-h-[40px] px-4 py-2 bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs rounded-xl transition-colors"
                >
                  Record First Mock Test
                </button>
              </div>
            ) : (
              mockTests.map((test) => {
                const subTotalSum =
                  (test.physics.totalQuestions || 0) +
                  (test.chemistry.totalQuestions || 0) +
                  (test.maths.totalQuestions || 0);
                const paperTotalQs =
                  typeof test.totalQuestions === 'number' && test.totalQuestions >= test.totalAttempted
                    ? test.totalQuestions
                    : subTotalSum >= test.totalAttempted && subTotalSum > 0
                    ? subTotalSum
                    : null;
                const skipped =
                  paperTotalQs !== null ? Math.max(0, paperTotalQs - test.totalAttempted) : null;
                const scorePct =
                  test.maxScore > 0 ? Math.round((test.totalScore / test.maxScore) * 100) : 0;
                const actualTime = test.timeTakenMinutes || test.durationMinutes;
                const totalGuessCorrect =
                  (test.physics.guessCorrect || 0) +
                  (test.chemistry.guessCorrect || 0) +
                  (test.maths.guessCorrect || 0);
                const trueScore = test.totalScore - totalGuessCorrect * 4;
                const paceLabel = formatQuestionPace(actualTime, test.totalAttempted);

                const subjectRows = [
                  {
                    label: 'Physics',
                    accent: 'text-indigo-300',
                    data: test.physics,
                  },
                  {
                    label: 'Chemistry',
                    accent: 'text-emerald-300',
                    data: test.chemistry,
                  },
                  {
                    label: 'Mathematics',
                    accent: 'text-cyan-300',
                    data: test.maths,
                  },
                ];

                return (
                  <article
                    key={test.id}
                    className="bg-slate-900/50 border border-white/[0.08] hover:border-white/[0.14] rounded-2xl overflow-hidden transition-colors"
                  >
                    {/* Header */}
                    <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 font-mono tabular-nums">
                          <span className="font-sans font-semibold text-rose-300">
                            {test.testType}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{test.date}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {test.timeTakenMinutes && test.timeTakenMinutes !== test.durationMinutes
                              ? `${formatDurationMinutes(test.timeTakenMinutes)} / ${formatDurationMinutes(test.durationMinutes)}`
                              : formatDurationMinutes(test.durationMinutes)}
                            {paceLabel ? ` (${paceLabel})` : ''}
                          </span>
                          {paperTotalQs !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {test.totalAttempted}/{paperTotalQs} attempted ({skipped} skipped)
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
                          {test.title}
                        </h3>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 pt-3 sm:pt-0 border-t sm:border-t-0 border-white/[0.06] shrink-0">
                        <div className="text-left sm:text-right font-mono tabular-nums">
                          <div className="text-xl sm:text-2xl font-bold text-cyan-300">
                            {test.totalScore}{' '}
                            <span className="text-xs text-slate-400 font-normal">
                              / {test.maxScore} ({scorePct}%)
                            </span>
                          </div>
                          <div className="text-xs text-slate-400">
                            Accuracy: <strong className="text-emerald-400">{test.overallAccuracy}%</strong>
                            {' · '}
                            <span className="text-slate-400">{test.totalWrong} wrong</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => openEditMockModal(test)}
                            title="Edit mock test"
                            aria-label="Edit mock test"
                            className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-cyan-300 hover:bg-white/[0.05] rounded-xl transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onDeleteMockTest(test.id)}
                            title="Delete mock test"
                            aria-label="Delete mock test"
                            className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-white/[0.05] rounded-xl transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Hairline Subject Performance Matrix (No nested cards) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 border-t border-white/[0.08] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
                      {subjectRows.map(({ label, accent, data }) => {
                        const subAcc =
                          data.attempted > 0
                            ? Math.round((data.correct / data.attempted) * 100)
                            : 0;
                        const subTime = formatDurationMinutes(data.timeMinutes);
                        const subPace = formatQuestionPace(data.timeMinutes, data.attempted);
                        const hasSubTotal =
                          typeof data.totalQuestions === 'number' && data.totalQuestions > 0;

                        return (
                          <div key={label} className="p-3.5 sm:px-5 sm:py-3.5 space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className={`font-semibold ${accent}`}>{label}</span>
                              <span className="font-mono tabular-nums font-bold text-white text-sm">
                                {data.score}
                                {hasSubTotal ? ` / ${data.totalQuestions! * 4}` : ''} Marks
                              </span>
                            </div>

                            <div className="text-[11px] text-slate-400 font-mono tabular-nums flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                              <span>
                                {data.attempted > 0
                                  ? `${data.correct}/${data.attempted} right (${subAcc}%) · ${data.wrong}W`
                                  : 'Not attempted'}
                              </span>
                              {data.guessCorrect > 0 && (
                                <span className="text-amber-300">{data.guessCorrect} lucky</span>
                              )}
                            </div>

                            {(hasSubTotal || subTime) && (
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center justify-between gap-2">
                                {hasSubTotal && (
                                  <span>
                                    {data.attempted}/{data.totalQuestions} attempted
                                  </span>
                                )}
                                {subTime && (
                                  <span className="text-slate-300">
                                    {subTime}
                                    {subPace ? ` (${subPace})` : ''}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Footer Diagnostics & Takeaways */}
                    {(totalGuessCorrect > 0 || test.totalWrong > 0 || test.notes) && (
                      <div className="px-4 py-2.5 sm:px-5 border-t border-white/[0.06] bg-white/[0.015] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-[11px] text-slate-400">
                          {totalGuessCorrect > 0 && (
                            <span>
                              No-luck score: <strong className="text-slate-200">{trueScore}</strong> ({totalGuessCorrect} lucky)
                            </span>
                          )}
                          {test.totalWrong > 0 && (
                            <span>
                              Negative penalty: <strong className="text-rose-400">-{test.totalWrong}</strong> marks
                            </span>
                          )}
                        </div>
                        {test.notes && (
                          <p className="text-slate-300 italic text-xs truncate sm:max-w-lg">
                            &ldquo;{test.notes}&rdquo;
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* SUB-TAB 2: ERROR LOG / MISTAKE NOTEBOOK */}
      {/* ==================================================== */}
      {activeSubTab === 'errorLog' && (
        <div className="space-y-4 sm:space-y-5">
          {/* Error Type Distribution */}
          <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl overflow-hidden">
            <div className="px-4 py-3.5 sm:px-5 flex items-center justify-between border-b border-white/[0.08]">
              <h3 className="text-xs sm:text-sm font-semibold text-white flex items-center gap-2">
                <PieChart className="w-4 h-4 text-amber-400" />
                <span>Mistake Root-Cause Breakdown</span>
              </h3>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                {errorLogs.filter((e) => !e.resolved).length} Unresolved
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x divide-white/[0.08]">
              {(
                [
                  { type: 'Conceptual Error', color: 'text-rose-300' },
                  { type: 'Calculation Mistake', color: 'text-amber-300' },
                  { type: 'Time Pressure', color: 'text-cyan-300' },
                  { type: 'Silly Mistake', color: 'text-purple-300' },
                  { type: 'Misread Question', color: 'text-indigo-300' },
                ] as const
              ).map(({ type, color }, idx) => (
                <div
                  key={type}
                  className={`p-3.5 sm:p-4 border-white/[0.08] lg:border-b-0 lg:border-r-0 ${
                    idx < 4 ? 'border-b' : ''
                  } ${idx === 3 ? 'sm:border-b-0' : ''} ${
                    idx % 2 === 0 && idx < 4 ? 'border-r sm:border-r-0' : ''
                  } ${idx === 4 ? 'col-span-2 sm:col-span-1' : ''}`}
                >
                  <div className={`text-xs font-medium truncate ${color}`}>{type}</div>
                  <div className="text-lg sm:text-xl font-bold text-white font-mono tabular-nums mt-0.5">
                    {errorTypeCounts[type] || 0}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Action & Filter Bar */}
          <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 bg-slate-900/50 border border-white/[0.08] rounded-2xl p-3 sm:p-4">
            <div className="grid grid-cols-1 sm:flex flex-wrap items-center gap-2">
              <select
                value={errorFilterSubject}
                onChange={(e) => setErrorFilterSubject(e.target.value as Subject | 'All')}
                className="min-h-[40px] bg-[#080c14] border border-white/[0.08] text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-500"
              >
                <option value="All">All Subjects</option>
                <option value="Physics">Physics</option>
                <option value="Chemistry">Chemistry</option>
                <option value="Mathematics">Mathematics</option>
              </select>

              <select
                value={errorFilterType}
                onChange={(e) => setErrorFilterType(e.target.value as ErrorType | 'All')}
                className="min-h-[40px] bg-[#080c14] border border-white/[0.08] text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-500"
              >
                <option value="All">All Mistake Types</option>
                <option value="Conceptual Error">Conceptual Error</option>
                <option value="Calculation Mistake">Calculation Mistake</option>
                <option value="Time Pressure">Time Pressure</option>
                <option value="Silly Mistake">Silly Mistake</option>
                <option value="Misread Question">Misread Question</option>
              </select>

              <select
                value={errorFilterResolved}
                onChange={(e) =>
                  setErrorFilterResolved(e.target.value as 'All' | 'Unresolved' | 'Resolved')
                }
                className="min-h-[40px] bg-[#080c14] border border-white/[0.08] text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-500"
              >
                <option value="All">All Statuses</option>
                <option value="Unresolved">Unresolved Only</option>
                <option value="Resolved">Resolved Only</option>
              </select>
            </div>

            <button
              onClick={openAddErrorModal}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition-colors shrink-0 whitespace-nowrap"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Log Mistake</span>
            </button>
          </div>

          {/* Error Notebook List */}
          <div className="space-y-3">
            {filteredErrors.length === 0 ? (
              <div className="bg-slate-900/50 border border-white/[0.08] rounded-2xl p-10 sm:p-12 text-center space-y-3">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <h3 className="text-white font-semibold">No Errors Match Filters</h3>
                <p className="text-slate-400 text-xs max-w-sm mx-auto">
                  Log mistakes right after tests to turn recurring weak spots into concrete revision checkpoints.
                </p>
                <button
                  onClick={openAddErrorModal}
                  className="min-h-[40px] px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-colors"
                >
                  Log a Mistake
                </button>
              </div>
            ) : (
              filteredErrors.map((err) => {
                const subColor =
                  err.subject === 'Physics'
                    ? 'text-indigo-300'
                    : err.subject === 'Chemistry'
                    ? 'text-emerald-300'
                    : 'text-cyan-300';
                return (
                  <article
                    key={err.id}
                    className={`bg-slate-900/50 border rounded-2xl overflow-hidden transition-colors ${
                      err.resolved
                        ? 'border-white/[0.06] opacity-75'
                        : 'border-white/[0.1] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 font-mono">
                          <span className={`font-sans font-semibold ${subColor}`}>
                            {err.subject}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300">{err.errorType}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{err.questionSource}</span>
                        </div>
                        <h4 className="text-sm sm:text-base font-bold text-white">
                          {err.chapterName}
                        </h4>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        <button
                          onClick={() => onToggleErrorResolved(err.id)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors border ${
                            err.resolved
                              ? 'bg-emerald-950/60 border-emerald-700/50 text-emerald-300'
                              : 'bg-[#080c14] border-white/[0.1] text-slate-300 hover:text-white'
                          }`}
                        >
                          {err.resolved && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                          <span>{err.resolved ? 'Resolved' : 'Mark Resolved'}</span>
                        </button>

                        <button
                          onClick={() => onDeleteErrorLog(err.id)}
                          className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-white/[0.05] rounded-xl transition-colors"
                          title="Delete mistake entry"
                          aria-label="Delete mistake entry"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {err.questionText && (
                      <div className="px-4 py-2.5 sm:px-5 border-t border-white/[0.06] text-xs text-slate-300">
                        <span className="text-slate-400 font-medium mr-1.5">Context:</span>
                        {err.questionText}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 border-t border-white/[0.06] divide-y md:divide-y-0 md:divide-x divide-white/[0.06] text-xs bg-white/[0.015]">
                      <div className="p-3.5 sm:px-5 space-y-1">
                        <span className="text-[11px] font-semibold text-emerald-400 block">
                          Correct Concept & Formula
                        </span>
                        <p className="text-slate-200 leading-relaxed">{err.correctConcept}</p>
                      </div>

                      <div className="p-3.5 sm:px-5 space-y-1">
                        <span className="text-[11px] font-semibold text-amber-400 block">
                          Action Item
                        </span>
                        <p className="text-slate-200 leading-relaxed">{err.actionItem}</p>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL: RECORD / EDIT MOCK TEST */}
      {/* ==================================================== */}
      {showAddMockModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setShowAddMockModal(false)}
        >
          <div
            className="bg-[#0c1220] border border-white/[0.1] rounded-t-2xl sm:rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500/10 text-rose-400">
                  <Trophy className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-white">
                    {editingMockId ? 'Edit Mock Test' : 'Record Mock Test'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Log subject scores, question totals, and time spent per section
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDiscardMockModal}
                aria-label="Close modal"
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveMockTest}
              className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1"
            >
              {mockError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{mockError}</span>
                </div>
              )}

              {/* Title & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Test Name
                  </label>
                  <input
                    type="text"
                    value={mockTitle}
                    onChange={(e) => setMockTitle(e.target.value)}
                    required
                    placeholder="e.g. Allen Leader Test 4, JEE Main Jan 27 S1"
                    className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Date</label>
                  <input
                    type="date"
                    value={mockDate}
                    onChange={(e) => setMockDate(e.target.value)}
                    required
                    className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                  />
                </div>
              </div>

              {/* Paper Format, Timing & Totals */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Format
                  </label>
                  <select
                    value={mockType}
                    onChange={(e) =>
                      handleMockTypeChange(
                        e.target.value as 'Full 300M Test' | 'Part Test' | 'Subject Mock'
                      )
                    }
                    className="w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                  >
                    <option value="Full 300M Test">Full 300M</option>
                    <option value="Part Test">Part Test</option>
                    <option value="Subject Mock">Subject Mock</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Paper Time (m)
                  </label>
                  <input
                    type="number"
                    min="5"
                    max="360"
                    inputMode="numeric"
                    value={mockDurationStr}
                    onChange={(e) => setMockDurationStr(e.target.value)}
                    className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-cyan-400" />
                    <span>Time Taken (m)</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="360"
                    inputMode="numeric"
                    value={mockTimeTakenStr}
                    onChange={(e) => setMockTimeTakenStr(e.target.value)}
                    placeholder={
                      liveSubjectTimeSum > 0 ? `${liveSubjectTimeSum} (sum)` : 'Optional'
                    }
                    className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Max Marks
                  </label>
                  <input
                    type="number"
                    min="4"
                    max="600"
                    inputMode="numeric"
                    value={mockMaxScoreStr}
                    onChange={(e) => setMockMaxScoreStr(e.target.value)}
                    className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Total Qs (opt)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="300"
                    inputMode="numeric"
                    value={mockTotalQuestionsStr}
                    onChange={(e) => setMockTotalQuestionsStr(e.target.value)}
                    placeholder={
                      liveSubjectTotalQsSum > 0 ? `${liveSubjectTotalQsSum} (sum)` : 'Optional'
                    }
                    className={`w-full min-h-[40px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                  />
                </div>
              </div>

              {/* Subject Breakdown Sections (hairline divided, no nested card clutter) */}
              <div className="border border-white/[0.08] rounded-2xl overflow-hidden divide-y divide-white/[0.08] bg-[#080c14]/60">
                <div className="px-4 py-2.5 bg-white/[0.02] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    Subject Breakdown (+4 / -1)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Leave unused subjects blank for Subject Mocks
                  </span>
                </div>

                {(
                  [
                    {
                      label: 'Physics',
                      form: phyForm,
                      setter: setPhyForm,
                      parsed: livePhy,
                      titleClass: 'text-indigo-300',
                    },
                    {
                      label: 'Chemistry',
                      form: chemForm,
                      setter: setChemForm,
                      parsed: liveChem,
                      titleClass: 'text-emerald-300',
                    },
                    {
                      label: 'Mathematics',
                      form: mathForm,
                      setter: setMathForm,
                      parsed: liveMath,
                      titleClass: 'text-cyan-300',
                    },
                  ] as const
                ).map(({ label, form, setter, parsed, titleClass }) => (
                  <div key={label} className="p-3.5 sm:px-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold ${titleClass}`}>{label}</span>
                      <span className="text-xs font-mono tabular-nums text-slate-300">
                        {parsed.score >= 0 ? `+${parsed.score}` : parsed.score} Marks
                        {parsed.timeMinutes ? ` · ${parsed.timeMinutes}m` : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">
                          Total Qs (opt)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          inputMode="numeric"
                          value={form.totalQuestions}
                          onChange={(e) =>
                            updateSubjectForm(setter, 'totalQuestions', e.target.value)
                          }
                          placeholder="—"
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-white/[0.08] rounded-lg px-2 text-center text-slate-200 font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-cyan-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-300 block mb-1">Attempted</label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          inputMode="numeric"
                          value={form.attempted}
                          onChange={(e) => updateSubjectForm(setter, 'attempted', e.target.value)}
                          placeholder="0"
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-white/[0.12] rounded-lg px-2 text-center text-white font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-cyan-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-emerald-400 block mb-1">
                          Correct (+4)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          inputMode="numeric"
                          value={form.correct}
                          onChange={(e) => updateSubjectForm(setter, 'correct', e.target.value)}
                          placeholder="0"
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-emerald-500/25 rounded-lg px-2 text-center text-emerald-300 font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-rose-400 block mb-1">Wrong (-1)</label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          inputMode="numeric"
                          value={form.wrong}
                          onChange={(e) => updateSubjectForm(setter, 'wrong', e.target.value)}
                          placeholder="0"
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-rose-500/25 rounded-lg px-2 text-center text-rose-300 font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-rose-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-cyan-300 block mb-1">Time (mins)</label>
                        <input
                          type="number"
                          min="0"
                          max="300"
                          inputMode="numeric"
                          value={form.timeMinutes}
                          onChange={(e) =>
                            updateSubjectForm(setter, 'timeMinutes', e.target.value)
                          }
                          placeholder="opt"
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-white/[0.08] rounded-lg px-2 text-center text-cyan-200 font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-cyan-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-amber-400 block mb-1">
                          Guessed Right
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          inputMode="numeric"
                          value={form.guessCorrect}
                          onChange={(e) =>
                            updateSubjectForm(setter, 'guessCorrect', e.target.value)
                          }
                          className={`w-full min-h-[38px] bg-[#0c1220] border border-white/[0.08] rounded-lg px-2 text-center text-amber-300 font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-500 ${NUMBER_INPUT_NO_SPIN}`}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Live Summary Strip */}
              <div className="p-3.5 bg-[#080c14] rounded-xl border border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-[10px] text-slate-400 block font-sans">Total Score</span>
                  <span className="font-bold text-cyan-300">
                    {liveTotalScore} / {parseOptInt(mockMaxScoreStr) || 0} Marks
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-sans">Attempted</span>
                  <span className="font-bold text-white">
                    {liveTotalAttempted}
                    {livePaperTotalQs ? ` / ${livePaperTotalQs}` : ''} Qs
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-sans">Accuracy</span>
                  <span className="font-bold text-emerald-400">
                    {liveTotalAttempted > 0
                      ? Math.round((liveTotalCorrect / liveTotalAttempted) * 100)
                      : 0}
                    %
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-sans">Time Taken</span>
                  <span className="font-bold text-white">
                    {formatDurationMinutes(liveTimeTaken || liveDuration)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Takeaways & Time Notes
                </label>
                <textarea
                  value={mockNotes}
                  onChange={(e) => setMockNotes(e.target.value)}
                  placeholder="e.g. Chemistry finished in 35 mins; spent too long on 2 tricky Maths integration questions..."
                  rows={2}
                  className="w-full bg-[#080c14] border border-white/[0.08] rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={handleDiscardMockModal}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white hover:bg-white/[0.05] rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-[40px] px-5 py-2 bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs rounded-xl transition-colors"
                >
                  {editingMockId ? 'Update Mock Test' : 'Save Mock Result'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL: ADD ERROR LOG */}
      {/* ==================================================== */}
      {showAddErrorModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setShowAddErrorModal(false)}
        >
          <div
            className="bg-[#0c1220] border border-white/[0.1] rounded-t-2xl sm:rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400">
                  <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className="text-base font-bold text-white">Log Mistake in Notebook</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddErrorModal(false)}
                aria-label="Close modal"
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveErrorLog}
              className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Subject
                  </label>
                  <select
                    value={errorSubject}
                    onChange={(e) => {
                      const sub = e.target.value as Subject;
                      setErrorSubject(sub);
                      const subCh = sortedChapters.find((c) => c.subject === sub);
                      if (subCh) setErrorChapterId(subCh.id);
                    }}
                    className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                    <option value="Mathematics">Mathematics</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Error Type
                  </label>
                  <select
                    value={errorType}
                    onChange={(e) => setErrorType(e.target.value as ErrorType)}
                    className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    <option value="Conceptual Error">Conceptual Error</option>
                    <option value="Calculation Mistake">Calculation Mistake</option>
                    <option value="Time Pressure">Time Pressure</option>
                    <option value="Silly Mistake">Silly Mistake</option>
                    <option value="Misread Question">Misread Question</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Chapter</label>
                <select
                  value={errorChapterId}
                  onChange={(e) => setErrorChapterId(e.target.value)}
                  className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                >
                  {sortedChapters
                    .filter((c) => c.subject === errorSubject)
                    .map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Question Source / Reference
                </label>
                <input
                  type="text"
                  value={errorSource}
                  onChange={(e) => setErrorSource(e.target.value)}
                  required
                  placeholder="e.g. Mock 4 - Q12 or JEE 2024 Jan 27 S1"
                  className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Question Summary / Trap Description
                </label>
                <textarea
                  value={errorQuestionText}
                  onChange={(e) => setErrorQuestionText(e.target.value)}
                  rows={2}
                  placeholder="Describe where you went wrong or the trap in the question..."
                  className="w-full bg-[#080c14] border border-white/[0.08] rounded-xl p-2.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Correct Concept / Standard Formula
                </label>
                <textarea
                  value={errorCorrectConcept}
                  onChange={(e) => setErrorCorrectConcept(e.target.value)}
                  required
                  rows={2}
                  placeholder="e.g. For adiabatic process, T * V^(gamma-1) = constant, not P * V = constant."
                  className="w-full bg-[#080c14] border border-white/[0.08] rounded-xl p-2.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Concrete Action Item
                </label>
                <input
                  type="text"
                  value={errorActionItem}
                  onChange={(e) => setErrorActionItem(e.target.value)}
                  required
                  placeholder="e.g. Revise adiabatic expansion work formula; solve 5 PYQs."
                  className="w-full min-h-[42px] bg-[#080c14] border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setShowAddErrorModal(false)}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white hover:bg-white/[0.05] rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-[40px] px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-colors"
                >
                  Save to Mistake Notebook
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
