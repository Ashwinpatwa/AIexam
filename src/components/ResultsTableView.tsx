import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileDown,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  Search,
  Trash2,
} from 'lucide-react';
import {
  confidenceLevelLabel,
  countPendingManualChecks,
  Exam,
  ExamQuestion,
  getConfidenceLevel,
  isAnswerFlaggedForManualCheck,
  LOW_CONFIDENCE_THRESHOLD,
  scriptNeedsFacultyManualCheck,
  scriptStatusLabel,
  StaffUser,
  StudentScript,
} from '../types';
import { exportExamReportExcel } from '../lib/excelExport';
import { exportAnnotatedPdfReport } from '../lib/annotatedPdfExport';
import { fetchScanBlob } from '../lib/storageApi';
import { buildPortalShareUrl } from '../lib/portalUtils';

interface ResultsTableViewProps {
  exam: Exam;
  questions: ExamQuestion[];
  scripts: StudentScript[];
  user: StaffUser;
  blindMode: boolean;
  onToggleBlindMode: () => void;
  onOpenScript: (script: StudentScript, focusQuestionId?: string) => void;
  onDeleteScript: (scriptId: string) => Promise<void>;
  onFinalizeExam: () => Promise<void>;
  onReopenExam: () => Promise<void>;
  onPublishPortalResult: (script: StudentScript, regeneratePin?: boolean) => Promise<{ portalPin: string; portalLookupKey: string }>;
  onGoToBatch: () => void;
}

type SortKey = 'rollNumber' | 'studentName' | 'totalAwarded' | 'percentage' | 'ocrConfidence';

