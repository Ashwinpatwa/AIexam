export type UserRole = 'admin' | 'exam_team' | 'faculty' | 'pending';
export type RequestedRole = 'faculty' | 'exam_team' | 'none';

export interface StaffUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  role: UserRole;
  requestedRole: RequestedRole;
  department: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ExamStatus = 'draft' | 'ready' | 'grading' | 'in_review' | 'finalized';

export interface Exam {
  id: string;
  title: string;
  courseCode: string;
  department: string;
  term: string;
  examDate: string;
  totalMarks: number;
  passingMarks: number;
  status: ExamStatus;
  questionPaperFileName: string;
  answerKeyFileName: string;
  questionsCount: number;
  scriptsCount: number;
  gradedCount: number;
  approvedCount: number;
  averageScore: number;
  instructions: string;
  createdBy: string;
  createdByName: string;
  assignedFacultyEmails?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RubricCriterion {
  criterion: string;
  marks: number;
  description: string;
}

export type ChoiceType = 'compulsory' | 'or' | 'and';
export type QuestionType = 'subjective' | 'mcq' | 'case_study';

export interface ExamQuestion {
  id: string;
  examId: string;
  questionNumber: string;
  orderIndex: number;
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
  updatedAt?: unknown;
}

export type QuestionAssessmentStatus = 'full' | 'partial' | 'zero' | 'unanswered' | 'overridden';

export type StepStatus = 'correct' | 'error' | 'partial' | 'missing';

export interface StepEvaluation {
  stepNumber: number;
  lineRef: string;
  pageNumber: number;
  studentWork: string;
  status: StepStatus;
  marksAwarded: number;
  maxStepMarks: number;
  errorType?: string;
  correction?: string;
  note: string;
  bbox?: [number, number, number, number];
}

export type MagicInkType = 'tick' | 'circle' | 'cross' | 'underline' | 'note';

export interface MagicInkAnnotation {
  id: string;
  pageNumber: number;
  type: MagicInkType;
  bbox: [number, number, number, number];
  label?: string;
  note?: string;
  stepNumber?: number;
  author?: 'ai' | 'faculty';
}

export interface QuestionAssessment {
  questionId: string;
  questionNumber: string;
  questionType?: QuestionType;
  choiceGroup?: string;
  choiceType?: ChoiceType;
  countsTowardTotal?: boolean;
  caseContext?: string;
  selectedOption?: string;
  correctOption?: string;
  negativeMarks?: number;
  negativeMarksApplied?: number;
  maxMarks: number;
  awardedMarks: number;
  aiAwardedMarks: number;
  confidence: number;
  ocrAnswer: string;
  reasoning: string;
  mathStepsNotes?: string;
  diagramNotes?: string;
  stepEvaluations?: StepEvaluation[];
  annotations?: MagicInkAnnotation[];
  keyPointsMatched: string[];
  keyPointsMissed: string[];
  status: QuestionAssessmentStatus;
  manualCheckRequired?: boolean;
  manualCheckResolved?: boolean;
  manualCheckResolvedBy?: string;
  facultyOverrideReason: string;
  pageRef: string;
}

export type ScriptStatus = 'queued' | 'processing' | 'graded' | 'needs_review' | 'approved' | 'error';

export interface StudentScript {
  id: string;
  examId: string;
  studentName: string;
  rollNumber: string;
  section: string;
  fileName: string;
  pageCount: number;
  status: ScriptStatus;
  totalAwarded: number;
  maxMarks: number;
  percentage: number;
  gradeBand: string;
  ocrConfidence: number;
  rawOcrText: string;
  overallFeedback: string;
  strengths: string[];
  areasToImprove: string[];
  errorMessage: string;
  questionAssessments: QuestionAssessment[];
  uploadedBy: string;
  reviewedBy: string;
  storagePath?: string;
  storageMimeType?: string;
  portalPin?: string;
  portalLookupKey?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionBankItem {
  id: string;
  title: string;
  courseTag: string;
  questionType: QuestionType;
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
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortalQuestionSummary {
  questionNumber: string;
  questionType?: QuestionType;
  maxMarks: number;
  awardedMarks: number;
  status: QuestionAssessmentStatus;
  countsTowardTotal?: boolean;
  reasoning: string;
  mathStepsNotes?: string;
  diagramNotes?: string;
  stepErrorCount?: number;
  annotationCount?: number;
  pageRef?: string;
}

export interface PortalResult {
  lookupKey: string;
  examId: string;
  scriptId: string;
  examTitle: string;
  courseCode: string;
  term: string;
  examDate: string;
  passingMarks: number;
  studentName: string;
  enrollmentNo: string;
  section: string;
  totalAwarded: number;
  maxMarks: number;
  percentage: number;
  gradeBand: string;
  passed: boolean;
  overallFeedback: string;
  strengths: string[];
  areasToImprove: string[];
  reviewedBy: string;
  questionSummaries: PortalQuestionSummary[];
  publishedBy: string;
  publishedAt?: unknown;
}

export interface BatchJob {
  id: string;
  examId: string;
  label: string;
  totalFiles: number;
  processedCount: number;
  failedCount: number;
  status: 'running' | 'completed' | 'completed_with_errors' | 'cancelled';
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function computeGradeBand(percentage: number): string {
  if (percentage >= 90) return 'A+';
  if (percentage >= 80) return 'A';
  if (percentage >= 70) return 'B+';
  if (percentage >= 60) return 'B';
  if (percentage >= 50) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}

export function roleLabel(role: UserRole): string {
  switch (role) {
    case 'admin':
      return 'Admin';
    case 'exam_team':
      return 'Exam Team';
    case 'faculty':
      return 'Faculty';
    default:
      return 'Pending Approval';
  }
}

export function examStatusLabel(status: ExamStatus): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'ready':
      return 'Key Ready';
    case 'grading':
      return 'Batch Grading';
    case 'in_review':
      return 'In Review';
    case 'finalized':
      return 'Finalized';
  }
}

export function scriptStatusLabel(status: ScriptStatus): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'processing':
      return 'Processing';
    case 'graded':
      return 'Graded';
    case 'needs_review':
      return 'Needs Review';
    case 'approved':
      return 'Approved';
    case 'error':
      return 'Error';
  }
}

