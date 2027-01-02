import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, User as FirebaseUser } from 'firebase/auth';
import { auth } from './firebase';
import {
  BatchJob,
  Exam,
  ExamQuestion,
  QuestionAssessment,
  QuestionBankItem,
  scriptNeedsFacultyManualCheck,
  StaffUser,
  StudentScript,
} from './types';
import {
  createExam,
  deleteExam,
  deleteScript,
  fetchOrCreateStaffUser,
  finalizeExam,
  listAllStaffUsers,
  listBatchJobs,
  listExams,
  listQuestions,
  listScripts,
  publishPortalResult,
  replaceExamQuestions,
  syncExamMetrics,
  updateExamMeta,
  updateScriptReview,
} from './lib/firestoreApi';
import { deleteScanFromStorage } from './lib/storageApi';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { NavTab, Sidebar } from './components/Sidebar';
import { ExamListView } from './components/ExamListView';
import { ExamSetupView } from './components/ExamSetupView';
import { QuestionBankView } from './components/QuestionBankView';
import { BatchUploadView } from './components/BatchUploadView';
import { ResultsTableView } from './components/ResultsTableView';
import { AnalyticsView } from './components/AnalyticsView';
import { AdminRolesView } from './components/AdminRolesView';
import { ScriptReviewModal } from './components/ScriptReviewModal';
import { StudentPortalView } from './components/StudentPortalView';

const BLIND_MODE_KEY = 'markledger_blind_mode';

