import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  FileUp,
  HardDrive,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  BatchJob,
  Exam,
  ExamQuestion,
  makeSafeId,
  QuestionAssessment,
  StaffUser,
  StudentScript,
} from '../types';
import { fileToBase64 } from '../lib/pdfCache';
import { uploadScanToStorage } from '../lib/storageApi';
import {
  createBatchJob,
  createScript,
  syncExamMetrics,
  updateBatchJob,
} from '../lib/firestoreApi';

interface QueueItem {
  localId: string;
  file: File;
  studentNameHint: string;
  rollNumberHint: string;
  sectionHint: string;
  state: 'queued' | 'processing' | 'done' | 'error';
  message: string;
  resultSummary?: string;
  syncedToCloud?: boolean;
}

interface SessionSubmission {
  scriptId: string;
  enrollmentNo: string;
  studentName: string;
  fileName: string;
  score: string;
  gradeBand: string;
  confidence: number;
  syncedToCloud: boolean;
}

interface BatchUploadViewProps {
  exam: Exam;
  questions: ExamQuestion[];
  scripts: StudentScript[];
  batches: BatchJob[];
  user: StaffUser;
  onRefreshExamData: () => Promise<void>;
  onGoToSetup: () => void;
  onGoToResults: () => void;
}

const ACCEPTED_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const BatchUploadView: React.FC<BatchUploadViewProps> = ({
  exam,
  questions,
  scripts,
  batches,
  user,
  onRefreshExamData,
  onGoToSetup,
  onGoToResults,
}) => {
  const [uploadMode, setUploadMode] = useState<'single' | 'bulk'>('single');

  // Single-student sequential intake state
  const [singleEnrollment, setSingleEnrollment] = useState('');
  const [singleName, setSingleName] = useState('');
  const [singleSection, setSingleSection] = useState('');
  const [singleFile, setSingleFile] = useState<File | null>(null);
  const [singleDragging, setSingleDragging] = useState(false);
  const [singleProcessing, setSingleProcessing] = useState(false);
  const [singleError, setSingleError] = useState('');
  const [singleNotice, setSingleNotice] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [sessionSubmissions, setSessionSubmissions] = useState<SessionSubmission[]>([]);
  const singleFileInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk queue state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [batchLabel, setBatchLabel] = useState(
    `Batch ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
  );
  const [running, setRunning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const cancelRef = useRef(false);

  const isLocked = exam.status === 'finalized' && user.role !== 'admin';
  const canProcess = questions.length > 0 && !isLocked;

  const evaluateAndStoreFile = async (params: {
    file: File;
    enrollmentNo: string;
    studentName: string;
    section: string;
  }) => {
    const base64 = await fileToBase64(params.file);
    const resp = await fetch('/api/grade-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scriptFile: {
          base64,
          mimeType: params.file.type || 'application/pdf',
          fileName: params.file.name,
        },
        questions: questions.map((q) => ({
          id: q.id,
          questionNumber: q.questionNumber,
          questionType: q.questionType || 'subjective',
          choiceGroup: q.choiceGroup || '',
          choiceType: q.choiceType || 'compulsory',
          prompt: q.prompt,
          caseContext: q.caseContext || '',
          mcqOptions: q.mcqOptions || [],
          correctOption: q.correctOption || '',
          negativeMarks: Number(q.negativeMarks) || 0,
          maxMarks: q.maxMarks,
          topic: q.topic,
          modelAnswer: q.modelAnswer,
          rubricCriteria: q.rubricCriteria,
          keywords: q.keywords,
        })),
        examMeta: {
          title: exam.title,
          courseCode: exam.courseCode,
          totalMarks: exam.totalMarks,
          instructions: exam.instructions,
        },
        studentHint: {
          studentName: params.studentName.trim(),
          rollNumber: params.enrollmentNo.trim().toUpperCase(),
          section: params.section.trim(),
        },
      }),
    });

    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || 'Evaluation request failed.');
    }

    const scriptId = makeSafeId('scr');
    const uploadRes = await uploadScanToStorage(exam.id, scriptId, params.file);
    if (uploadRes.warning) {
      setStorageWarning(uploadRes.warning);
    }

    const resolvedEnrollment = params.enrollmentNo.trim().toUpperCase() || data.rollNumber;
    const saved = await createScript({
      id: scriptId,
      examId: exam.id,
      studentName: params.studentName.trim() || data.studentName,
      rollNumber: resolvedEnrollment,
      section: params.section.trim() || data.section,
      fileName: params.file.name,
      pageCount: data.pageCount,
      status: data.status,
      totalAwarded: data.totalAwarded,
      maxMarks: data.maxMarks,
      percentage: data.percentage,
      gradeBand: data.gradeBand,
      ocrConfidence: data.ocrConfidence,
      rawOcrText: data.rawOcrText,
      overallFeedback: data.overallFeedback,
      strengths: data.strengths || [],
      areasToImprove: data.areasToImprove || [],
      questionAssessments: (data.questionAssessments || []) as QuestionAssessment[],
      uploadedBy: user.uid,
      storagePath: uploadRes.storagePath,
      storageMimeType: uploadRes.storageMimeType,
    });

    return { saved, data, syncedToCloud: uploadRes.syncedToCloud, resolvedEnrollment };
  };

  const handleSingleFileSelect = (file: File | null) => {
    setSingleError('');
    if (!file) {
      setSingleFile(null);
      return;
    }
    if (!ACCEPTED_TYPES.has(file.type)) {
      setSingleError(`Unsupported format: ${file.name}. Use PDF, PNG, JPEG, or WebP.`);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setSingleError(`File exceeds 20 MB limit: ${file.name}`);
      return;
    }
    setSingleFile(file);
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canProcess || singleProcessing) return;
    setSingleError('');
    setSingleNotice('');

    if (!singleEnrollment.trim()) {
      setSingleError('Enter the student Enrollment No so this copy is clearly identified.');
      return;
    }
    if (!singleFile) {
      setSingleError('Attach the student scanned PDF or image copy.');
      return;
    }

    setSingleProcessing(true);
    try {
      const { saved, data, syncedToCloud, resolvedEnrollment } = await evaluateAndStoreFile({
        file: singleFile,
        enrollmentNo: singleEnrollment,
        studentName: singleName,
        section: singleSection,
      });

      const nextList = [...scripts, saved];
      await syncExamMetrics(exam.id, nextList, 'in_review').catch(() => {});
      await onRefreshExamData();

      setSessionSubmissions((prev) => [
        {
          scriptId: saved.id,
          enrollmentNo: resolvedEnrollment,
          studentName: saved.studentName,
          fileName: singleFile.name,
          score: `${data.totalAwarded}/${data.maxMarks}`,
          gradeBand: data.gradeBand,
          confidence: data.ocrConfidence,
          syncedToCloud,
        },
        ...prev,
      ]);

      setSingleNotice(
        `Graded ${resolvedEnrollment} (${saved.studentName}) — ${data.totalAwarded}/${data.maxMarks} (${data.gradeBand}). Ready for the next student copy.`
      );
      setSingleEnrollment('');
      setSingleName('');
      setSingleFile(null);
      if (singleFileInputRef.current) singleFileInputRef.current.value = '';
    } catch (err) {
      setSingleError(err instanceof Error ? err.message : 'Failed to grade student copy.');
    } finally {
      setSingleProcessing(false);
    }
  };

  const appendFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    setGlobalError('');
    const added: QueueItem[] = [];
    const rejected: string[] = [];

    for (const file of Array.from(fileList)) {
      if (!ACCEPTED_TYPES.has(file.type)) {
        rejected.push(`${file.name} (unsupported format)`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        rejected.push(`${file.name} (exceeds 20 MB limit)`);
        continue;
      }
      const base = file.name.replace(/\.[^.]+$/, '');
      const parts = base.split(/[_-]+/).filter(Boolean);
      const rollGuess = parts.length > 0 && /\d/.test(parts[0]) ? parts[0].toUpperCase() : '';
      added.push({
        localId: makeSafeId('qi'),
        file,
        studentNameHint: '',
        rollNumberHint: rollGuess,
        sectionHint: '',
        state: 'queued',
        message: 'Ready to process',
      });
    }

    if (rejected.length > 0) {
      setGlobalError(`Skipped: ${rejected.join(', ')}`);
    }
    if (added.length > 0) {
      setQueue((prev) => [...prev, ...added]);
    }
  };

  const updateItem = (localId: string, patch: Partial<QueueItem>) => {
    setQueue((prev) => prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it)));
  };

  const runBatch = async (onlyFailed = false) => {
    const targets = queue.filter((it) => (onlyFailed ? it.state === 'error' : it.state === 'queued'));
    if (targets.length === 0 || !canProcess) return;

    setRunning(true);
    setGlobalError('');
    cancelRef.current = false;

    let batchJob: BatchJob | null = null;
    try {
      batchJob = await createBatchJob({
        examId: exam.id,
        label: batchLabel.trim() || 'Exam Scan Batch',
        totalFiles: targets.length,
        createdBy: user.uid,
        createdByName: user.displayName,
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to start batch job.');
      setRunning(false);
      return;
    }

    let processed = 0;
    let failed = 0;
    const newlyCreatedScripts: StudentScript[] = [...scripts];

    const processSingle = async (item: QueueItem) => {
      if (cancelRef.current) return;
      updateItem(item.localId, { state: 'processing', message: 'Running OCR & rubric grading...' });
      try {
        const { saved, data, syncedToCloud, resolvedEnrollment } = await evaluateAndStoreFile({
          file: item.file,
          enrollmentNo: item.rollNumberHint,
          studentName: item.studentNameHint,
          section: item.sectionHint,
        });
        newlyCreatedScripts.push(saved);
        processed += 1;
        updateItem(item.localId, {
          state: 'done',
          syncedToCloud,
          message: `Graded (${data.ocrConfidence}% OCR confidence)`,
          resultSummary: `${resolvedEnrollment} · ${saved.studentName} · ${data.totalAwarded}/${data.maxMarks} (${data.gradeBand})`,
        });
      } catch (err) {
        failed += 1;
        updateItem(item.localId, {
          state: 'error',
          message: err instanceof Error ? err.message : 'Failed to process script.',
        });
      }

      if (batchJob) {
        await updateBatchJob(exam.id, batchJob.id, {
          processedCount: processed,
          failedCount: failed,
          status: 'running',
        }).catch(() => {});
      }
    };

    const cursor = { index: 0 };
    const worker = async () => {
      while (cursor.index < targets.length && !cancelRef.current) {
        const current = targets[cursor.index++];
        await processSingle(current);
      }
    };

    await Promise.all([worker(), worker()]);

    if (batchJob) {
      const finalStatus: BatchJob['status'] = cancelRef.current
        ? 'cancelled'
        : failed > 0
        ? 'completed_with_errors'
        : 'completed';
      await updateBatchJob(exam.id, batchJob.id, {
        processedCount: processed,
        failedCount: failed,
        status: finalStatus,
      }).catch(() => {});
    }

    await syncExamMetrics(exam.id, newlyCreatedScripts, 'in_review').catch(() => {});
    await onRefreshExamData();
    setRunning(false);
  };

  const queuedCount = queue.filter((q) => q.state === 'queued').length;
  const doneCount = queue.filter((q) => q.state === 'done').length;
  const failedCount = queue.filter((q) => q.state === 'error').length;
  const progressPct = queue.length > 0 ? Math.round(((doneCount + failedCount) / queue.length) * 100) : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-slate-500">
            {exam.courseCode} · {questions.length} answer key questions · {exam.totalMarks} marks
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Upload & Grade Copies
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Upload one student copy at a time with an explicit Enrollment No, or switch to Bulk
            Queue for multiple files at once.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setUploadMode('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                uploadMode === 'single'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              One-by-One Copy
            </button>
            <button
              type="button"
              onClick={() => setUploadMode('bulk')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                uploadMode === 'bulk'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bulk Queue
            </button>
          </div>
          {scripts.length > 0 && (
            <button
              onClick={onGoToResults}
              className="px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Review {scripts.length} Graded Copies
            </button>
          )}
        </div>
      </div>

      {questions.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 bg-amber-50 border border-amber-200 rounded-xl p-5">
          <div className="flex items-start gap-3 text-amber-900">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold">Answer key required first</div>
              <p className="text-xs mt-0.5 text-amber-800">
                Upload your question paper and faculty answer key before grading student scripts.
              </p>
            </div>
          </div>
          <button
            onClick={onGoToSetup}
            className="px-3.5 py-2 text-xs font-medium text-white bg-amber-800 rounded-lg hover:bg-amber-900 cursor-pointer"
          >
            Configure Answer Key
          </button>
        </div>
      )}

      {isLocked && (
        <div className="flex items-center gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0" />
          This exam is finalized and locked. Only an Administrator can upload or modify scripts.
        </div>
      )}

      {storageWarning && (
        <div className="flex items-start gap-2 text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-lg px-4 py-2.5">
          <HardDrive className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
          <span>{storageWarning}</span>
        </div>
      )}

      {uploadMode === 'single' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSingleSubmit}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-700" />
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Student Copy #{scripts.length + 1}
                </h2>
              </div>
              <span className="text-xs text-slate-500 font-mono">
                {scripts.length} saved · Enter Enrollment No then attach PDF
              </span>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Enrollment No <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  disabled={!canProcess || singleProcessing}
                  placeholder="e.g. EN2026041"
                  value={singleEnrollment}
                  onChange={(e) => setSingleEnrollment(e.target.value.toUpperCase())}
                  maxLength={60}
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Student Name (optional)
                </label>
                <input
                  type="text"
                  disabled={!canProcess || singleProcessing}
                  placeholder="Auto-filled from OCR if blank"
                  value={singleName}
                  onChange={(e) => setSingleName(e.target.value)}
                  maxLength={160}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Section (optional)
                </label>
                <input
                  type="text"
                  disabled={!canProcess || singleProcessing}
                  placeholder="e.g. A"
                  value={singleSection}
                  onChange={(e) => setSingleSection(e.target.value)}
                  maxLength={40}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (canProcess && !singleProcessing) setSingleDragging(true);
              }}
              onDragLeave={() => setSingleDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setSingleDragging(false);
                if (canProcess && !singleProcessing) {
                  handleSingleFileSelect(e.dataTransfer.files?.[0] || null);
                }
              }}
              className={`border-2 border-dashed rounded-xl p-7 text-center transition-colors ${
                singleDragging
                  ? 'border-blue-600 bg-blue-50/40'
                  : singleFile
                  ? 'border-emerald-500 bg-emerald-50/30'
                  : canProcess
                  ? 'border-slate-300 hover:border-slate-400 bg-[#F7F8FA]'
                  : 'border-slate-200 bg-slate-50 opacity-70'
              }`}
            >
              <FileUp className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              {singleFile ? (
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-slate-900">{singleFile.name}</div>
                  <div className="text-xs font-mono text-slate-500">
                    {(singleFile.size / 1024 / 1024).toFixed(2)} MB · Ready to upload & grade
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-slate-900">
                    Drop this student&apos;s complete answer booklet PDF or image
                  </div>
                  <div className="text-xs text-slate-500">
                    PDF, PNG, JPEG, WebP up to 20 MB · Stored securely with Magic Ink markings
                  </div>
                </div>
              )}

              <div className="mt-4 flex items-center justify-center gap-3">
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
                    canProcess && !singleProcessing
                      ? 'bg-slate-900 text-white hover:bg-slate-800 cursor-pointer'
                      : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <input
                    ref={singleFileInputRef}
                    type="file"
                    disabled={!canProcess || singleProcessing}
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={(e) => handleSingleFileSelect(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                  {singleFile ? 'Replace File' : 'Choose Student Copy'}
                </label>
                {singleFile && !singleProcessing && (
                  <button
                    type="button"
                    onClick={() => {
                      setSingleFile(null);
                      if (singleFileInputRef.current) singleFileInputRef.current.value = '';
                    }}
                    className="text-xs text-slate-600 hover:text-red-700 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            {singleError && (
              <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{singleError}</span>
              </div>
            )}
            {singleNotice && (
              <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{singleNotice}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <span className="text-xs text-slate-500">
                After grading finishes, the form resets so you can immediately upload the next
                student&apos;s copy.
              </span>
              <button
                type="submit"
                disabled={!canProcess || singleProcessing || !singleFile || !singleEnrollment.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {singleProcessing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    OCR & Grading Copy...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    Grade & Save Copy
                  </>
                )}
              </button>
            </div>
          </form>

          {sessionSubmissions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Uploaded This Session ({sessionSubmissions.length})
                </h3>
                <button
                  type="button"
                  onClick={onGoToResults}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  Open Results →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500 font-medium">
                      <th className="py-2.5 px-5">Enrollment No</th>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">File</th>
                      <th className="py-2.5 px-3 text-right">Score</th>
                      <th className="py-2.5 px-3 text-right">OCR Conf.</th>
                      <th className="py-2.5 px-5 text-right">PDF Storage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sessionSubmissions.map((sub) => (
                      <tr key={sub.scriptId}>
                        <td className="py-2.5 px-5 font-mono font-semibold text-slate-900">
                          {sub.enrollmentNo}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800">{sub.studentName}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 truncate max-w-[200px]">
                          {sub.fileName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {sub.score} ({sub.gradeBand})
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {sub.confidence}%
                        </td>
                        <td className="py-2.5 px-5 text-right">
                          {sub.syncedToCloud ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <Cloud className="w-3.5 h-3.5" />
                              Cloud
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <HardDrive className="w-3.5 h-3.5" />
                              Local
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Bulk Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (canProcess) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (canProcess) appendFiles(e.dataTransfer.files);
            }}
            className={`bg-white border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
              dragging
                ? 'border-blue-600 bg-blue-50/40'
                : canProcess
                ? 'border-slate-300 hover:border-slate-400'
                : 'border-slate-200 bg-slate-50 opacity-70'
            }`}
          >
            <FileUp className="w-7 h-7 text-slate-400 mx-auto mb-3" />
            <div className="text-base font-semibold text-slate-900">
              Drop scanned handwritten PDFs or images here
            </div>
            <p className="text-xs text-slate-500 mt-1 mb-5">
              Select multiple student copies, enter each Enrollment No below, and run batch grading.
            </p>
            <label
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors ${
                canProcess
                  ? 'bg-slate-900 text-white hover:bg-slate-800 cursor-pointer'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              }`}
            >
              <input
                type="file"
                multiple
                disabled={!canProcess}
                accept="application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  appendFiles(e.target.files);
                  e.target.value = '';
                }}
                className="sr-only"
              />
              Select Scanned Copies
            </label>
          </div>

          {globalError && (
            <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{globalError}</span>
            </div>
          )}

          {queue.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-4">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                      Batch Label
                    </label>
                    <input
                      type="text"
                      value={batchLabel}
                      disabled={running}
                      onChange={(e) => setBatchLabel(e.target.value)}
                      maxLength={120}
                      className="px-2.5 py-1 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-blue-700"
                    />
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600 pt-4">
                    {doneCount} graded · {queuedCount} queued · {failedCount} failed
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {running ? (
                    <button
                      onClick={() => {
                        cancelRef.current = true;
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Stop After Current
                    </button>
                  ) : (
                    <>
                      {failedCount > 0 && (
                        <button
                          onClick={() => void runBatch(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retry Failed ({failedCount})
                        </button>
                      )}
                      <button
                        onClick={() => setQueue([])}
                        className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Clear List
                      </button>
                      <button
                        onClick={() => void runBatch(false)}
                        disabled={queuedCount === 0 || !canProcess}
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                        Start Batch Grading ({queuedCount})
                      </button>
                    </>
                  )}
                </div>
              </div>

              {(running || doneCount + failedCount > 0) && (
                <div className="h-1.5 bg-slate-100 w-full">
                  <div
                    className="h-full bg-blue-700 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-5">File</th>
                      <th className="py-2.5 px-3">Enrollment No</th>
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">Status & Result</th>
                      <th className="py-2.5 px-5 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {queue.map((item) => (
                      <tr key={item.localId} className="hover:bg-slate-50/60">
                        <td className="py-3 px-5">
                          <div className="font-medium text-slate-900 truncate max-w-[240px]">
                            {item.file.name}
                          </div>
                          <div className="text-xs font-mono text-slate-400">
                            {(item.file.size / 1024 / 1024).toFixed(2)} MB
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="text"
                            placeholder="EN2026..."
                            disabled={item.state !== 'queued'}
                            value={item.rollNumberHint}
                            onChange={(e) =>
                              updateItem(item.localId, {
                                rollNumberHint: e.target.value.toUpperCase(),
                              })
                            }
                            className="w-32 px-2 py-1 text-xs font-mono uppercase border border-slate-200 rounded-md disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="text"
                            placeholder="Auto-OCR"
                            disabled={item.state !== 'queued'}
                            value={item.studentNameHint}
                            onChange={(e) =>
                              updateItem(item.localId, { studentNameHint: e.target.value })
                            }
                            className="w-36 px-2 py-1 text-xs border border-slate-200 rounded-md disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2 text-xs">
                            {item.state === 'processing' && (
                              <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                            )}
                            {item.state === 'done' && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            )}
                            {item.state === 'error' && (
                              <AlertCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                            )}
                            <span
                              className={
                                item.state === 'error'
                                  ? 'text-red-700'
                                  : item.state === 'done'
                                  ? 'text-emerald-800 font-medium'
                                  : 'text-slate-600'
                              }
                            >
                              {item.resultSummary || item.message}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-5 text-right">
                          {item.state !== 'processing' && (
                            <button
                              onClick={() =>
                                setQueue((prev) => prev.filter((q) => q.localId !== item.localId))
                              }
                              className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                              aria-label={`Remove ${item.file.name}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Historical Batch Jobs */}
      {batches.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-slate-900">Batch History</h2>
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5">Batch</th>
                  <th className="py-2.5 px-4">Operator</th>
                  <th className="py-2.5 px-4 text-right">Files</th>
                  <th className="py-2.5 px-4 text-right">Graded</th>
                  <th className="py-2.5 px-4 text-right">Failed</th>
                  <th className="py-2.5 px-5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 px-5 font-medium text-slate-900">{b.label}</td>
                    <td className="py-3 px-4 text-slate-600 text-xs">{b.createdByName}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{b.totalFiles}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {b.processedCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">
                      {b.failedCount}
                    </td>
                    <td className="py-3 px-5 text-xs font-medium text-slate-600 capitalize">
                      {b.status.replace(/_/g, ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
