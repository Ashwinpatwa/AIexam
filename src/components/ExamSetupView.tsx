import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  CheckCircle2,
  FileUp,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ChoiceType,
  computeExamMaxMarks,
  Exam,
  ExamQuestion,
  makeSafeId,
  QuestionBankItem,
  QuestionType,
  RubricCriterion,
  StaffUser,
} from '../types';
import { fileToBase64 } from '../lib/pdfCache';
import { createQuestionBankItem, listQuestionBank } from '../lib/firestoreApi';

interface ExamSetupViewProps {
  exams: Exam[];
  exam: Exam | null;
  questions: ExamQuestion[];
  user: StaffUser;
  staffDirectory?: StaffUser[];
  onSelectExam: (exam: Exam) => Promise<void>;
  onCreateExam: (input: {
    title: string;
    courseCode: string;
    department: string;
    term: string;
    examDate: string;
    totalMarks: number;
    passingMarks: number;
    instructions: string;
    assignedFacultyEmails?: string[];
  }) => Promise<void>;
  onUpdateExamMeta: (
    examId: string,
    updates: Partial<
      Pick<
        Exam,
        | 'title'
        | 'courseCode'
        | 'department'
        | 'term'
        | 'examDate'
        | 'totalMarks'
        | 'passingMarks'
        | 'instructions'
        | 'assignedFacultyEmails'
      >
    >
  ) => Promise<void>;
  onSaveQuestions: (
    questions: Array<Omit<ExamQuestion, 'id' | 'examId' | 'orderIndex' | 'updatedAt'> & { id?: string }>,
    fileNames?: { questionPaperFileName?: string; answerKeyFileName?: string }
  ) => Promise<void>;
  onGoToBatch: () => void;
}

interface EditableQuestion {
  id: string;
  questionNumber: string;
  questionType: QuestionType;
  choiceGroup: string;
  choiceType: ChoiceType;
  prompt: string;
  caseContext: string;
  mcqOptionsText: string;
  correctOption: string;
  negativeMarks: number;
  maxMarks: number;
  topic: string;
  modelAnswer: string;
  rubricCriteria: RubricCriterion[];
  keywordsText: string;
}

function toEditable(q: ExamQuestion): EditableQuestion {
  return {
    id: q.id,
    questionNumber: q.questionNumber,
    questionType: q.questionType || 'subjective',
    choiceGroup: q.choiceGroup || '',
    choiceType: q.choiceType || 'compulsory',
    prompt: q.prompt,
    caseContext: q.caseContext || '',
    mcqOptionsText: (q.mcqOptions || []).join('\n'),
    correctOption: q.correctOption || '',
    negativeMarks: Number(q.negativeMarks) || 0,
    maxMarks: q.maxMarks,
    topic: q.topic,
    modelAnswer: q.modelAnswer,
    rubricCriteria: q.rubricCriteria || [],
    keywordsText: (q.keywords || []).join(', '),
  };
}