export function makeSafeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Computes effective exam max marks respecting OR choice groups.
 * Compulsory and AND questions add their maxMarks.
 * Questions sharing a non-empty choiceGroup with choiceType === 'or' contribute only the highest option's maxMarks.
 */
export function computeExamMaxMarks(
  items: Array<{ maxMarks: number; choiceGroup?: string; choiceType?: ChoiceType }>
): number {
  let total = 0;
  const orGroups = new Map<string, number>();

  for (const item of items) {
    const marks = Math.max(0, Number(item.maxMarks) || 0);
    const group = (item.choiceGroup || '').trim().toUpperCase();
    if (item.choiceType === 'or' && group) {
      const current = orGroups.get(group) ?? 0;
      if (marks > current) orGroups.set(group, marks);
    } else {
      total += marks;
    }
  }

  for (const gMax of orGroups.values()) {
    total += gMax;
  }
  return Math.round(total * 2) / 2;
}

/**
 * Marks which option in each OR choice group counts toward the student's total (highest-scoring attempted option).
 * Returns updated assessments plus accurate totalAwarded and maxMarks.
 */
export function resolveOrGroupAssessments(assessments: QuestionAssessment[]): {
  assessments: QuestionAssessment[];
  totalAwarded: number;
  maxMarks: number;
} {
  const orGroups = new Map<string, number[]>();
  assessments.forEach((a, idx) => {
    const group = (a.choiceGroup || '').trim().toUpperCase();
    if (a.choiceType === 'or' && group) {
      const list = orGroups.get(group) || [];
      list.push(idx);
      orGroups.set(group, list);
    }
  });

  const winnerIndices = new Set<number>();
  for (const indices of orGroups.values()) {
    // Pick the attempted option with highest awardedMarks (tie-break: first attempted, else first option)
    let bestIdx = indices[0];
    let bestScore = -Infinity;
    let bestAttempted = false;
    for (const idx of indices) {
      const a = assessments[idx];
      const attempted = a.status !== 'unanswered' && (a.ocrAnswer || '').trim().length > 0;
      const score = Number(a.awardedMarks) || 0;
      if (
        (attempted && !bestAttempted) ||
        (attempted === bestAttempted && score > bestScore)
      ) {
        bestIdx = idx;
        bestScore = score;
        bestAttempted = attempted;
      }
    }
    winnerIndices.add(bestIdx);
  }

  const resolved = assessments.map((a, idx) => {
    const group = (a.choiceGroup || '').trim().toUpperCase();
    if (a.choiceType === 'or' && group) {
      return { ...a, countsTowardTotal: winnerIndices.has(idx) };
    }
    return { ...a, countsTowardTotal: true };
  });

  const rawTotal = resolved.reduce(
    (sum, a) => sum + (a.countsTowardTotal ? Number(a.awardedMarks) || 0 : 0),
    0
  );
  const totalAwarded = Math.max(0, Math.round(rawTotal * 100) / 100);
  const maxMarks = computeExamMaxMarks(resolved);

  return { assessments: resolved, totalAwarded, maxMarks };
}