export const ResultsTableView: React.FC<ResultsTableViewProps> = ({
  exam,
  questions,
  scripts,
  user,
  blindMode,
  onToggleBlindMode,
  onOpenScript,
  onDeleteScript,
  onFinalizeExam,
  onReopenExam,
  onPublishPortalResult,
  onGoToBatch,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'manual_check' | StudentScript['status']>('all');
  const [viewMode, setViewMode] = useState<'summary' | 'student_wise'>('student_wise');
  const [sortKey, setSortKey] = useState<SortKey>('rollNumber');
  const [sortAsc, setSortAsc] = useState(true);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState('');

  const canPublishPortal = user.role === 'faculty' || user.role === 'admin';
  const blindIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    scripts.forEach((sc, idx) => {
      map.set(sc.id, `Candidate #${String(idx + 1).padStart(2, '0')}`);
    });
    return map;
  }, [scripts]);
  const displayName = (s: StudentScript) =>
    blindMode ? blindIndexMap.get(s.id) || 'Candidate' : s.studentName;
  const displayEnrollment = (s: StudentScript) => (blindMode ? '••••' : s.rollNumber);

  const handleDownloadMarkedPdf = async (s: StudentScript) => {
    setExportingPdfId(s.id);
    setActionNotice('');
    try {
      const scan = await fetchScanBlob(s.id, s.storagePath, s.storageMimeType, s.fileName);
      const { includedScanPages } = await exportAnnotatedPdfReport({
        exam,
        questions,
        script: s,
        fileBlob: scan?.blob || null,
        mimeType: scan?.mimeType,
      });
      setActionNotice(
        includedScanPages > 0
          ? `Downloaded marked PDF for ${blindMode ? displayName(s) : s.rollNumber} (${includedScanPages} annotated scan page${includedScanPages === 1 ? '' : 's'}).`
          : `Downloaded scorecard PDF for ${blindMode ? displayName(s) : s.rollNumber}. Attach the raw PDF or enable Cloud Storage to embed annotated sheets.`
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to generate marked PDF.');
    } finally {
      setExportingPdfId(null);
    }
  };

  const handlePublishAndCopy = async (s: StudentScript) => {
    setPublishingId(s.id);
    setActionNotice('');
    try {
      const res = await onPublishPortalResult(s, false);
      const shareUrl = buildPortalShareUrl(exam.courseCode, s.rollNumber);
      const copyText = `Result Portal: ${shareUrl}\nCourse: ${exam.courseCode}\nEnrollment No: ${s.rollNumber}\nPIN: ${res.portalPin}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(copyText).catch(() => {});
      }
      setActionNotice(
        `Published ${s.rollNumber} · PIN: ${res.portalPin} (Share link & PIN copied to clipboard).`
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Could not publish result.');
    } finally {
      setPublishingId(null);
    }
  };

  const canFinalize =
    (user.role === 'faculty' || user.role === 'admin') &&
    exam.status !== 'finalized' &&
    scripts.length > 0;
  const canDeleteScript =
    user.role === 'admin' || (user.role === 'exam_team' && exam.status !== 'finalized');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((a) => !a);
    else {
      setSortKey(key);
      setSortAsc(key === 'rollNumber' || key === 'studentName');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = scripts.filter((s) => {
      if (statusFilter === 'manual_check') {
        if (!scriptNeedsFacultyManualCheck(s)) return false;
      } else if (statusFilter !== 'all' && s.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      if (blindMode) {
        return (blindIndexMap.get(s.id) || '').toLowerCase().includes(q);
      }
      return (
        s.studentName.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'rollNumber' || sortKey === 'studentName') {
        cmp = a[sortKey].localeCompare(b[sortKey], undefined, { numeric: true });
      } else {
        cmp = a[sortKey] - b[sortKey];
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [scripts, search, statusFilter, sortKey, sortAsc]);

  const graded = scripts.filter((s) => ['graded', 'needs_review', 'approved'].includes(s.status));
  const avgMarks = graded.length
    ? Math.round((graded.reduce((s, r) => s + r.totalAwarded, 0) / graded.length) * 10) / 10
    : 0;
  const passCount = graded.filter((s) => s.totalAwarded >= exam.passingMarks).length;
  const passRate = graded.length ? Math.round((passCount / graded.length) * 100) : 0;
  const manualCheckScriptsCount = scripts.filter(scriptNeedsFacultyManualCheck).length;
  const manualCheckAnswersCount = scripts.reduce(
    (sum, s) => sum + (s.status === 'approved' ? 0 : countPendingManualChecks(s.questionAssessments)),
    0
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-slate-500">
            {exam.courseCode} · {exam.term} · Passing {exam.passingMarks}/{exam.totalMarks}
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Review Results
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Inspect student-wise answers, total marks, evaluated marks, OR/AND choice rules, and
            examiner remarks for every question.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleBlindMode}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border whitespace-nowrap cursor-pointer transition-colors ${
              blindMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="Hide student names, enrollment numbers, and sections during review"
          >
            {blindMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            {blindMode ? 'Blind Mode On' : 'Blind Mode'}
          </button>

          <button
            disabled={scripts.length === 0 || blindMode}
            onClick={() => exportExamReportExcel(exam, questions, scripts)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            title={blindMode ? 'Turn off Blind Mode to export named Excel report' : 'Export Excel report'}
          >
            <Download className="w-4 h-4" />
            Export Excel Report
          </button>

          {canFinalize && (
            <button
              onClick={() => {
                if (
                  confirm(
                    'Finalize this exam? Once finalized, only administrators can modify marks.'
                  )
                ) {
                  void onFinalizeExam();
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              Finalize Exam
            </button>
          )}

          {exam.status === 'finalized' && user.role === 'admin' && (
            <button
              onClick={() => void onReopenExam()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap cursor-pointer"
            >
              <LockOpen className="w-4 h-4" />
              Reopen Exam
            </button>
          )}
        </div>
      </div>

      {/* 4-column summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Total Scripts</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {scripts.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {scripts.filter((s) => s.status === 'approved').length} approved
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Class Average</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {graded.length ? `${avgMarks} / ${exam.totalMarks}` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {graded.length && exam.totalMarks
              ? `${Math.round((avgMarks / exam.totalMarks) * 1000) / 10}% mean`
              : 'No graded scripts'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Pass Rate</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {graded.length ? `${passRate}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {passCount} passed · {Math.max(0, graded.length - passCount)} below passing
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Faculty Manual Check</div>
          <div
            className={`font-mono text-2xl font-semibold tabular-nums mt-1 ${
              manualCheckScriptsCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {manualCheckScriptsCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {manualCheckAnswersCount} answer{manualCheckAnswersCount === 1 ? '' : 's'} below{' '}
            {LOW_CONFIDENCE_THRESHOLD}% conf.
          </div>
        </div>
      </div>

      {manualCheckScriptsCount > 0 && statusFilter !== 'manual_check' && (
        <div className="flex flex-wrap items-center justify-between gap-4 bg-amber-50 border border-amber-200 rounded-xl px-5 py-3.5">
          <div className="flex items-start gap-3 text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div className="text-xs leading-relaxed">
              <span className="font-semibold">
                {manualCheckAnswersCount} low-confidence answer
                {manualCheckAnswersCount === 1 ? '' : 's'} across {manualCheckScriptsCount} student
                {manualCheckScriptsCount === 1 ? '' : 's'}
              </span>{' '}
              scored below {LOW_CONFIDENCE_THRESHOLD}% evaluation confidence and are queued for
              faculty manual verification before approval.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter('manual_check')}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-amber-800 rounded-lg hover:bg-amber-900 whitespace-nowrap cursor-pointer"
          >
            Open Manual Check Queue
          </button>
        </div>
      )}

      {actionNotice && (
        <div className="flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-3 text-xs text-emerald-900">
          <span className="font-medium">{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice('')}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filters, View Switch & Search */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'student_wise', label: 'Student-Wise' },
                { id: 'summary', label: 'Summary Table' },
              ] as const
            ).map((vm) => (
              <button
                key={vm.id}
                onClick={() => setViewMode(vm.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === vm.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {vm.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                {
                  id: 'manual_check',
                  label:
                    manualCheckScriptsCount > 0
                      ? `Manual Check (${manualCheckScriptsCount})`
                      : 'Manual Check',
                },
                { id: 'graded', label: 'Graded' },
                { id: 'approved', label: 'Approved' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === f.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={blindMode ? 'Search candidate #...' : 'Search name, enrollment #, section...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
          />
        </div>
      </div>

      {scripts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            No evaluated student scripts yet
          </h2>
          <p className="text-sm text-slate-500 mt-1 mb-5">
            Upload scanned handwritten PDFs in Batch Upload to populate results and analytics.
          </p>
          <button
            onClick={onGoToBatch}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            Go to Batch Upload
          </button>
        </div>
      ) : viewMode === 'student_wise' ? (
        <div className="space-y-5">
          {filtered.map((s) => (
            <div key={s.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-[#F7F8FA]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-base font-bold text-slate-900">
                      {displayName(s)}
                    </span>
                    <span className="font-mono text-xs text-slate-600">
                      · {displayEnrollment(s)}
                    </span>
                    {!blindMode && s.section && (
                      <span className="text-xs text-slate-500">· Sec {s.section}</span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        s.status === 'approved'
                          ? 'text-emerald-700'
                          : s.status === 'needs_review'
                          ? 'text-amber-700'
                          : s.status === 'error'
                          ? 'text-red-700'
                          : 'text-slate-600'
                      }`}
                    >
                      · {scriptStatusLabel(s.status)}
                    </span>
                    {!blindMode && s.portalPin && (
                      <span className="font-mono text-[11px] text-blue-700">
                        · Portal PIN: {s.portalPin}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 font-mono">
                    {blindMode ? 'Filename hidden in Blind Mode' : s.fileName} · {s.pageCount} pg · OCR confidence {s.ocrConfidence}%
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-right mr-2">
                    <div className="font-mono text-lg font-bold tabular-nums text-slate-900">
                      {s.totalAwarded} / {s.maxMarks}
                    </div>
                    <div className="text-xs font-mono text-slate-500">
                      {s.percentage.toFixed(1)}% · Grade {s.gradeBand}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={exportingPdfId === s.id || blindMode}
                    onClick={() => void handleDownloadMarkedPdf(s)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    title="Download flattened marked PDF report with Magic Ink annotations"
                  >
                    {exportingPdfId === s.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5" />
                    )}
                    Marked PDF
                  </button>
                  {canPublishPortal && s.status === 'approved' && !blindMode && (
                    <button
                      type="button"
                      disabled={publishingId === s.id}
                      onClick={() => void handlePublishAndCopy(s)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      title="Publish scorecard to Student Lookup Portal and copy link + PIN"
                    >
                      {publishingId === s.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : s.portalPin ? (
                        <Copy className="w-3.5 h-3.5" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      {s.portalPin ? 'Copy Portal PIN' : 'Publish PIN'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenScript(s)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    Inspect / Edit
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2.5 px-5 w-28">Question</th>
                      <th className="py-2.5 px-3 w-[28%]">Student Answer (OCR)</th>
                      <th className="py-2.5 px-3 text-right w-20">Total Marks</th>
                      <th className="py-2.5 px-3 text-right w-22">Evaluated</th>
                      <th className="py-2.5 px-3 w-32">Eval. Conf.</th>
                      <th className="py-2.5 px-5">Remark / Justification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {s.questionAssessments.map((qa) => {
                      const notCounted = qa.countsTowardTotal === false;
                      const flagged = s.status !== 'approved' && isAnswerFlaggedForManualCheck(qa);
                      const confLevel = getConfidenceLevel(qa.confidence);
                      return (
                        <tr
                          key={qa.questionId}
                          className={
                            flagged
                              ? 'bg-amber-50/50'
                              : notCounted
                              ? 'bg-slate-50/70 text-slate-500'
                              : ''
                          }
                        >
                          <td className="py-3 px-5">
                            <div className="font-mono font-semibold text-slate-900">
                              {qa.questionNumber}
                            </div>
                            {qa.questionType === 'mcq' && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                MCQ{qa.correctOption ? ` · Key ${qa.correctOption}` : ''}
                              </div>
                            )}
                            {qa.questionType === 'case_study' && (
                              <div className="text-[11px] text-indigo-700 mt-0.5">Case Study</div>
                            )}
                            {qa.choiceType === 'or' && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                OR{qa.choiceGroup ? ` (${qa.choiceGroup})` : ''}
                                {notCounted ? ' · Not counted' : ' · Counted'}
                              </div>
                            )}
                            {qa.choiceType === 'and' && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                AND{qa.choiceGroup ? ` (${qa.choiceGroup})` : ''}
                              </div>
                            )}
                            {qa.pageRef && (
                              <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {qa.pageRef}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-700 whitespace-pre-wrap leading-relaxed max-w-sm">
                            {qa.questionType === 'mcq' && qa.selectedOption && (
                              <div className="text-[11px] font-semibold text-slate-900 mb-0.5">
                                Selected: ({qa.selectedOption})
                              </div>
                            )}
                            {qa.ocrAnswer ? (
                              qa.ocrAnswer.length > 260 ? (
                                `${qa.ocrAnswer.slice(0, 260)}...`
                              ) : (
                                qa.ocrAnswer
                              )
                            ) : (
                              <span className="text-slate-400 italic">Not attempted</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                            {qa.maxMarks}
                          </td>
                          <td
                            className={`py-3 px-3 text-right font-mono tabular-nums font-semibold ${
                              qa.awardedMarks < 0 ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {qa.awardedMarks}
                            {notCounted && (
                              <div className="text-[10px] font-normal text-slate-400">excluded</div>
                            )}
                            {qa.awardedMarks < 0 && (
                              <div className="text-[10px] font-normal text-red-600">neg. mark</div>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div
                              className={`font-mono text-[11px] font-semibold tabular-nums ${
                                qa.manualCheckResolved
                                  ? 'text-emerald-700'
                                  : confLevel === 'low'
                                  ? 'text-amber-800'
                                  : confLevel === 'high'
                                  ? 'text-emerald-700'
                                  : 'text-slate-700'
                              }`}
                            >
                              {qa.confidence}% ·{' '}
                              {qa.manualCheckResolved ? 'Verified' : confidenceLevelLabel(qa.confidence)}
                            </div>
                            {flagged && (
                              <button
                                type="button"
                                onClick={() => onOpenScript(s, qa.questionId)}
                                className="mt-1 text-[11px] font-medium text-amber-800 underline underline-offset-2 hover:text-amber-950 cursor-pointer"
                              >
                                Manual check →
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-5 text-slate-700 leading-relaxed space-y-1">
                            <div>{qa.reasoning}</div>
                            {qa.mathStepsNotes && (
                              <div className="text-[11px] text-slate-600">
                                <span className="font-semibold text-slate-800">Math Check:</span>{' '}
                                {qa.mathStepsNotes}
                              </div>
                            )}
                            {qa.diagramNotes && (
                              <div className="text-[11px] text-slate-600">
                                <span className="font-semibold text-slate-800">Diagram Check:</span>{' '}
                                {qa.diagramNotes}
                              </div>
                            )}
                            {((qa.stepEvaluations?.length || 0) > 0 || (qa.annotations?.length || 0) > 0) && (() => {
                              const stepErrs = (qa.stepEvaluations || []).filter((st) => st.status === 'error');
                              const inkCount = qa.annotations?.length || 0;
                              return (
                                <div className="text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                                  {stepErrs.length > 0 && (
                                    <span className="text-red-700 font-medium">
                                      {stepErrs.length} working error{stepErrs.length === 1 ? '' : 's'}
                                      {stepErrs[0].lineRef ? ` (${stepErrs[0].lineRef}${stepErrs[0].errorType ? `: ${stepErrs[0].errorType}` : ''})` : ''}
                                    </span>
                                  )}
                                  {inkCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenScript(s, qa.questionId)}
                                      className="text-blue-700 hover:underline underline-offset-2 font-mono cursor-pointer"
                                    >
                                      Magic Ink ({inkCount}) →
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                            {qa.facultyOverrideReason && (
                              <div className="text-[11px] text-blue-800 font-medium">
                                Faculty Remark: {qa.facultyOverrideReason}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-5">
                  <button
                    onClick={() => toggleSort('rollNumber')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    Enrollment No
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    onClick={() => toggleSort('studentName')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    Student
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    onClick={() => toggleSort('totalAwarded')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                  >
                    Marks
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    onClick={() => toggleSort('percentage')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                  >
                    Score %
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 text-center">Grade</th>
                <th className="py-3 px-4 text-right">
                  <button
                    onClick={() => toggleSort('ocrConfidence')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                  >
                    OCR Conf
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((s) => {
                const overrides = s.questionAssessments.filter(
                  (a) => a.awardedMarks !== a.aiAwardedMarks
                ).length;
                const pendingChecks =
                  s.status === 'approved' ? 0 : countPendingManualChecks(s.questionAssessments);
                return (
                  <tr
                    key={s.id}
                    onClick={() => onOpenScript(s)}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {displayEnrollment(s)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{displayName(s)}</div>
                      <div className="text-xs text-slate-500">
                        {!blindMode && s.section ? `Sec ${s.section} · ` : ''}
                        {s.pageCount} pg
                        {overrides > 0 ? ` · ${overrides} override${overrides === 1 ? '' : 's'}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {s.totalAwarded}
                      <span className="text-slate-400 font-normal">/{s.maxMarks}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {s.percentage.toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-center font-mono font-semibold text-slate-900">
                      {s.gradeBand}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      <div>{s.ocrConfidence}%</div>
                      {pendingChecks > 0 && (
                        <div className="text-[10px] text-amber-700 font-sans font-medium">
                          {pendingChecks} low-conf.
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          s.status === 'approved'
                            ? 'text-emerald-700'
                            : s.status === 'needs_review'
                            ? 'text-amber-700'
                            : s.status === 'error'
                            ? 'text-red-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {s.status === 'approved' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : s.status === 'needs_review' || s.status === 'error' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        {scriptStatusLabel(s.status)}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {canDeleteScript && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirm(`Delete script for ${s.studentName}?`)) {
                                void onDeleteScript(s.id);
                              }
                            }}
                            className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            aria-label={`Delete ${s.studentName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span className="text-xs font-medium text-blue-700">Inspect</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
