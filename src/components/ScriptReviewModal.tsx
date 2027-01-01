import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Columns3,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  KeyRound,
  Loader2,
  MinusCircle,
  PenTool,
  Save,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import {
  collectScriptAnnotations,
  computeGradeBand,
  confidenceLevelLabel,
  Exam,
  ExamQuestion,
  FlattenedAnnotation,
  getConfidenceLevel,
  isAnswerFlaggedForManualCheck,
  LOW_CONFIDENCE_THRESHOLD,
  makeSafeId,
  QuestionAssessment,
  resolveOrGroupAssessments,
  StaffUser,
  StudentScript,
} from '../types';
import { fileToBase64 } from '../lib/pdfCache';
import { fetchScanBlob, uploadScanToStorage } from '../lib/storageApi';
import { updateScriptStorageLocation } from '../lib/firestoreApi';
import { exportAnnotatedPdfReport } from '../lib/annotatedPdfExport';
import { exportSingleStudentExcel } from '../lib/excelExport';
import { buildPortalShareUrl } from '../lib/portalUtils';
import { PdfPageViewer } from './PdfPageViewer';

interface OcrPageSection {
  pageNumber: number;
  label: string;
  text: string;
}

function parseOcrPages(rawText: string): OcrPageSection[] {
  const clean = (rawText || '').trim();
  if (!clean) return [];
  const regex = /(?:^|\n)\s*[-=*]{2,}\s*page\s+(\d+)\s*[-=*]{2,}\s*/gi;
  const matches = Array.from(clean.matchAll(regex));
  if (matches.length === 0) {
    return [{ pageNumber: 1, label: 'Full OCR Text', text: clean }];
  }
  const sections: OcrPageSection[] = [];
  const leading = clean.slice(0, matches[0].index ?? 0).trim();
  if (leading) {
    sections.push({ pageNumber: 1, label: 'Cover / Header', text: leading });
  }
  matches.forEach((m, idx) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = idx + 1 < matches.length ? matches[idx + 1].index ?? clean.length : clean.length;
    const pageNum = Math.max(1, Number(m[1]) || idx + 1);
    const body = clean.slice(start, end).trim();
    sections.push({ pageNumber: pageNum, label: `Page ${pageNum}`, text: body });
  });
  return sections;
}