export const LOW_CONFIDENCE_THRESHOLD = 70;
export const HIGH_CONFIDENCE_THRESHOLD = 85;
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export function getConfidenceLevel(score: number): ConfidenceLevel {
  const n = Number(score) || 0;
  if (n >= HIGH_CONFIDENCE_THRESHOLD) return 'high';
  if (n >= LOW_CONFIDENCE_THRESHOLD) return 'medium';
  return 'low';
}

export function confidenceLevelLabel(score: number): string {
  const lvl = getConfidenceLevel(score);
  if (lvl === 'high') return 'High';
  if (lvl === 'medium') return 'Medium';
  return 'Low';
}

export function isAnswerFlaggedForManualCheck(qa: QuestionAssessment): boolean {
  const needsCheck =
    Boolean(qa.manualCheckRequired) || (Number(qa.confidence) || 0) < LOW_CONFIDENCE_THRESHOLD;
  return needsCheck && !qa.manualCheckResolved;
}

export function countPendingManualChecks(assessments: QuestionAssessment[]): number {
  return assessments.filter(isAnswerFlaggedForManualCheck).length;
}

export function scriptNeedsFacultyManualCheck(script: StudentScript): boolean {
  if (script.status === 'approved') return false;
  return (
    script.status === 'needs_review' ||
    (Number(script.ocrConfidence) || 0) < LOW_CONFIDENCE_THRESHOLD ||
    countPendingManualChecks(script.questionAssessments) > 0
  );
}

export interface FlattenedAnnotation extends MagicInkAnnotation {
  questionId: string;
  questionNumber: string;
}

export function collectScriptAnnotations(
  assessments: QuestionAssessment[]
): FlattenedAnnotation[] {
  const out: FlattenedAnnotation[] = [];
  for (const qa of assessments) {
    for (const ann of qa.annotations || []) {
      out.push({
        ...ann,
        questionId: qa.questionId,
        questionNumber: qa.questionNumber,
      });
    }
  }
  return out;
}

export function countStepErrors(assessments: QuestionAssessment[]): number {
  let count = 0;
  for (const qa of assessments) {
    for (const st of qa.stepEvaluations || []) {
      if (st.status === 'error') count += 1;
    }
  }
  return count;
}

export function countTotalAnnotations(assessments: QuestionAssessment[]): number {
  return assessments.reduce((sum, qa) => sum + (qa.annotations?.length || 0), 0);
}