function MarkLedgerApp() {
  const initialParams = new URLSearchParams(window.location.search);
  const [showStudentPortal, setShowStudentPortal] = useState(
    () => initialParams.get('portal') === '1'
  );
  const [portalCodeParam] = useState(() => initialParams.get('code') || '');
  const [portalEnrParam] = useState(() => initialParams.get('enr') || '');

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [staffUser, setStaffUser] = useState<StaffUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileError, setProfileError] = useState<string>('');
  const [staffDirectory, setStaffDirectory] = useState<StaffUser[]>([]);

  const [blindMode, setBlindMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(BLIND_MODE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleBlindMode = () => {
    setBlindMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(BLIND_MODE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const [activeTab, setActiveTab] = useState<NavTab>('exams');
  const [exams, setExams] = useState<Exam[]>([]);
  const [examsLoading, setExamsLoading] = useState(false);

  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [scripts, setScripts] = useState<StudentScript[]>([]);
  const [batches, setBatches] = useState<BatchJob[]>([]);
  const [activeScript, setActiveScript] = useState<StudentScript | null>(null);
  const [focusQuestionId, setFocusQuestionId] = useState<string | undefined>(undefined);

  const manualCheckCount = scripts.filter(scriptNeedsFacultyManualCheck).length;

  const loadUserProfile = useCallback(async (fbUser: FirebaseUser) => {
    setProfileError('');
    setAuthLoading(true);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const profile = await fetchOrCreateStaffUser({
          uid: fbUser.uid,
          displayName: fbUser.displayName,
          email: fbUser.email,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
        });
        setStaffUser(profile);
        setProfileError('');
        if (profile.role === 'admin') {
          listAllStaffUsers()
            .then(setStaffDirectory)
            .catch(() => {});
        }
        setAuthLoading(false);
        return;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isOffline =
          msg.includes('client is offline') ||
          msg.includes('unavailable') ||
          msg.includes('Could not reach Cloud Firestore');
        if (isOffline && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        break;
      }
    }
    const raw = lastErr instanceof Error ? lastErr.message : String(lastErr);
    setProfileError(
      raw.includes('client is offline') || raw.includes('unavailable')
        ? 'Could not reach the database right now. Check your internet connection or VPN/firewall and retry.'
        : 'Unable to load your staff profile right now. Please try again.'
    );
    setAuthLoading(false);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setStaffUser(null);
        setProfileError('');
        setExams([]);
        setSelectedExam(null);
        setStaffDirectory([]);
        setAuthLoading(false);
        return;
      }
      void loadUserProfile(fbUser);
    });
    return unsub;
  }, [loadUserProfile]);

  const loadExams = useCallback(async () => {
    if (!staffUser || staffUser.role === 'pending') return;
    setExamsLoading(true);
    try {
      const list = await listExams(staffUser);
      setExams(list);
      setSelectedExam((prev) =>
        prev ? list.find((e) => e.id === prev.id) || prev : null
      );
    } finally {
      setExamsLoading(false);
    }
  }, [staffUser]);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const loadExamDetails = useCallback(async (examId: string) => {
    const [qs, scrs, bts] = await Promise.all([
      listQuestions(examId),
      listScripts(examId),
      listBatchJobs(examId),
    ]);
    setQuestions(qs);
    setScripts(scrs);
    setBatches(bts);
  }, []);

  const handleSelectExam = async (
    exam: Exam,
    targetTab: 'setup' | 'batch' | 'results' | 'analytics' = 'results'
  ) => {
    setSelectedExam(exam);
    setActiveTab(targetTab);
    await loadExamDetails(exam.id);
  };

  const handleCreateExam = async (input: {
    title: string;
    courseCode: string;
    department: string;
    term: string;
    examDate: string;
    totalMarks: number;
    passingMarks: number;
    instructions: string;
    assignedFacultyEmails?: string[];
  }) => {
    if (!staffUser) return;
    const created = await createExam({
      ...input,
      createdBy: staffUser.uid,
      createdByName: staffUser.displayName,
    });
    await loadExams();
    setSelectedExam(created);
    setQuestions([]);
    setScripts([]);
    setBatches([]);
    setActiveTab('setup');
  };

  const handleDeleteExam = async (examId: string) => {
    await deleteExam(examId);
    if (selectedExam?.id === examId) {
      setSelectedExam(null);
      setQuestions([]);
      setScripts([]);
      setBatches([]);
      setActiveTab('exams');
    }
    await loadExams();
  };

  const handleSaveQuestions = async (
    newQuestions: Array<
      Omit<ExamQuestion, 'id' | 'examId' | 'orderIndex' | 'updatedAt'> & { id?: string }
    >,
    fileNames?: { questionPaperFileName?: string; answerKeyFileName?: string }
  ) => {
    if (!selectedExam) return;
    const existingIds = questions.map((q) => q.id);
    const saved = await replaceExamQuestions(
      selectedExam.id,
      newQuestions,
      existingIds,
      fileNames
    );
    setQuestions(saved);
    await loadExams();
  };

  const handleImportBankItemToActiveExam = async (item: QuestionBankItem) => {
    if (!selectedExam) return;
    const nextList = [
      ...questions.map((q) => ({
        id: q.id,
        questionNumber: q.questionNumber,
        questionType: q.questionType,
        choiceGroup: q.choiceGroup,
        choiceType: q.choiceType,
        prompt: q.prompt,
        caseContext: q.caseContext,
        mcqOptions: q.mcqOptions,
        correctOption: q.correctOption,
        negativeMarks: q.negativeMarks,
        maxMarks: q.maxMarks,
        topic: q.topic,
        modelAnswer: q.modelAnswer,
        rubricCriteria: q.rubricCriteria,
        keywords: q.keywords,
      })),
      {
        questionNumber: `Q${questions.length + 1}`,
        questionType: item.questionType,
        choiceGroup: '',
        choiceType: 'compulsory' as const,
        prompt: item.prompt,
        caseContext: item.caseContext || '',
        mcqOptions: item.mcqOptions || [],
        correctOption: item.correctOption || '',
        negativeMarks: Number(item.negativeMarks) || 0,
        maxMarks: item.maxMarks,
        topic: item.topic || 'General',
        modelAnswer: item.modelAnswer,
        rubricCriteria: item.rubricCriteria || [],
        keywords: item.keywords || [],
      },
    ];
    const saved = await replaceExamQuestions(
      selectedExam.id,
      nextList,
      questions.map((q) => q.id)
    );
    setQuestions(saved);
    await loadExams();
  };

  const handleSaveScriptReview = async (updates: {
    studentName: string;
    rollNumber: string;
    section: string;
    status: StudentScript['status'];
    totalAwarded: number;
    maxMarks: number;
    overallFeedback: string;
    questionAssessments: QuestionAssessment[];
    reviewedBy: string;
  }) => {
    if (!selectedExam || !activeScript) return;
    await updateScriptReview(selectedExam.id, activeScript.id, updates);
    const updatedList = await listScripts(selectedExam.id);
    setScripts(updatedList);
    if (selectedExam.status !== 'finalized') {
      await syncExamMetrics(selectedExam.id, updatedList);
    }
    await loadExams();
  };

  const handlePublishPortalResult = async (script: StudentScript, regeneratePin = false) => {
    if (!selectedExam || !staffUser) {
      throw new Error('Select an exam first.');
    }
    const res = await publishPortalResult(selectedExam, script, staffUser, regeneratePin);
    const updatedList = await listScripts(selectedExam.id);
    setScripts(updatedList);
    setActiveScript((prev) =>
      prev && prev.id === script.id
        ? { ...prev, portalPin: res.portalPin, portalLookupKey: res.portalLookupKey }
        : prev
    );
    return res;
  };

  const handleDeleteScript = async (scriptId: string) => {
    if (!selectedExam) return;
    const target = scripts.find((s) => s.id === scriptId);
    await deleteScript(selectedExam.id, scriptId);
    if (target?.storagePath) {
      void deleteScanFromStorage(target.storagePath);
    }
    const updatedList = await listScripts(selectedExam.id);
    setScripts(updatedList);
    if (selectedExam.status !== 'finalized') {
      await syncExamMetrics(selectedExam.id, updatedList);
    }
    await loadExams();
  };

  const handleFinalizeExam = async () => {
    if (!selectedExam) return;
    await finalizeExam(selectedExam.id, scripts);
    await loadExams();
  };

  const handleReopenExam = async () => {
    if (!selectedExam) return;
    await updateExamMeta(selectedExam.id, { status: 'in_review' });
    await loadExams();
  };

  if (showStudentPortal) {
    return (
      <StudentPortalView
        initialCourseCode={portalCodeParam}
        initialEnrollmentNo={portalEnrParam}
        onBackToStaff={() => {
          const url = new URL(window.location.href);
          url.search = '';
          window.history.replaceState({}, '', url.toString());
          setShowStudentPortal(false);
        }}
      />
    );
  }

  if (firebaseUser && !staffUser && !authLoading && profileError) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div>
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              MarkLedger
            </span>
            <h1 className="text-lg font-semibold text-slate-900 mt-4">Connection Interrupted</h1>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{profileError}</p>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void loadUserProfile(firebaseUser)}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200/80 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !staffUser || staffUser.role === 'pending') {
    return (
      <AuthGate
        firebaseUser={firebaseUser}
        staffUser={staffUser}
        loading={authLoading}
        onProfileUpdated={(patch) =>
          setStaffUser((prev) => (prev ? { ...prev, ...patch } : prev))
        }
        onOpenStudentPortal={() => setShowStudentPortal(true)}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F7F8FA]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'setup' && !selectedExam && exams.length > 0) {
            void handleSelectExam(exams[0], 'setup');
          }
        }}
        user={staffUser}
        selectedExam={selectedExam}
        manualCheckCount={manualCheckCount}
        onSignOut={() => void signOut(auth)}
      />

      <main className="flex-1 min-w-0 p-6 sm:p-10 max-w-[1320px] mx-auto w-full">
        {activeTab === 'exams' && (
          <ExamListView
            exams={exams}
            loading={examsLoading}
            user={staffUser}
            onSelectExam={(exam, tab) => void handleSelectExam(exam, tab)}
            onCreateExam={handleCreateExam}
            onDeleteExam={handleDeleteExam}
          />
        )}

        {activeTab === 'setup' && (
          <ExamSetupView
            exams={exams}
            exam={selectedExam}
            questions={questions}
            user={staffUser}
            staffDirectory={staffDirectory}
            onSelectExam={(exam) => handleSelectExam(exam, 'setup')}
            onCreateExam={handleCreateExam}
            onUpdateExamMeta={async (examId, updates) => {
              await updateExamMeta(examId, updates);
              await loadExams();
            }}
            onSaveQuestions={handleSaveQuestions}
            onGoToBatch={() => setActiveTab('batch')}
          />
        )}

        {activeTab === 'bank' && (
          <QuestionBankView
            user={staffUser}
            selectedExam={selectedExam}
            onImportToExam={handleImportBankItemToActiveExam}
          />
        )}

        {activeTab === 'batch' && selectedExam && (
          <BatchUploadView
            exam={selectedExam}
            questions={questions}
            scripts={scripts}
            batches={batches}
            user={staffUser}
            onRefreshExamData={async () => {
              await loadExamDetails(selectedExam.id);
              await loadExams();
            }}
            onGoToSetup={() => setActiveTab('setup')}
            onGoToResults={() => setActiveTab('results')}
          />
        )}

        {activeTab === 'results' && selectedExam && (
          <ResultsTableView
            exam={selectedExam}
            questions={questions}
            scripts={scripts}
            user={staffUser}
            blindMode={blindMode}
            onToggleBlindMode={toggleBlindMode}
            onOpenScript={(script, questionId) => {
              setFocusQuestionId(questionId);
              setActiveScript(script);
            }}
            onDeleteScript={handleDeleteScript}
            onFinalizeExam={handleFinalizeExam}
            onReopenExam={handleReopenExam}
            onPublishPortalResult={handlePublishPortalResult}
            onGoToBatch={() => setActiveTab('batch')}
          />
        )}

        {activeTab === 'analytics' && selectedExam && (
          <AnalyticsView
            exam={selectedExam}
            questions={questions}
            scripts={scripts}
          />
        )}

        {activeTab === 'admin' && staffUser.role === 'admin' && (
          <AdminRolesView currentUser={staffUser} />
        )}
      </main>

      {activeScript && selectedExam && (
        <ScriptReviewModal
          exam={selectedExam}
          questions={questions}
          script={activeScript}
          user={staffUser}
          blindMode={blindMode}
          onToggleBlindMode={toggleBlindMode}
          initialFocusQuestionId={focusQuestionId}
          onClose={() => {
            setActiveScript(null);
            setFocusQuestionId(undefined);
          }}
          onSaveReview={handleSaveScriptReview}
          onPublishPortalResult={handlePublishPortalResult}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MarkLedgerApp />
    </ErrorBoundary>
  );
}