export const ExamSetupView: React.FC<ExamSetupViewProps> = ({
  exams,
  exam,
  questions,
  user,
  staffDirectory = [],
  onSelectExam,
  onCreateExam,
  onUpdateExamMeta,
  onSaveQuestions,
  onGoToBatch,
}) => {
  const isLocked = exam ? exam.status === 'finalized' && user.role !== 'admin' : false;
  const canAssignFaculty = user.role === 'admin' || user.role === 'exam_team';

  const [paperFilter, setPaperFilter] = useState('');
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaTitle, setMetaTitle] = useState(exam?.title || '');
  const [metaCode, setMetaCode] = useState(exam?.courseCode || '');
  const [metaTerm, setMetaTerm] = useState(exam?.term || '');
  const [metaDept, setMetaDept] = useState(exam?.department || '');
  const [metaInstructions, setMetaInstructions] = useState(exam?.instructions || '');
  const [metaFacultyEmails, setMetaFacultyEmails] = useState(
    (exam?.assignedFacultyEmails || []).join(', ')
  );
  const [savingMeta, setSavingMeta] = useState(false);

  // Question Bank modal state
  const [showBankPicker, setShowBankPicker] = useState(false);
  const [bankItems, setBankItems] = useState<QuestionBankItem[]>([]);
  const [bankLoading, setBankLoading] = useState(false);
  const [bankSearch, setBankSearch] = useState('');
  const [savingToBankId, setSavingToBankId] = useState<string | null>(null);

  const [showNewPaper, setShowNewPaper] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newDept, setNewDept] = useState(user.department || '');
  const [newTerm, setNewTerm] = useState('Semester 1 · 2026');
  const [newTotalMarks, setNewTotalMarks] = useState(100);
  const [newPassingMarks, setNewPassingMarks] = useState(40);
  const [creatingPaper, setCreatingPaper] = useState(false);

  const [qpFile, setQpFile] = useState<File | null>(null);
  const [akFile, setAkFile] = useState<File | null>(null);
  const [qpText, setQpText] = useState('');
  const [akText, setAkText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [items, setItems] = useState<EditableQuestion[]>(() => questions.map(toEditable));

  const filteredExams = useMemo(() => {
    const q = paperFilter.trim().toLowerCase();
    if (!q) return exams;
    return exams.filter(
      (e) =>
        e.courseCode.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.term.toLowerCase().includes(q)
    );
  }, [exams, paperFilter]);

  useEffect(() => {
    setItems(questions.map(toEditable));
  }, [questions, exam?.id]);

  // Reset transient upload drafts when switching papers so files never cross-contaminate
  useEffect(() => {
    setQpFile(null);
    setAkFile(null);
    setQpText('');
    setAkText('');
    setError('');
    setNotice('');
    setEditingMeta(false);
    setMetaTitle(exam?.title || '');
    setMetaCode(exam?.courseCode || '');
    setMetaTerm(exam?.term || '');
    setMetaDept(exam?.department || '');
    setMetaInstructions(exam?.instructions || '');
    setMetaFacultyEmails((exam?.assignedFacultyEmails || []).join(', '));
  }, [exam?.id]);

  const totalRubricMarks = computeExamMaxMarks(items);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exam || !metaTitle.trim() || !metaCode.trim()) return;
    setSavingMeta(true);
    setError('');
    setNotice('');
    try {
      const updates: Parameters<typeof onUpdateExamMeta>[1] = {
        title: metaTitle.trim(),
        courseCode: metaCode.trim().toUpperCase(),
        term: metaTerm.trim() || exam.term,
        department: metaDept.trim(),
        instructions: metaInstructions.trim(),
      };
      if (canAssignFaculty) {
        updates.assignedFacultyEmails = metaFacultyEmails
          .split(/[\s,;]+/)
          .map((s) => s.trim().toLowerCase())
          .filter((s) => s.includes('@'));
      }
      await onUpdateExamMeta(exam.id, updates);
      setEditingMeta(false);
      setNotice('Updated paper details and faculty assignments.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update paper details.');
    } finally {
      setSavingMeta(false);
    }
  };

  const openBankPicker = async () => {
    setShowBankPicker(true);
    setBankLoading(true);
    setError('');
    try {
      const list = await listQuestionBank();
      setBankItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Question Bank.');
    } finally {
      setBankLoading(false);
    }
  };

  const handleImportBankItem = (bt: QuestionBankItem) => {
    setItems((prev) => [
      ...prev,
      {
        id: makeSafeId('q'),
        questionNumber: `Q${prev.length + 1}`,
        questionType: bt.questionType,
        choiceGroup: '',
        choiceType: 'compulsory',
        prompt: bt.prompt,
        caseContext: bt.caseContext || '',
        mcqOptionsText: (bt.mcqOptions || []).join('\n'),
        correctOption: bt.correctOption || '',
        negativeMarks: Number(bt.negativeMarks) || 0,
        maxMarks: bt.maxMarks,
        topic: bt.topic || 'General',
        modelAnswer: bt.modelAnswer,
        rubricCriteria: (bt.rubricCriteria || []).map((c) => ({ ...c })),
        keywordsText: (bt.keywords || []).join(', '),
      },
    ]);
    setNotice(`Imported "${bt.title}" from Question Bank. Click Save Answer Key to apply.`);
  };

  const handleSaveQuestionToBank = async (q: EditableQuestion) => {
    if (!exam) return;
    setSavingToBankId(q.id);
    setError('');
    setNotice('');
    try {
      await createQuestionBankItem({
        title: `${exam.courseCode} ${q.questionNumber} — ${q.topic || q.prompt.slice(0, 40) || 'Template'}`.slice(0, 120),
        courseTag: exam.courseCode,
        questionType: q.questionType,
        prompt: q.prompt.trim(),
        caseContext: q.caseContext.trim(),
        mcqOptions: q.mcqOptionsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        correctOption: q.correctOption.trim().toUpperCase(),
        negativeMarks: Math.max(0, Number(q.negativeMarks) || 0),
        maxMarks: Math.max(0.25, Number(q.maxMarks) || 1),
        topic: q.topic.trim() || 'General',
        modelAnswer: q.modelAnswer.trim(),
        rubricCriteria: q.rubricCriteria.filter((c) => c.criterion.trim()),
        keywords: q.keywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        createdBy: user.uid,
        createdByName: user.displayName,
      });
      setNotice(`Saved ${q.questionNumber} to the reusable Question Bank.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save question to bank.');
    } finally {
      setSavingToBankId(null);
    }
  };

  const handleCreatePaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newCode.trim()) {
      setError('Enter both an exam title and exam/course code.');
      return;
    }
    setCreatingPaper(true);
    setError('');
    try {
      await onCreateExam({
        title: newTitle.trim(),
        courseCode: newCode.trim().toUpperCase(),
        department: newDept.trim(),
        term: newTerm.trim() || 'Semester 1 · 2026',
        examDate: new Date().toISOString().slice(0, 10),
        totalMarks: Number(newTotalMarks) || 100,
        passingMarks: Number(newPassingMarks) || 40,
        instructions: '',
      });
      setNewTitle('');
      setNewCode('');
      setShowNewPaper(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create paper.');
    } finally {
      setCreatingPaper(false);
    }
  };

  const handleExtractFromDocs = async () => {
    setError('');
    setNotice('');
    if (!qpFile && !akFile && !qpText.trim() && !akText.trim()) {
      setError('Upload a question paper or answer key file, or paste text below.');
      return;
    }
    if (!exam) return;
    setParsing(true);
    try {
      const payload: Record<string, unknown> = {
        examTitle: exam.title,
        courseCode: exam.courseCode,
        questionPaperText: qpText.trim(),
        answerKeyText: akText.trim(),
      };
      if (qpFile) {
        payload.questionPaper = {
          base64: await fileToBase64(qpFile),
          mimeType: qpFile.type || 'application/pdf',
          fileName: qpFile.name,
        };
      }
      if (akFile) {
        payload.answerKey = {
          base64: await fileToBase64(akFile),
          mimeType: akFile.type || 'application/pdf',
          fileName: akFile.name,
        };
      }

      const resp = await fetch('/api/parse-exam-docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Extraction failed.');
      }

      const extracted: EditableQuestion[] = (data.questions || []).map(
        (q: {
          questionNumber: string;
          questionType?: QuestionType;
          choiceGroup?: string;
          choiceType?: ChoiceType;
          prompt: string;
          caseContext?: string;
          mcqOptions?: string[];
          correctOption?: string;
          negativeMarks?: number;
          maxMarks: number;
          topic: string;
          modelAnswer: string;
          rubricCriteria: RubricCriterion[];
          keywords: string[];
        }) => ({
          id: makeSafeId('q'),
          questionNumber: q.questionNumber,
          questionType:
            q.questionType === 'mcq' || q.questionType === 'case_study'
              ? q.questionType
              : 'subjective',
          choiceGroup: (q.choiceGroup || '').toUpperCase(),
          choiceType: q.choiceType === 'or' || q.choiceType === 'and' ? q.choiceType : 'compulsory',
          prompt: q.prompt,
          caseContext: q.caseContext || '',
          mcqOptionsText: (q.mcqOptions || []).join('\n'),
          correctOption: (q.correctOption || '').toUpperCase(),
          negativeMarks: Number(q.negativeMarks) || 0,
          maxMarks: q.maxMarks,
          topic: q.topic,
          modelAnswer: q.modelAnswer,
          rubricCriteria: q.rubricCriteria || [],
          keywordsText: (q.keywords || []).join(', '),
        })
      );

      setItems(extracted);
      setNotice(
        `Extracted ${extracted.length} questions totaling ${data.detectedTotalMarks} marks. Review carefully and click Save Answer Key.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse documents.');
    } finally {
      setParsing(false);
    }
  };

  const handleSave = async () => {
    setError('');
    setNotice('');
    if (items.length === 0) {
      setError('Add at least one question before saving.');
      return;
    }
    if (!exam) return;
    setSaving(true);
    try {
      await onSaveQuestions(
        items.map((q) => ({
          id: q.id,
          questionNumber: q.questionNumber.trim() || 'Q1',
          questionType: q.questionType,
          choiceGroup: q.choiceGroup.trim().toUpperCase(),
          choiceType: q.choiceType,
          prompt: q.prompt.trim(),
          caseContext: q.caseContext.trim(),
          mcqOptions: q.mcqOptionsText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
          correctOption: q.correctOption.trim().toUpperCase(),
          negativeMarks: Math.max(0, Number(q.negativeMarks) || 0),
          maxMarks: Math.max(0.25, Number(q.maxMarks) || 1),
          topic: q.topic.trim() || 'General',
          modelAnswer: q.modelAnswer.trim(),
          rubricCriteria: q.rubricCriteria.filter((c) => c.criterion.trim().length > 0),
          keywords: q.keywordsText
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        })),
        {
          questionPaperFileName: qpFile?.name || exam.questionPaperFileName,
          answerKeyFileName: akFile?.name || exam.answerKeyFileName,
        }
      );
      setNotice('Question paper and faculty answer key saved successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save answer key.');
    } finally {
      setSaving(false);
    }
  };

  const addQuestion = () => {
    setItems((prev) => [
      ...prev,
      {
        id: makeSafeId('q'),
        questionNumber: `Q${prev.length + 1}`,
        questionType: 'subjective',
        choiceGroup: '',
        choiceType: 'compulsory',
        prompt: '',
        caseContext: '',
        mcqOptionsText: '',
        correctOption: '',
        negativeMarks: 0,
        maxMarks: 10,
        topic: 'General',
        modelAnswer: '',
        rubricCriteria: [{ criterion: 'Core Concept & Accuracy', marks: 10, description: '' }],
        keywordsText: '',
      },
    ]);
  };

  const updateItem = (idx: number, patch: Partial<EditableQuestion>) => {
    setItems((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const updateCriterion = (qIdx: number, cIdx: number, patch: Partial<RubricCriterion>) => {
    setItems((prev) =>
      prev.map((q, i) =>
        i === qIdx
          ? {
              ...q,
              rubricCriteria: q.rubricCriteria.map((c, j) => (j === cIdx ? { ...c, ...patch } : c)),
            }
          : q
      )
    );
  };

  const paperSelectorCard = (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="grid lg:grid-cols-12 gap-3 items-end">
        <div className="lg:col-span-4">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Filter by Exam Code or Title
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={paperFilter}
              onChange={(e) => setPaperFilter(e.target.value)}
              placeholder="e.g. CS204 or Operating Systems"
              className="w-full pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>
        </div>

        <div className="lg:col-span-5">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Selected Paper (Exam Code · Exam Title · Term)
          </label>
          <select
            value={exam?.id || ''}
            onChange={(e) => {
              const found = exams.find((x) => x.id === e.target.value);
              if (found) void onSelectExam(found);
            }}
            className="w-full px-3 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
          >
            {filteredExams.length === 0 ? (
              <option value="">No matching papers</option>
            ) : (
              <>
                {!exam && <option value="">Choose a paper / exam...</option>}
                {filteredExams.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.courseCode} — {item.title} ({item.term})
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        <div className="lg:col-span-3 flex items-center justify-end gap-2">
          {exam && !isLocked && (
            <button
              type="button"
              onClick={() => setEditingMeta((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              {editingMeta ? 'Cancel' : 'Edit Title/Code'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNewPaper(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Paper
          </button>
        </div>
      </div>

      {exam && editingMeta && (
        <form onSubmit={handleSaveMeta} className="pt-4 border-t border-slate-100 space-y-3">
          <div className="grid sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Exam Title
              </label>
              <input
                type="text"
                required
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                maxLength={160}
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Exam / Course Code
              </label>
              <input
                type="text"
                required
                value={metaCode}
                onChange={(e) => setMetaCode(e.target.value)}
                maxLength={32}
                className="w-full px-3 py-1.5 text-sm font-mono uppercase border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Term</label>
              <input
                type="text"
                value={metaTerm}
                onChange={(e) => setMetaTerm(e.target.value)}
                maxLength={60}
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Department
              </label>
              <input
                type="text"
                value={metaDept}
                onChange={(e) => setMetaDept(e.target.value)}
                maxLength={120}
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 flex gap-2 items-end">
              <div className="flex-1">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Faculty Grading Instructions
                </label>
                <input
                  type="text"
                  value={metaInstructions}
                  onChange={(e) => setMetaInstructions(e.target.value)}
                  maxLength={2000}
                  placeholder="Optional step-marking or diagram notes..."
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={savingMeta}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {savingMeta ? 'Saving...' : 'Save Details'}
              </button>
            </div>
          </div>

          {canAssignFaculty && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="block text-[11px] font-medium text-slate-600">
                Assigned Faculty Emails (comma-separated — scopes who can view & grade this paper)
              </label>
              <input
                type="text"
                value={metaFacultyEmails}
                onChange={(e) => setMetaFacultyEmails(e.target.value)}
                placeholder="prof.sharma@college.edu, dr.lee@college.edu"
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
              />
              {staffDirectory.filter((u) => u.role === 'faculty').length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-500">Quick toggle:</span>
                  {staffDirectory
                    .filter((u) => u.role === 'faculty')
                    .map((fac) => {
                      const list = metaFacultyEmails
                        .split(/[\s,;]+/)
                        .map((s) => s.trim().toLowerCase())
                        .filter(Boolean);
                      const active = list.includes(fac.email.toLowerCase());
                      return (
                        <button
                          key={fac.uid}
                          type="button"
                          onClick={() => {
                            const next = active
                              ? list.filter((x) => x !== fac.email.toLowerCase())
                              : [...list, fac.email.toLowerCase()];
                            setMetaFacultyEmails(next.join(', '));
                          }}
                          className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                            active
                              ? 'bg-blue-50 border-blue-300 text-blue-800 font-medium'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {fac.displayName} ({fac.email})
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  );

  const newPaperModal = showNewPaper ? (
    <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-bold text-slate-900">Add New Paper / Exam</h2>
          <button
            type="button"
            onClick={() => setShowNewPaper(false)}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleCreatePaper} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Exam Title</label>
              <input
                type="text"
                required
                placeholder="e.g. Algorithms End-Term"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                maxLength={160}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Exam Code</label>
              <input
                type="text"
                required
                placeholder="CS302"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                maxLength={32}
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                maxLength={120}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Term</label>
              <input
                type="text"
                required
                value={newTerm}
                onChange={(e) => setNewTerm(e.target.value)}
                maxLength={60}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Total Marks</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={newTotalMarks}
                onChange={(e) => setNewTotalMarks(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Passing Marks</label>
              <input
                type="number"
                min={0}
                max={1000}
                value={newPassingMarks}
                onChange={(e) => setNewPassingMarks(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowNewPaper(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingPaper}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {creatingPaper ? 'Creating...' : 'Create Paper'}
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  if (!exam) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Question Paper & Answer Key
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Select a paper by exam code or title, or create a new paper to upload its question
            paper and faculty answer key.
          </p>
        </div>
        {paperSelectorCard}
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
          {exams.length === 0
            ? 'No papers created yet. Click New Paper above to add your first examination.'
            : 'Choose a paper from the dropdown above to view or upload its question paper and answer key.'}
        </div>
        {newPaperModal}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-slate-500">
            {exam.courseCode} · {exam.term} · {exam.questionsCount} questions
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Question Paper & Answer Key
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Select a paper or exam code below, then upload the question paper and faculty answer key.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={saving || isLocked || items.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Answer Key
          </button>
          {questions.length > 0 && (
            <button
              onClick={onGoToBatch}
              className="px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Proceed to Batch Upload
            </button>
          )}
        </div>
      </div>

      {paperSelectorCard}
      {newPaperModal}

      {isLocked && (
        <div className="flex items-center gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0" />
          This exam is finalized. Only an administrator can modify the question paper or rubric.
        </div>
      )}

      {/* Upload Dropzones */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="grid md:grid-cols-2 gap-6">
          {/* Question Paper */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-900">1. Question Paper</label>
              <span className="text-xs text-slate-500">
                {exam.questionPaperFileName ? `Saved: ${exam.questionPaperFileName}` : 'PDF or Image'}
              </span>
            </div>
            <label
              className={`block border border-dashed rounded-lg p-5 text-center transition-colors ${
                isLocked
                  ? 'border-slate-200 bg-slate-50 cursor-not-allowed'
                  : qpFile
                  ? 'border-blue-600 bg-blue-50/40 cursor-pointer'
                  : 'border-slate-300 hover:border-slate-400 bg-[#F7F8FA] cursor-pointer'
              }`}
            >
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                disabled={isLocked}
                onChange={(e) => setQpFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <FileUp className="w-5 h-5 text-slate-400 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-800 truncate">
                {qpFile ? qpFile.name : 'Click to upload Question Paper'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                PDF, PNG, JPG or WebP (max 20 MB)
              </div>
            </label>
            <textarea
              rows={2}
              disabled={isLocked}
              value={qpText}
              onChange={(e) => setQpText(e.target.value)}
              placeholder="Or paste question paper text here..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>

          {/* Faculty Answer Key */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-900">
                2. Faculty Answer Key & Rubric
              </label>
              <span className="text-xs text-slate-500">
                {exam.answerKeyFileName ? `Saved: ${exam.answerKeyFileName}` : 'PDF or Image'}
              </span>
            </div>
            <label
              className={`block border border-dashed rounded-lg p-5 text-center transition-colors ${
                isLocked
                  ? 'border-slate-200 bg-slate-50 cursor-not-allowed'
                  : akFile
                  ? 'border-blue-600 bg-blue-50/40 cursor-pointer'
                  : 'border-slate-300 hover:border-slate-400 bg-[#F7F8FA] cursor-pointer'
              }`}
            >
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                disabled={isLocked}
                onChange={(e) => setAkFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <FileUp className="w-5 h-5 text-slate-400 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-800 truncate">
                {akFile ? akFile.name : 'Click to upload Answer Key / Rubric'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                PDF, PNG, JPG or WebP (max 20 MB)
              </div>
            </label>
            <textarea
              rows={2}
              disabled={isLocked}
              value={akText}
              onChange={(e) => setAkText(e.target.value)}
              placeholder="Or paste faculty model answers and marking scheme..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
          <div className="text-xs text-slate-500">
            Automatically parses questions, sub-parts, max marks, expected answers, and rubric
            criteria into editable rows below.
          </div>
          <button
            type="button"
            onClick={handleExtractFromDocs}
            disabled={parsing || isLocked}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {parsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Extracting Rubric...
              </>
            ) : (
              'Extract Questions & Rubric'
            )}
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Extracted / Editable Rubric List */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">
              Question-Wise Grading Rubric
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {items.length} question items · {totalRubricMarks} effective total marks (OR groups count once)
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isLocked && (
              <button
                type="button"
                onClick={() => void openBankPicker()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
              >
                <BookMarked className="w-3.5 h-3.5" />
                Import from Bank
              </button>
            )}
            <button
              type="button"
              onClick={addQuestion}
              disabled={isLocked}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Question
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <p className="text-sm text-slate-600">
              No questions configured yet. Upload your question paper and answer key above, or add
              questions manually.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((q, qIdx) => (
              <div key={q.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-3 justify-between">
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={q.questionNumber}
                      onChange={(e) => updateItem(qIdx, { questionNumber: e.target.value })}
                      className="w-20 px-2.5 py-1.5 text-sm font-mono font-semibold border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                      aria-label="Question Number"
                    />
                    <input
                      type="text"
                      disabled={isLocked}
                      value={q.topic}
                      placeholder="Topic"
                      onChange={(e) => updateItem(qIdx, { topic: e.target.value })}
                      className="w-40 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                      aria-label="Topic"
                    />
                    <select
                      disabled={isLocked}
                      value={q.questionType}
                      onChange={(e) => {
                        const qt = e.target.value as QuestionType;
                        updateItem(qIdx, {
                          questionType: qt,
                          maxMarks: qt === 'mcq' && q.maxMarks === 10 ? 1 : q.maxMarks,
                        });
                      }}
                      className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-blue-700"
                      aria-label="Question Type"
                    >
                      <option value="subjective">Subjective / Math / Diagram</option>
                      <option value="mcq">MCQ / Objective</option>
                      <option value="case_study">Case Study Sub-Question</option>
                    </select>
                    <select
                      disabled={isLocked}
                      value={q.choiceType}
                      onChange={(e) => {
                        const ct = e.target.value as ChoiceType;
                        updateItem(qIdx, {
                          choiceType: ct,
                          choiceGroup:
                            ct !== 'compulsory' && !q.choiceGroup
                              ? q.questionNumber.replace(/[a-zA-Z()]+$/, '') || 'G1'
                              : ct === 'compulsory'
                              ? ''
                              : q.choiceGroup,
                        });
                      }}
                      className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-blue-700"
                      aria-label="Question Choice Type"
                    >
                      <option value="compulsory">Compulsory</option>
                      <option value="or">OR Option</option>
                      <option value="and">AND Part</option>
                    </select>
                    {q.choiceType !== 'compulsory' && (
                      <input
                        type="text"
                        disabled={isLocked}
                        value={q.choiceGroup}
                        placeholder="Group (e.g. Q2)"
                        onChange={(e) =>
                          updateItem(qIdx, { choiceGroup: e.target.value.toUpperCase() })
                        }
                        maxLength={24}
                        className="w-24 px-2 py-1.5 text-xs font-mono uppercase border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                        aria-label="Choice Group"
                      />
                    )}
                    <div className="flex items-center gap-1.5 text-xs text-slate-600">
                      <span>Max Marks:</span>
                      <input
                        type="number"
                        step="0.25"
                        min={0.25}
                        max={200}
                        disabled={isLocked}
                        value={q.maxMarks}
                        onChange={(e) => updateItem(qIdx, { maxMarks: Number(e.target.value) })}
                        className="w-16 px-2 py-1.5 text-sm font-mono tabular-nums text-right border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={savingToBankId === q.id}
                      onClick={() => void handleSaveQuestionToBank(q)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-blue-700 border border-slate-200 rounded-md hover:border-blue-200 hover:bg-blue-50/50 cursor-pointer disabled:opacity-50"
                      title="Save this question and rubric as a reusable Question Bank template"
                    >
                      <BookMarked className="w-3 h-3" />
                      {savingToBankId === q.id ? 'Saving...' : 'Save to Bank'}
                    </button>
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== qIdx))}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                        aria-label={`Remove ${q.questionNumber}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {(q.questionType === 'case_study' || q.caseContext.trim().length > 0) && (
                  <div>
                    <label className="block text-xs font-medium text-indigo-900 mb-1">
                      Case Study Passage / Scenario Context
                    </label>
                    <textarea
                      rows={3}
                      disabled={isLocked}
                      value={q.caseContext}
                      onChange={(e) => updateItem(qIdx, { caseContext: e.target.value })}
                      placeholder="Shared case passage, data table, numbers, or scenario that sub-questions refer to..."
                      maxLength={4000}
                      className="w-full px-3 py-2 text-xs bg-indigo-50/40 border border-indigo-200/80 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                )}

                <div className="grid lg:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Question Prompt
                    </label>
                    <textarea
                      rows={3}
                      disabled={isLocked}
                      value={q.prompt}
                      onChange={(e) => updateItem(qIdx, { prompt: e.target.value })}
                      placeholder="Question text as printed on the exam paper..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Faculty Model Answer {q.questionType === 'mcq' ? '/ Explanation' : ''}
                    </label>
                    <textarea
                      rows={3}
                      disabled={isLocked}
                      value={q.modelAnswer}
                      onChange={(e) => updateItem(qIdx, { modelAnswer: e.target.value })}
                      placeholder={
                        q.questionType === 'mcq'
                          ? 'Brief rationale for why the correct option is right...'
                          : 'Expected key answer, derivation, or main points...'
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
                    />
                  </div>
                </div>

                {q.questionType === 'mcq' && (
                  <div className="grid lg:grid-cols-12 gap-4 pt-2 border-t border-slate-100">
                    <div className="lg:col-span-6">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        MCQ Options (one per line)
                      </label>
                      <textarea
                        rows={4}
                        disabled={isLocked}
                        value={q.mcqOptionsText}
                        onChange={(e) => updateItem(qIdx, { mcqOptionsText: e.target.value })}
                        placeholder={'A) First option\nB) Second option\nC) Third option\nD) Fourth option'}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                    </div>
                    <div className="lg:col-span-3">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Correct Option Key
                      </label>
                      <input
                        type="text"
                        disabled={isLocked}
                        value={q.correctOption}
                        onChange={(e) =>
                          updateItem(qIdx, { correctOption: e.target.value.toUpperCase() })
                        }
                        placeholder="e.g. B or A, C"
                        maxLength={40}
                        className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                      <p className="text-[11px] text-slate-400 mt-1">
                        Supports single (B), multi (A, C), or TRUE/FALSE.
                      </p>
                    </div>
                    <div className="lg:col-span-3">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Negative Mark (wrong ans)
                      </label>
                      <input
                        type="number"
                        step="0.25"
                        min={0}
                        max={50}
                        disabled={isLocked}
                        value={q.negativeMarks}
                        onChange={(e) =>
                          updateItem(qIdx, { negativeMarks: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums text-right border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                      <p className="text-[11px] text-slate-400 mt-1">
                        Unanswered always scores 0.
                      </p>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">
                      Marking Breakdown / Rubric Criteria
                    </span>
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() =>
                          updateItem(qIdx, {
                            rubricCriteria: [
                              ...q.rubricCriteria,
                              { criterion: '', marks: 1, description: '' },
                            ],
                          })
                        }
                        className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                      >
                        + Add Criterion
                      </button>
                    )}
                  </div>
                  {q.rubricCriteria.map((c, cIdx) => (
                    <div key={cIdx} className="grid sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={c.criterion}
                        placeholder="Criterion name"
                        onChange={(e) =>
                          updateCriterion(qIdx, cIdx, { criterion: e.target.value })
                        }
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                      />
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={200}
                        disabled={isLocked}
                        value={c.marks}
                        onChange={(e) =>
                          updateCriterion(qIdx, cIdx, { marks: Number(e.target.value) })
                        }
                        className="sm:col-span-1 px-2 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-200 rounded-md"
                      />
                      <input
                        type="text"
                        disabled={isLocked}
                        value={c.description}
                        placeholder="What earns these marks..."
                        onChange={(e) =>
                          updateCriterion(qIdx, cIdx, { description: e.target.value })
                        }
                        className="sm:col-span-6 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                      />
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() =>
                            updateItem(qIdx, {
                              rubricCriteria: q.rubricCriteria.filter((_, j) => j !== cIdx),
                            })
                          }
                          className="sm:col-span-1 text-slate-400 hover:text-red-700 flex justify-center cursor-pointer"
                          aria-label="Remove criterion"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Keywords (comma-separated)
                  </label>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={q.keywordsText}
                    onChange={(e) => updateItem(qIdx, { keywordsText: e.target.value })}
                    placeholder="e.g. time complexity, recursion, memoization, base case"
                    className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showBankPicker && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Import from Question Bank
                </h2>
                <p className="text-xs text-slate-500">
                  Click any reusable question or rubric template to append it to {exam.courseCode}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBankPicker(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-3 border-b border-slate-100">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search templates by title, course tag, or topic..."
                  value={bankSearch}
                  onChange={(e) => setBankSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F7F8FA]">
              {bankLoading ? (
                <div className="text-center text-xs text-slate-500 py-8">Loading templates...</div>
              ) : (
                bankItems
                  .filter((bt) => {
                    const q = bankSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      bt.title.toLowerCase().includes(q) ||
                      bt.courseTag.toLowerCase().includes(q) ||
                      bt.topic.toLowerCase().includes(q)
                    );
                  })
                  .map((bt) => (
                    <div
                      key={bt.id}
                      className="bg-white border border-slate-200 rounded-lg p-4 flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">{bt.title}</div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {bt.courseTag || 'GENERAL'} · {bt.questionType.toUpperCase()} · {bt.maxMarks} marks
                          {bt.topic ? ` · ${bt.topic}` : ''}
                        </div>
                        {bt.prompt && (
                          <p className="text-xs text-slate-600 mt-1 line-clamp-2">{bt.prompt}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleImportBankItem(bt)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  ))
              )}
              {!bankLoading && bankItems.length === 0 && (
                <div className="text-center text-xs text-slate-500 py-8">
                  No saved templates yet. Use &ldquo;Save to Bank&rdquo; on any question card first.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