function parseFirstPageNumber(pageRef: string | undefined): number | null {
  if (!pageRef) return null;
  const m = pageRef.match(/\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : null;
}

interface ScriptReviewModalProps {
  exam: Exam;
  questions: ExamQuestion[];
  script: StudentScript;
  user: StaffUser;
  blindMode: boolean;
  onToggleBlindMode: () => void;
  initialFocusQuestionId?: string;
  onClose: () => void;
  onSaveReview: (updates: {
    studentName: string;
    rollNumber: string;
    section: string;
    status: StudentScript['status'];
    totalAwarded: number;
    maxMarks: number;
    overallFeedback: string;
    questionAssessments: QuestionAssessment[];
    reviewedBy: string;
  }) => Promise<void>;
  onPublishPortalResult: (
    script: StudentScript,
    regeneratePin?: boolean
  ) => Promise<{ portalPin: string; portalLookupKey: string }>;
}

export const ScriptReviewModal: React.FC<ScriptReviewModalProps> = ({
  exam,
  questions,
  script,
  user,
  blindMode,
  onToggleBlindMode,
  initialFocusQuestionId,
  onClose,
  onSaveReview,
  onPublishPortalResult,
}) => {
  const canEditMarks =
    (user.role === 'faculty' || user.role === 'admin') &&
    (exam.status !== 'finalized' || user.role === 'admin');

  const [layoutMode, setLayoutMode] = useState<'triple' | 'scan_grade' | 'ocr_grade'>('triple');
  const [mobilePane, setMobilePane] = useState<'scan' | 'ocr' | 'grade'>('grade');
  const [fileBlob, setFileBlob] = useState<Blob | null>(null);
  const [previewMime, setPreviewMime] = useState<string>('');
  const [previewName, setPreviewName] = useState<string>(script.fileName);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [activePage, setActivePage] = useState(1);
  const [detectedPages, setDetectedPages] = useState<number>(script.pageCount || 1);
  const [ocrSearch, setOcrSearch] = useState('');
  const ocrScrollRef = useRef<HTMLDivElement | null>(null);

  const [studentName, setStudentName] = useState(script.studentName);
  const [rollNumber, setRollNumber] = useState(script.rollNumber);
  const [section, setSection] = useState(script.section);
  const [overallFeedback, setOverallFeedback] = useState(script.overallFeedback);
  const [assessments, setAssessments] = useState<QuestionAssessment[]>(() =>
    script.questionAssessments.map((a) => ({ ...a }))
  );
  const [saving, setSaving] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [showMagicInk, setShowMagicInk] = useState(true);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [highlightTarget, setHighlightTarget] = useState<{
    pageNumber: number;
    bbox: [number, number, number, number];
  } | null>(null);
  const [inkNotice, setInkNotice] = useState('');
  const [scanSourceLabel, setScanSourceLabel] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [publishingPortal, setPublishingPortal] = useState(false);
  const [portalPinLocal, setPortalPinLocal] = useState(script.portalPin || '');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoadingPreview(true);
    setActivePage(1);
    fetchScanBlob(script.id, script.storagePath, script.storageMimeType, script.fileName).then(
      (res) => {
        if (!active) return;
        if (res) {
          setFileBlob(res.blob);
          setPreviewMime(res.mimeType || '');
          setPreviewName(res.fileName || script.fileName);
          setScanSourceLabel(res.source === 'cloud' ? 'Synced from Cloud Storage' : '');
        } else {
          setFileBlob(null);
          setPreviewMime('');
          setPreviewName(script.fileName);
          setScanSourceLabel('');
        }
        setLoadingPreview(false);
      }
    );
    return () => {
      active = false;
    };
  }, [script.id, script.fileName, script.storagePath, script.storageMimeType]);

  const handleAttachLocalFile = async (file: File) => {
    const uploadRes = await uploadScanToStorage(exam.id, script.id, file);
    if (uploadRes.syncedToCloud && uploadRes.storagePath && canEditMarks) {
      await updateScriptStorageLocation(
        exam.id,
        script.id,
        uploadRes.storagePath,
        uploadRes.storageMimeType
      ).catch(() => {});
      setScanSourceLabel('Uploaded to Cloud Storage');
    } else if (uploadRes.warning) {
      setInkNotice(uploadRes.warning);
    }
    setFileBlob(file);
    setPreviewMime(file.type || 'application/pdf');
    setPreviewName(file.name);
    setActivePage(1);
    if (layoutMode === 'ocr_grade') setLayoutMode('triple');
  };

  const handleExportMarkedPdf = async () => {
    setExportingPdf(true);
    setError('');
    try {
      const { includedScanPages } = await exportAnnotatedPdfReport({
        exam,
        questions,
        script: {
          ...script,
          studentName,
          rollNumber,
          section,
          overallFeedback,
          totalAwarded,
          maxMarks,
          percentage: pct,
          gradeBand,
          questionAssessments: resolved.assessments,
        },
        fileBlob,
        mimeType: previewMime || fileBlob?.type,
      });
      setInkNotice(
        includedScanPages > 0
          ? `Exported marked PDF with ${includedScanPages} annotated scan page${includedScanPages === 1 ? '' : 's'}.`
          : 'Exported cover scorecard PDF. Attach the scanned copy to include annotated pages.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export marked PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePublishPortal = async (regenerate = false) => {
    setPublishingPortal(true);
    setError('');
    try {
      const res = await onPublishPortalResult(
        {
          ...script,
          studentName,
          rollNumber,
          section,
          overallFeedback,
          totalAwarded,
          maxMarks,
          percentage: pct,
          gradeBand,
          questionAssessments: resolved.assessments,
        },
        regenerate
      );
      setPortalPinLocal(res.portalPin);
      const url = buildPortalShareUrl(exam.courseCode, rollNumber);
      const text = `Result Portal: ${url}\nCourse: ${exam.courseCode}\nEnrollment No: ${rollNumber}\nPIN: ${res.portalPin}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text).catch(() => {});
      }
      setInkNotice(`Portal PIN ${res.portalPin} ready & share link copied to clipboard.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish portal PIN.');
    } finally {
      setPublishingPortal(false);
    }
  };

  const ocrPages = useMemo(() => parseOcrPages(script.rawOcrText), [script.rawOcrText]);
  const filteredOcrPages = useMemo(() => {
    const q = ocrSearch.trim().toLowerCase();
    if (!q) return ocrPages;
    return ocrPages.filter((p) => p.text.toLowerCase().includes(q) || p.label.toLowerCase().includes(q));
  }, [ocrPages, ocrSearch]);

  const jumpToPage = (page: number) => {
    const safePage = Math.max(1, page);
    setActivePage(safePage);
    if (ocrScrollRef.current) {
      const target = ocrScrollRef.current.querySelector(`[data-ocr-page="${safePage}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const scrollToQuestion = (questionId: string) => {
    const el = document.querySelector(`[data-question-id="${questionId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  useEffect(() => {
    if (!initialFocusQuestionId) return;
    const t = setTimeout(() => scrollToQuestion(initialFocusQuestionId), 120);
    return () => clearTimeout(t);
  }, [initialFocusQuestionId]);

  const resolved = resolveOrGroupAssessments(assessments);
  const totalAwarded = resolved.totalAwarded;
  const maxMarks = resolved.maxMarks || script.maxMarks;
  const pct = maxMarks > 0 ? Math.round((totalAwarded / maxMarks) * 1000) / 10 : 0;
  const gradeBand = computeGradeBand(pct);
  const pendingFlagged = resolved.assessments.filter(isAnswerFlaggedForManualCheck);

  const allAnnotations = useMemo(
    () => collectScriptAnnotations(assessments),
    [assessments]
  );

  const handleCreateAnnotation = (
    pageNumber: number,
    type: 'tick' | 'circle' | 'cross' | 'note',
    bbox: [number, number, number, number],
    label: string,
    note: string
  ) => {
    setAssessments((prev) => {
      if (prev.length === 0) return prev;
      // Attach to the first question matching this page, else first question overall
      let targetIdx = prev.findIndex((qa) => parseFirstPageNumber(qa.pageRef) === pageNumber);
      if (targetIdx === -1) {
        targetIdx = prev.findIndex((qa) =>
          (qa.stepEvaluations || []).some((s) => s.pageNumber === pageNumber)
        );
      }
      if (targetIdx === -1) targetIdx = 0;

      return prev.map((qa, i) => {
        if (i !== targetIdx) return qa;
        const newAnn = {
          id: makeSafeId('inkf'),
          pageNumber,
          type,
          bbox,
          label,
          note,
          author: 'faculty' as const,
        };
        return {
          ...qa,
          annotations: [...(qa.annotations || []), newAnn],
        };
      });
    });
    setShowMagicInk(true);
    setInkNotice('Faculty mark placed — save draft or approve marks to persist.');
  };

  const handleDeleteAnnotation = (ann: FlattenedAnnotation) => {
    setAssessments((prev) =>
      prev.map((qa) => {
        if (qa.questionId !== ann.questionId) return qa;
        return {
          ...qa,
          annotations: (qa.annotations || []).filter((a) => a.id !== ann.id),
        };
      })
    );
  };

  const handleSelectAnnotation = (ann: FlattenedAnnotation | null) => {
    setSelectedAnnotationId(ann?.id || null);
    if (ann) {
      jumpToPage(ann.pageNumber);
      scrollToQuestion(ann.questionId);
      setHighlightTarget(null);
    }
  };

  const focusStepOnSheet = (
    pageNumber: number,
    bbox?: [number, number, number, number],
    linkedAnnotationId?: string
  ) => {
    jumpToPage(pageNumber);
    setMobilePane('scan');
    if (layoutMode === 'ocr_grade') setLayoutMode('triple');
    if (bbox) {
      setHighlightTarget({ pageNumber, bbox });
      setTimeout(() => {
        setHighlightTarget((curr) =>
          curr && curr.pageNumber === pageNumber && curr.bbox === bbox ? null : curr
        );
      }, 3600);
    }
    if (linkedAnnotationId) {
      setSelectedAnnotationId(linkedAnnotationId);
    }
  };

  const handleRunMagicInk = async () => {
    if (!fileBlob || annotating) return;
    setError('');
    setInkNotice('');
    setAnnotating(true);
    try {
      const base64 = await fileToBase64(fileBlob);
      const resp = await fetch('/api/annotate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptFile: {
            base64,
            mimeType: previewMime || fileBlob.type || 'application/pdf',
            fileName: previewName || script.fileName,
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
          existingAssessments: assessments.map((a) => ({
            questionId: a.questionId,
            questionNumber: a.questionNumber,
            awardedMarks: a.awardedMarks,
            maxMarks: a.maxMarks,
            pageRef: a.pageRef,
            ocrAnswer: a.ocrAnswer,
            reasoning: a.reasoning,
          })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not generate Magic Ink annotations.');
      }

      const byId = new Map<
        string,
        {
          pageRef?: string;
          stepEvaluations?: QuestionAssessment['stepEvaluations'];
          annotations?: QuestionAssessment['annotations'];
        }
      >();
      for (const r of data.results || []) {
        if (r.questionId) byId.set(r.questionId, r);
      }

      let addedSteps = 0;
      let addedMarks = 0;
      setAssessments((prev) =>
        prev.map((qa) => {
          const hit = byId.get(qa.questionId);
          if (!hit) return qa;
          const facultyMarks = (qa.annotations || []).filter((a) => a.author === 'faculty');
          const nextAnns = [...(hit.annotations || []), ...facultyMarks];
          const nextSteps = hit.stepEvaluations || [];
          addedSteps += nextSteps.length;
          addedMarks += hit.annotations?.length || 0;
          return {
            ...qa,
            pageRef: qa.pageRef || hit.pageRef || '',
            stepEvaluations: nextSteps,
            annotations: nextAnns,
          };
        })
      );

      setShowMagicInk(true);
      setInkNotice(
        `Magic Ink placed ${addedMarks} marks across ${addedSteps} steps. Click Save Draft or Approve Marks to save.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Magic Ink failed.');
    } finally {
      setAnnotating(false);
    }
  };

  const updateAssessment = (idx: number, patch: Partial<QuestionAssessment>) => {
    setAssessments((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const next = { ...a, ...patch };
        if (patch.awardedMarks !== undefined) {
          const minAllowed =
            next.questionType === 'mcq' && (Number(next.negativeMarks) || 0) > 0
              ? -(Number(next.negativeMarks) || 0)
              : 0;
          const clamped = Math.max(
            minAllowed,
            Math.min(next.maxMarks, Number(patch.awardedMarks) || 0)
          );
          next.awardedMarks = Math.round(clamped * 100) / 100;
          next.negativeMarksApplied = next.awardedMarks < 0 ? Math.abs(next.awardedMarks) : 0;
          if (next.awardedMarks !== next.aiAwardedMarks) {
            next.status = 'overridden';
            next.manualCheckResolved = true;
            next.manualCheckResolvedBy = user.displayName;
          } else if (next.awardedMarks >= next.maxMarks) {
            next.status = 'full';
          } else if (next.awardedMarks > 0) {
            next.status = 'partial';
          } else {
            next.status = next.ocrAnswer.trim() || (next.selectedOption || '').trim() ? 'zero' : 'unanswered';
          }
        }
        return next;
      })
    );
  };

  const handleSave = async (nextStatus: StudentScript['status']) => {
    if (nextStatus === 'approved' && pendingFlagged.length > 0) {
      const nums = pendingFlagged.map((q) => q.questionNumber).join(', ');
      if (
        !confirm(
          `${pendingFlagged.length} low-confidence answer(s) (${nums}) have not been individually marked as checked yet. Mark them verified and approve this script?`
        )
      ) {
        return;
      }
    }

    setError('');
    setSaving(true);
    try {
      const finalAssessments =
        nextStatus === 'approved'
          ? resolved.assessments.map((a) =>
              isAnswerFlaggedForManualCheck(a)
                ? { ...a, manualCheckResolved: true, manualCheckResolvedBy: user.displayName }
                : a
            )
          : resolved.assessments;

      const resolvedStatus: StudentScript['status'] =
        nextStatus === 'approved'
          ? 'approved'
          : finalAssessments.some(isAnswerFlaggedForManualCheck)
          ? 'needs_review'
          : 'graded';

      await onSaveReview({
        studentName: studentName.trim() || script.studentName,
        rollNumber: rollNumber.trim() || script.rollNumber,
        section: section.trim(),
        status: resolvedStatus,
        totalAwarded,
        maxMarks,
        overallFeedback: overallFeedback.trim(),
        questionAssessments: finalAssessments,
        reviewedBy: user.displayName,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save review changes.');
    } finally {
      setSaving(false);
    }
  };

  const questionMap = new Map(questions.map((q) => [q.id, q]));

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex flex-col">
      {/* Modal Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
            aria-label="Close review inspector"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-slate-900 truncate">
              {blindMode ? 'Anonymous Candidate' : studentName}{' '}
              <span className="font-mono text-sm font-medium text-slate-500">
                · {blindMode ? '••••' : rollNumber}
              </span>
            </h2>
            <p className="text-xs text-slate-500 truncate">
              {exam.courseCode} · {blindMode ? 'Identity hidden (Blind Mode)' : script.fileName} · OCR confidence {script.ocrConfidence}%
              {scanSourceLabel ? ` · ${scanSourceLabel}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Desktop Side-by-Side Layout Switcher */}
          <div className="hidden lg:flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setLayoutMode('triple')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                layoutMode === 'triple'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="View scanned PDF, OCR text, and grading breakdown side-by-side"
            >
              <Columns3 className="w-3.5 h-3.5" />
              3-Pane
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('scan_grade')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                layoutMode === 'scan_grade'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Scan + Marks
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('ocr_grade')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                layoutMode === 'ocr_grade'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              OCR + Marks
            </button>
          </div>

          <div className="text-right">
            <div className="font-mono text-lg font-bold tabular-nums text-slate-900">
              {totalAwarded} / {maxMarks}
            </div>
            <div className="text-xs font-mono text-slate-500">
              {pct}% · Grade {gradeBand}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleBlindMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border whitespace-nowrap cursor-pointer ${
                blindMode
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="Toggle Blind Grading Mode"
            >
              {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {blindMode ? 'Blind On' : 'Blind'}
            </button>

            <button
              type="button"
              disabled={exportingPdf || blindMode}
              onClick={() => void handleExportMarkedPdf()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              title="Download flattened marked PDF report card with Magic Ink annotations"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              Marked PDF
            </button>

            <button
              disabled={blindMode}
              onClick={() =>
                exportSingleStudentExcel(exam, {
                  ...script,
                  totalAwarded,
                  maxMarks,
                  percentage: pct,
                  gradeBand,
                  questionAssessments: resolved.assessments,
                  studentName,
                  rollNumber,
                  section,
                  overallFeedback,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
            {canEditMarks && script.status === 'approved' && !blindMode && (
              <button
                type="button"
                disabled={publishingPortal}
                onClick={() => void handlePublishPortal(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                title="Publish scorecard to Student Lookup Portal and copy link + PIN"
              >
                {publishingPortal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : portalPinLocal ? (
                  <Copy className="w-3.5 h-3.5" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                {portalPinLocal ? `PIN ${portalPinLocal}` : 'Portal PIN'}
              </button>
            )}
            {canEditMarks && (
              <>
                <button
                  disabled={saving}
                  onClick={() => void handleSave('graded')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Draft
                </button>
                <button
                  disabled={saving}
                  onClick={() => void handleSave('approved')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  Approve Marks
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Mobile / Tablet Pane Switcher */}
      <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-1 shrink-0">
        {(
          [
            { id: 'scan', label: `Scanned Pages (${detectedPages})` },
            { id: 'ocr', label: 'OCR Text' },
            { id: 'grade', label: 'Grading' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
              mobilePane === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Multi-Pane Side-by-Side Workspace */}
      <div className="flex-1 min-h-0 grid lg:grid-cols-12 bg-[#F7F8FA]">
        {/* Pane 1: Raw Scanned Multi-Page PDF / Image Viewer */}
        <div
          className={`${mobilePane === 'scan' ? 'flex' : 'hidden'} ${
            layoutMode === 'triple'
              ? 'lg:flex lg:col-span-4 xl:col-span-5'
              : layoutMode === 'scan_grade'
              ? 'lg:flex lg:col-span-6'
              : 'lg:hidden'
          } border-r border-slate-200 flex-col min-h-0 bg-white`}
        >
          <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-900 truncate">
                Raw Scanned Copy
              </span>
              <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                · {detectedPages} page{detectedPages === 1 ? '' : 's'}
              </span>
            </div>
            {canEditMarks && fileBlob && (
              <button
                type="button"
                disabled={annotating}
                onClick={() => void handleRunMagicInk()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                title="Re-mark this sheet with Magic Ink ticks, red circles, and line-by-line error pinning"
              >
                {annotating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <PenTool className="w-3 h-3" />
                )}
                {annotating
                  ? 'Marking...'
                  : allAnnotations.length > 0
                  ? 'Re-mark Ink'
                  : 'Run Magic Ink'}
              </button>
            )}
          </div>
          {inkNotice && (
            <div className="px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 text-[11px] text-emerald-800 flex items-center justify-between gap-2 shrink-0">
              <span>{inkNotice}</span>
              <button
                type="button"
                onClick={() => setInkNotice('')}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                aria-label="Dismiss notice"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0">
            {loadingPreview ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-500 bg-slate-50">
                <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                Loading scan preview...
              </div>
            ) : (
              <PdfPageViewer
                fileBlob={fileBlob}
                mimeType={previewMime}
                fileName={previewName}
                activePage={activePage}
                onActivePageChange={jumpToPage}
                onPageCountDetected={setDetectedPages}
                onAttachLocalFile={(f) => void handleAttachLocalFile(f)}
                annotations={allAnnotations}
                showMagicInk={showMagicInk}
                onToggleMagicInk={() => setShowMagicInk((v) => !v)}
                canEditAnnotations={canEditMarks}
                highlightTarget={highlightTarget}
                selectedAnnotationId={selectedAnnotationId}
                onSelectAnnotation={handleSelectAnnotation}
                onCreateAnnotation={handleCreateAnnotation}
                onDeleteAnnotation={handleDeleteAnnotation}
              />
            )}
          </div>
        </div>

        {/* Pane 2: Page-Synced OCR Extracted Text */}
        <div
          className={`${mobilePane === 'ocr' ? 'flex' : 'hidden'} ${
            layoutMode === 'triple'
              ? 'lg:flex lg:col-span-3 xl:col-span-3'
              : layoutMode === 'ocr_grade'
              ? 'lg:flex lg:col-span-5'
              : 'lg:hidden'
          } border-r border-slate-200 flex-col min-h-0 bg-white`}
        >
          <div className="px-4 py-2 border-b border-slate-200 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">OCR Extracted Text</span>
              <span className="text-[11px] font-mono text-slate-500">
                Conf. {script.ocrConfidence}%
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ocrSearch}
                onChange={(e) => setOcrSearch(e.target.value)}
                placeholder="Find keyword or formula..."
                className="w-full pl-8 pr-2.5 py-1 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            {ocrPages.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {ocrPages.map((p, idx) => (
                  <button
                    key={`${p.pageNumber}-${idx}`}
                    type="button"
                    onClick={() => jumpToPage(p.pageNumber)}
                    className={`px-2 py-0.5 text-[10px] font-mono rounded shrink-0 cursor-pointer ${
                      activePage === p.pageNumber
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    P{p.pageNumber}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div ref={ocrScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-slate-50">
            {filteredOcrPages.length === 0 ? (
              <div className="text-xs text-slate-400 text-center py-8">
                {script.rawOcrText
                  ? 'No OCR text matches your search.'
                  : 'No raw OCR text recorded.'}
              </div>
            ) : (
              filteredOcrPages.map((sec, idx) => {
                const isActive = sec.pageNumber === activePage && ocrPages.length > 1;
                return (
                  <div
                    key={`${sec.pageNumber}-${idx}`}
                    data-ocr-page={sec.pageNumber}
                    onClick={() => setActivePage(sec.pageNumber)}
                    className={`rounded-lg border p-3 bg-white transition-colors cursor-pointer ${
                      isActive ? 'border-blue-600 ring-2 ring-blue-600/10' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-slate-100">
                      <span
                        className={`text-[11px] font-mono font-semibold ${
                          isActive ? 'text-blue-700' : 'text-slate-600'
                        }`}
                      >
                        {sec.label}
                      </span>
                      <span className="text-[10px] text-slate-400">Click to sync PDF</span>
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-800 leading-relaxed break-words">
                      {sec.text || '(Blank page)'}
                    </pre>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Pane 3: Grading Breakdown & Faculty Review */}
        <div
          className={`${mobilePane === 'grade' ? 'block' : 'hidden'} lg:block ${
            layoutMode === 'triple'
              ? 'lg:col-span-5 xl:col-span-4'
              : layoutMode === 'scan_grade'
              ? 'lg:col-span-6'
              : 'lg:col-span-7'
          } overflow-y-auto p-5 space-y-5 min-h-0`}
        >
          {/* Student Metadata */}
          {blindMode ? (
            <div className="bg-slate-900 text-white rounded-xl px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <EyeOff className="w-4 h-4 text-slate-300 shrink-0" />
                <span>
                  Blind Grading Mode is active. Student name, Enrollment No, and section are hidden
                  to reduce bias during manual review.
                </span>
              </div>
              <button
                type="button"
                onClick={onToggleBlindMode}
                className="text-xs font-medium text-blue-300 hover:text-white whitespace-nowrap cursor-pointer"
              >
                Reveal
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Student Name
                </label>
                <input
                  type="text"
                  disabled={!canEditMarks}
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Enrollment No
                </label>
                <input
                  type="text"
                  disabled={!canEditMarks}
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 text-sm font-mono uppercase border border-slate-200 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Section</label>
                <input
                  type="text"
                  disabled={!canEditMarks}
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="—"
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-md disabled:bg-slate-50"
                />
              </div>
            </div>
          )}

          {/* Student Summary Analytics */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <h3 className="text-xs font-semibold text-emerald-800 mb-1.5">Strengths</h3>
                {script.strengths.length > 0 ? (
                  <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    {script.strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400">None recorded.</p>
                )}
              </div>
              <div>
                <h3 className="text-xs font-semibold text-amber-800 mb-1.5">Areas to Improve</h3>
                {script.areasToImprove.length > 0 ? (
                  <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    {script.areasToImprove.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400">None recorded.</p>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Overall Faculty / Evaluation Feedback
              </label>
              <textarea
                rows={2}
                disabled={!canEditMarks}
                value={overallFeedback}
                onChange={(e) => setOverallFeedback(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>
          </div>

          {/* Question-Wise Assessments */}
          <div className="space-y-4">
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Question-Wise Evaluation & Mark Justification
            </h3>

            {pendingFlagged.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-amber-900">
                  <span className="font-semibold">
                    {pendingFlagged.length} answer{pendingFlagged.length === 1 ? '' : 's'} below{' '}
                    {LOW_CONFIDENCE_THRESHOLD}% confidence
                  </span>{' '}
                  need manual faculty check.
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pendingFlagged.map((q) => (
                    <button
                      key={q.questionId}
                      type="button"
                      onClick={() => scrollToQuestion(q.questionId)}
                      className="px-2 py-1 text-[11px] font-mono font-semibold text-amber-900 bg-white border border-amber-300 rounded hover:bg-amber-100 cursor-pointer"
                    >
                      {q.questionNumber} ({q.confidence}%)
                    </button>
                  ))}
                </div>
              </div>
            )}

            {resolved.assessments.map((qa, idx) => {
              const qMeta = questionMap.get(qa.questionId);
              const isOverridden = qa.awardedMarks !== qa.aiAwardedMarks;
              const qType = qa.questionType || qMeta?.questionType || 'subjective';
              const caseCtx = (qa.caseContext || qMeta?.caseContext || '').trim();
              const mcqOpts = qMeta?.mcqOptions || [];
              const correctOpt = (qa.correctOption || qMeta?.correctOption || '').trim();
              const negMark = Number(qa.negativeMarks ?? qMeta?.negativeMarks ?? 0);
              const choiceType = qa.choiceType || qMeta?.choiceType || 'compulsory';
              const choiceGroup = (qa.choiceGroup || qMeta?.choiceGroup || '').trim();
              const isNotCounted = qa.countsTowardTotal === false;
              const confLevel = getConfidenceLevel(qa.confidence);
              const flagged = isAnswerFlaggedForManualCheck(qa);
              const wasLowConf =
                Boolean(qa.manualCheckRequired) ||
                (Number(qa.confidence) || 0) < LOW_CONFIDENCE_THRESHOLD;
              const choiceText =
                choiceType === 'or' && choiceGroup
                  ? `OR (${choiceGroup}) · ${isNotCounted ? 'Not counted' : 'Counted'}`
                  : choiceType === 'and' && choiceGroup
                  ? `AND (${choiceGroup})`
                  : '';

              return (
                <div
                  key={qa.questionId || idx}
                  data-question-id={qa.questionId}
                  className={`border rounded-xl p-5 space-y-3 ${
                    flagged
                      ? 'bg-amber-50/30 border-amber-300'
                      : isNotCounted
                      ? 'bg-slate-50/70 border-slate-200/80 opacity-85'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {qa.questionNumber}
                        </span>
                        {qType === 'mcq' && (
                          <span className="text-xs font-mono text-slate-600">
                            · MCQ{correctOpt ? ` · Key ${correctOpt}` : ''}
                            {qa.selectedOption ? ` · Selected ${qa.selectedOption}` : ''}
                          </span>
                        )}
                        {qType === 'case_study' && (
                          <span className="text-xs font-medium text-indigo-700">· Case Study</span>
                        )}
                        {choiceText && (
                          <span
                            className={`text-xs font-mono ${
                              isNotCounted
                                ? 'text-slate-400'
                                : choiceType === 'or'
                                ? 'text-amber-700'
                                : 'text-blue-700'
                            }`}
                          >
                            · {choiceText}
                          </span>
                        )}
                        {qMeta?.topic && (
                          <span className="text-xs text-slate-500">· {qMeta.topic}</span>
                        )}
                        {qa.pageRef && (() => {
                          const targetPg = parseFirstPageNumber(qa.pageRef);
                          return targetPg ? (
                            <button
                              type="button"
                              onClick={() => {
                                jumpToPage(targetPg);
                                setMobilePane('scan');
                              }}
                              className="text-xs font-mono text-blue-700 hover:underline underline-offset-2 cursor-pointer"
                              title={`Jump PDF and OCR view to page ${targetPg}`}
                            >
                              · {qa.pageRef}
                            </button>
                          ) : (
                            <span className="text-xs font-mono text-slate-500">· {qa.pageRef}</span>
                          );
                        })()}
                        <span
                          className={`text-xs font-mono font-semibold ${
                            qa.manualCheckResolved
                              ? 'text-emerald-700'
                              : confLevel === 'low'
                              ? 'text-amber-800'
                              : confLevel === 'high'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          · {qa.confidence}% {confidenceLevelLabel(qa.confidence)} conf.
                          {qa.manualCheckResolved
                            ? ' (Verified)'
                            : flagged
                            ? ' · Manual check needed'
                            : ''}
                        </span>
                      </div>
                      {qMeta?.prompt && (
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          {qMeta.prompt}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {canEditMarks && wasLowConf && (
                        <button
                          type="button"
                          onClick={() =>
                            updateAssessment(idx, {
                              manualCheckResolved: !qa.manualCheckResolved,
                              manualCheckResolvedBy: !qa.manualCheckResolved ? user.displayName : '',
                            })
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap cursor-pointer ${
                            qa.manualCheckResolved
                              ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                              : 'text-amber-900 bg-white border-amber-300 hover:bg-amber-50'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {qa.manualCheckResolved ? 'Verified' : 'Mark Checked'}
                        </button>
                      )}
                      <input
                        type="number"
                        step="0.25"
                        min={qType === 'mcq' && negMark > 0 ? -negMark : 0}
                        max={qa.maxMarks}
                        disabled={!canEditMarks}
                        value={qa.awardedMarks}
                        onChange={(e) =>
                          updateAssessment(idx, { awardedMarks: Number(e.target.value) })
                        }
                        className={`w-16 px-2 py-1 text-right font-mono text-sm font-bold tabular-nums border rounded-md disabled:bg-slate-50 bg-white ${
                          qa.awardedMarks < 0
                            ? 'border-red-300 text-red-700'
                            : 'border-slate-300 text-slate-900'
                        }`}
                        aria-label={`Marks for ${qa.questionNumber}`}
                      />
                      <span className="font-mono text-sm text-slate-500">/ {qa.maxMarks}</span>
                    </div>
                  </div>

                  {caseCtx && (
                    <details className="bg-indigo-50/40 border border-indigo-200/70 rounded-lg px-3 py-2">
                      <summary className="text-[11px] font-semibold text-indigo-900 cursor-pointer">
                        Case Study Passage / Scenario Context
                      </summary>
                      <p className="text-xs text-slate-700 mt-1.5 leading-relaxed whitespace-pre-wrap">
                        {caseCtx}
                      </p>
                    </details>
                  )}

                  {qType === 'mcq' && mcqOpts.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-700 mb-1">
                        Options
                        {negMark > 0 ? ` · Negative mark: -${negMark} for wrong attempt` : ''}
                      </div>
                      <ul className="grid sm:grid-cols-2 gap-1 text-xs font-mono text-slate-700">
                        {mcqOpts.map((opt, i) => (
                          <li key={i}>{opt}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Why these marks were given */}
                  <div className="bg-[#F7F8FA] border border-slate-200/80 rounded-lg p-3">
                    <div className="text-[11px] font-semibold text-slate-700 mb-1">
                      Why {qa.awardedMarks} of {qa.maxMarks} marks awarded
                      {isOverridden ? ` (AI initially suggested ${qa.aiAwardedMarks})` : ''}
                      {isNotCounted ? ' — not counted toward total (higher OR option selected)' : ''}
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{qa.reasoning}</p>
                  </div>

                  {/* Step-by-Step Working & Line-by-Line Error Pinning */}
                  {qa.stepEvaluations && qa.stepEvaluations.length > 0 && (() => {
                    const steps = qa.stepEvaluations!;
                    const correctCount = steps.filter((s) => s.status === 'correct').length;
                    const errCount = steps.filter((s) => s.status === 'error').length;
                    const partialCount = steps.filter((s) => s.status === 'partial').length;
                    const missingCount = steps.filter((s) => s.status === 'missing').length;
                    return (
                      <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-800">
                            Step-by-Step Working & Error Pinning
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {steps.length} step{steps.length === 1 ? '' : 's'}
                            {correctCount > 0 ? ` · ${correctCount} correct` : ''}
                            {errCount > 0 ? ` · ${errCount} error` : ''}
                            {partialCount > 0 ? ` · ${partialCount} partial` : ''}
                            {missingCount > 0 ? ` · ${missingCount} missing` : ''}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {steps.map((st, sIdx) => {
                            const linkedAnn = (qa.annotations || []).find(
                              (a) => a.stepNumber === st.stepNumber
                            );
                            const rowBg =
                              st.status === 'error'
                                ? 'bg-red-50/40'
                                : st.status === 'missing'
                                ? 'bg-slate-50/70'
                                : st.status === 'partial'
                                ? 'bg-amber-50/35'
                                : 'bg-white';
                            return (
                              <div key={`${qa.questionId}-step-${st.stepNumber}-${sIdx}`} className={`p-2.5 text-xs ${rowBg}`}>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    {st.status === 'correct' && (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                    )}
                                    {st.status === 'error' && (
                                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                                    )}
                                    {st.status === 'partial' && (
                                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                    )}
                                    {st.status === 'missing' && (
                                      <MinusCircle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    )}
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                        <span className="font-mono font-semibold text-slate-900">
                                          {st.lineRef || `Step ${st.stepNumber}`}
                                        </span>
                                        <span className="text-slate-400">·</span>
                                        <span
                                          className={`font-medium capitalize ${
                                            st.status === 'correct'
                                              ? 'text-emerald-700'
                                              : st.status === 'error'
                                              ? 'text-red-700'
                                              : st.status === 'partial'
                                              ? 'text-amber-800'
                                              : 'text-slate-500'
                                          }`}
                                        >
                                          {st.status === 'error' && st.errorType
                                            ? st.errorType
                                            : st.status}
                                        </span>
                                        <span className="text-slate-400">·</span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            focusStepOnSheet(
                                              st.pageNumber || 1,
                                              st.bbox || linkedAnn?.bbox,
                                              linkedAnn?.id
                                            )
                                          }
                                          className="font-mono text-blue-700 hover:underline underline-offset-2 cursor-pointer"
                                          title="Pinpoint this line on the scanned answer sheet"
                                        >
                                          {st.bbox || linkedAnn?.bbox
                                            ? `Show on Page ${st.pageNumber || 1}`
                                            : `Page ${st.pageNumber || 1}`}
                                        </button>
                                      </div>

                                      {st.studentWork && (
                                        <div className="font-mono text-[11px] text-slate-800 bg-white/80 border border-slate-200/70 rounded px-2 py-1 break-words">
                                          {st.studentWork}
                                        </div>
                                      )}

                                      {st.note && (
                                        <p className="text-[11px] text-slate-600 leading-relaxed">
                                          {st.note}
                                        </p>
                                      )}

                                      {st.correction && st.status !== 'correct' && (
                                        <div className="text-[11px] text-emerald-900 bg-emerald-50/70 border border-emerald-200/70 rounded px-2 py-1">
                                          <span className="font-semibold">Correction: </span>
                                          <span className="font-mono">{st.correction}</span>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {st.maxStepMarks > 0 && (
                                    <span
                                      className={`font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                                        st.status === 'correct'
                                          ? 'text-emerald-700'
                                          : st.status === 'error'
                                          ? 'text-red-700'
                                          : 'text-slate-700'
                                      }`}
                                    >
                                      {st.marksAwarded}/{st.maxStepMarks}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {(qa.mathStepsNotes?.trim() || qa.diagramNotes?.trim()) && (
                    <div className="grid sm:grid-cols-2 gap-3">
                      {qa.mathStepsNotes?.trim() && (
                        <div className="bg-blue-50/50 border border-blue-200/70 rounded-lg p-3">
                          <div className="text-[11px] font-semibold text-blue-900 mb-1">
                            Math Step Verification
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                            {qa.mathStepsNotes}
                          </p>
                        </div>
                      )}
                      {qa.diagramNotes?.trim() && (
                        <div className="bg-indigo-50/50 border border-indigo-200/70 rounded-lg p-3">
                          <div className="text-[11px] font-semibold text-indigo-900 mb-1">
                            Diagram Evaluation
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                            {qa.diagramNotes}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {(qa.keyPointsMatched.length > 0 || qa.keyPointsMissed.length > 0) && (
                    <div className="grid sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <div className="font-medium text-emerald-800 mb-1">Key Points Matched</div>
                        {qa.keyPointsMatched.length > 0 ? (
                          <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                            {qa.keyPointsMatched.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-slate-400">None matched</span>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-red-800 mb-1">Key Points Missed</div>
                        {qa.keyPointsMissed.length > 0 ? (
                          <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                            {qa.keyPointsMissed.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-slate-400">None missed</span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Side-by-Side Answer Key & Rubric vs. Student Transcribed Answer */}
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="flex flex-col">
                      <div className="text-[11px] font-semibold text-blue-900 mb-1">
                        Official Model Answer & Rubric Key
                      </div>
                      <div className="flex-1 text-xs text-slate-700 bg-blue-50/40 border border-blue-200/70 rounded-md p-2.5 space-y-2 leading-relaxed">
                        <div className="whitespace-pre-wrap">
                          {qMeta?.modelAnswer ||
                            (correctOpt
                              ? `Correct Option: (${correctOpt})`
                              : '(No model answer saved for this question)')}
                        </div>
                        {qMeta?.rubricCriteria && qMeta.rubricCriteria.length > 0 && (
                          <div className="pt-1.5 border-t border-blue-200/60 space-y-0.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-800">
                              Rubric Criteria
                            </div>
                            {qMeta.rubricCriteria.map((rc, rIdx) => (
                              <div key={rIdx} className="text-[11px] text-slate-700">
                                <span className="font-mono font-semibold">{rc.marks}m</span>{' '}
                                <span className="font-medium">{rc.criterion}</span>
                                {rc.description ? ` — ${rc.description}` : ''}
                              </div>
                            ))}
                          </div>
                        )}
                        {qMeta?.keywords && qMeta.keywords.length > 0 && (
                          <div className="pt-1 border-t border-blue-200/60 text-[10px] text-slate-600">
                            <span className="font-semibold text-blue-900">Keywords:</span>{' '}
                            {qMeta.keywords.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col">
                      <div className="text-[11px] font-semibold text-slate-700 mb-1">
                        Student Transcribed Answer (OCR)
                      </div>
                      <div className="flex-1 text-xs font-mono text-slate-800 bg-white border border-slate-200 rounded-md p-2.5 whitespace-pre-wrap leading-relaxed">
                        {qa.ocrAnswer || '(No handwritten response detected)'}
                      </div>
                    </div>
                  </div>

                  {canEditMarks && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Faculty Override Remark {isOverridden ? '(recommended)' : '(optional)'}
                      </label>
                      <input
                        type="text"
                        value={qa.facultyOverrideReason}
                        onChange={(e) =>
                          updateAssessment(idx, { facultyOverrideReason: e.target.value })
                        }
                        placeholder="Add note explaining faculty mark adjustment..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
