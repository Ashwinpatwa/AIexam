import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  BatchJob,
  computeExamMaxMarks,
  computeGradeBand,
  Exam,
  ExamQuestion,
  ExamStatus,
  makeSafeId,
  PortalQuestionSummary,
  PortalResult,
  QuestionAssessment,
  QuestionBankItem,
  RequestedRole,
  StaffUser,
  StudentScript,
  UserRole,
} from '../types';
import {
  computePortalLookupKey,
  generatePortalPin,
  normalizeCourseCode,
  normalizeEnrollmentNo,
} from './portalUtils';

const ALL_EXAM_STATUSES: ExamStatus[] = ['draft', 'ready', 'grading', 'in_review', 'finalized'];

function clampStr(val: string | undefined | null, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clampNum(val: number, min: number, max: number): number {
  const n = Number.isFinite(val) ? val : min;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeEmailList(emails?: string[]): string[] {
  if (!Array.isArray(emails)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || clean.length > 160) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 25) break;
  }
  return out;
}

// --- Users & RBAC ---
export async function fetchOrCreateStaffUser(firebaseUser: {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}): Promise<StaffUser> {
  const userPath = `users/${firebaseUser.uid}`;
  const ref = doc(db, 'users', firebaseUser.uid);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as StaffUser;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const email = clampStr(firebaseUser.email || '', 160);
  const isBootstrapAdmin =
    firebaseUser.emailVerified && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  const newUser: StaffUser = {
    uid: firebaseUser.uid,
    displayName: clampStr(firebaseUser.displayName || email.split('@')[0] || 'Staff Member', 120),
    email,
    photoURL: clampStr(firebaseUser.photoURL || '', 500),
    role: isBootstrapAdmin ? 'admin' : 'pending',
    requestedRole: isBootstrapAdmin ? 'none' : 'faculty',
    department: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, newUser);
    return newUser;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }
}

export async function updateOwnProfileRequest(
  uid: string,
  payload: { displayName: string; requestedRole: RequestedRole; department: string; photoURL: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampStr(payload.displayName || 'Staff Member', 120),
      requestedRole: payload.requestedRole,
      department: clampStr(payload.department, 120),
      photoURL: clampStr(payload.photoURL, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listAllStaffUsers(): Promise<StaffUser[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as StaffUser);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateStaffUserRole(
  uid: string,
  role: UserRole,
  department: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      role,
      department: clampStr(department, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Exams ---
export async function listExams(user?: StaffUser): Promise<Exam[]> {
  const path = 'exams';
  try {
    let items: Exam[] = [];
    if (user && user.role === 'faculty') {
      const emailLower = (user.email || '').trim().toLowerCase();
      const queries = [
        getDocs(query(collection(db, path), where('createdBy', '==', user.uid), limit(100))),
      ];
      if (emailLower) {
        queries.push(
          getDocs(
            query(
              collection(db, path),
              where('assignedFacultyEmails', 'array-contains', emailLower),
              limit(100)
            )
          )
        );
      }
      const snaps = await Promise.all(queries);
      const map = new Map<string, Exam>();
      for (const snap of snaps) {
        for (const d of snap.docs) {
          map.set(d.id, d.data() as Exam);
        }
      }
      items = Array.from(map.values());
    } else {
      const q = query(
        collection(db, path),
        where('status', 'in', ALL_EXAM_STATUSES),
        limit(100)
      );
      const snap = await getDocs(q);
      items = snap.docs.map((d) => d.data() as Exam);
    }

    return items.sort((a, b) => {
      const ta = (a.updatedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
      const tb = (b.updatedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
      return tb - ta;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createExam(input: {
  title: string;
  courseCode: string;
  department: string;
  term: string;
  examDate: string;
  totalMarks: number;
  passingMarks: number;
  instructions: string;
  assignedFacultyEmails?: string[];
  createdBy: string;
  createdByName: string;
}): Promise<Exam> {
  const id = makeSafeId('exam');
  const path = `exams/${id}`;
  const docData: Exam = {
    id,
    title: clampStr(input.title.trim(), 160),
    courseCode: clampStr(input.courseCode.trim().toUpperCase(), 32),
    department: clampStr(input.department.trim(), 120),
    term: clampStr(input.term.trim(), 60),
    examDate: clampStr(input.examDate, 32),
    totalMarks: clampNum(input.totalMarks, 1, 1000),
    passingMarks: clampNum(input.passingMarks, 0, 1000),
    status: 'draft',
    questionPaperFileName: '',
    answerKeyFileName: '',
    questionsCount: 0,
    scriptsCount: 0,
    gradedCount: 0,
    approvedCount: 0,
    averageScore: 0,
    instructions: clampStr(input.instructions, 2000),
    assignedFacultyEmails: sanitizeEmailList(input.assignedFacultyEmails),
    createdBy: input.createdBy,
    createdByName: clampStr(input.createdByName, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'exams', id), docData);
    return docData;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateExamMeta(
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
      | 'questionPaperFileName'
      | 'answerKeyFileName'
      | 'questionsCount'
      | 'instructions'
      | 'assignedFacultyEmails'
      | 'status'
    >
  >
): Promise<void> {
  const path = `exams/${examId}`;
  const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.title !== undefined) sanitized.title = clampStr(updates.title, 160);
  if (updates.courseCode !== undefined) sanitized.courseCode = clampStr(updates.courseCode, 32);
  if (updates.department !== undefined) sanitized.department = clampStr(updates.department, 120);
  if (updates.term !== undefined) sanitized.term = clampStr(updates.term, 60);
  if (updates.examDate !== undefined) sanitized.examDate = clampStr(updates.examDate, 32);
  if (updates.totalMarks !== undefined) sanitized.totalMarks = clampNum(updates.totalMarks, 1, 1000);
  if (updates.passingMarks !== undefined) sanitized.passingMarks = clampNum(updates.passingMarks, 0, 1000);
  if (updates.questionPaperFileName !== undefined)
    sanitized.questionPaperFileName = clampStr(updates.questionPaperFileName, 200);
  if (updates.answerKeyFileName !== undefined)
    sanitized.answerKeyFileName = clampStr(updates.answerKeyFileName, 200);
  if (updates.questionsCount !== undefined)
    sanitized.questionsCount = clampNum(updates.questionsCount, 0, 100);
  if (updates.instructions !== undefined)
    sanitized.instructions = clampStr(updates.instructions, 2000);
  if (updates.assignedFacultyEmails !== undefined)
    sanitized.assignedFacultyEmails = sanitizeEmailList(updates.assignedFacultyEmails);
  if (updates.status !== undefined) sanitized.status = updates.status;

  try {
    await updateDoc(doc(db, 'exams', examId), sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncExamMetrics(
  examId: string,
  scripts: StudentScript[],
  nextStatus?: ExamStatus
): Promise<void> {
  const path = `exams/${examId}`;
  const scriptsCount = scripts.length;
  const graded = scripts.filter((s) =>
    ['graded', 'needs_review', 'approved'].includes(s.status)
  );
  const approvedCount = scripts.filter((s) => s.status === 'approved').length;
  const avg =
    graded.length > 0
      ? Math.round((graded.reduce((sum, s) => sum + s.totalAwarded, 0) / graded.length) * 10) / 10
      : 0;

  const payload: Record<string, unknown> = {
    scriptsCount: clampNum(scriptsCount, 0, 1000),
    gradedCount: clampNum(graded.length, 0, 1000),
    approvedCount: clampNum(approvedCount, 0, 1000),
    averageScore: clampNum(avg, 0, 1000),
    updatedAt: serverTimestamp(),
  };
  if (nextStatus) payload.status = nextStatus;

  try {
    await updateDoc(doc(db, 'exams', examId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function finalizeExam(
  examId: string,
  scripts: StudentScript[]
): Promise<void> {
  const path = `exams/${examId}`;
  const graded = scripts.filter((s) => ['graded', 'needs_review', 'approved'].includes(s.status));
  const avg =
    graded.length > 0
      ? Math.round((graded.reduce((sum, s) => sum + s.totalAwarded, 0) / graded.length) * 10) / 10
      : 0;
  try {
    await updateDoc(doc(db, 'exams', examId), {
      status: 'finalized',
      gradedCount: clampNum(graded.length, 0, 1000),
      approvedCount: clampNum(scripts.filter((s) => s.status === 'approved').length, 0, 1000),
      averageScore: clampNum(avg, 0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteExam(examId: string): Promise<void> {
  const path = `exams/${examId}`;
  try {
    await deleteDoc(doc(db, 'exams', examId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Questions ---
export async function listQuestions(examId: string): Promise<ExamQuestion[]> {
  const path = `exams/${examId}/questions`;
  try {
    const q = query(collection(db, path), where('examId', '==', examId), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ExamQuestion)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function replaceExamQuestions(
  examId: string,
  questions: Array<Omit<ExamQuestion, 'id' | 'examId' | 'orderIndex' | 'updatedAt'> & { id?: string }>,
  existingIds: string[],
  fileNames?: { questionPaperFileName?: string; answerKeyFileName?: string }
): Promise<ExamQuestion[]> {
  const path = `exams/${examId}/questions`;
  try {
    const batch = writeBatch(db);
    const saved: ExamQuestion[] = questions.slice(0, 100).map((q, idx) => {
      const id =
        q.id && q.id.length >= 1 && q.id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(q.id)
          ? q.id
          : makeSafeId('q');
      const qType =
        q.questionType === 'mcq' || q.questionType === 'case_study' ? q.questionType : 'subjective';
      const record: ExamQuestion = {
        id,
        examId,
        questionNumber: clampStr(q.questionNumber || `Q${idx + 1}`, 24),
        orderIndex: idx,
        questionType: qType,
        choiceGroup: clampStr((q.choiceGroup || '').trim().toUpperCase(), 24),
        choiceType: q.choiceType === 'or' || q.choiceType === 'and' ? q.choiceType : 'compulsory',
        prompt: clampStr(q.prompt, 2500),
        caseContext: clampStr(q.caseContext || '', 4000),
        mcqOptions: (q.mcqOptions || []).slice(0, 10).map((o) => clampStr(o, 500)).filter(Boolean),
        correctOption: clampStr((q.correctOption || '').trim().toUpperCase(), 40),
        negativeMarks: clampNum(Number(q.negativeMarks) || 0, 0, 50),
        maxMarks: clampNum(Number(q.maxMarks) || 1, 0.25, 200),
        topic: clampStr(q.topic || 'General', 120),
        modelAnswer: clampStr(q.modelAnswer, 5000),
        rubricCriteria: (q.rubricCriteria || []).slice(0, 12).map((c) => ({
          criterion: clampStr(c.criterion || 'Criterion', 120),
          marks: clampNum(Number(c.marks) || 0, 0, 200),
          description: clampStr(c.description || '', 300),
        })),
        keywords: (q.keywords || []).slice(0, 20).map((k) => clampStr(k, 80)),
        updatedAt: serverTimestamp(),
      };
      return record;
    });

    const newIdSet = new Set(saved.map((q) => q.id));
    for (const oldId of existingIds) {
      if (oldId && !newIdSet.has(oldId)) {
        batch.delete(doc(db, path, oldId));
      }
    }
    for (const record of saved) {
      batch.set(doc(db, path, record.id), record);
    }

    const totalMarks = computeExamMaxMarks(saved);
    const examUpdates: Record<string, unknown> = {
      questionsCount: saved.length,
      totalMarks: clampNum(totalMarks || 100, 1, 1000),
      status: saved.length > 0 ? 'ready' : 'draft',
      updatedAt: serverTimestamp(),
    };
    if (fileNames?.questionPaperFileName) {
      examUpdates.questionPaperFileName = clampStr(fileNames.questionPaperFileName, 200);
    }
    if (fileNames?.answerKeyFileName) {
      examUpdates.answerKeyFileName = clampStr(fileNames.answerKeyFileName, 200);
    }
    batch.update(doc(db, 'exams', examId), examUpdates);

    await batch.commit();
    return saved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveSingleQuestion(examId: string, question: ExamQuestion): Promise<void> {
  const path = `exams/${examId}/questions/${question.id}`;
  const qType =
    question.questionType === 'mcq' || question.questionType === 'case_study'
      ? question.questionType
      : 'subjective';
  try {
    await setDoc(doc(db, path), {
      id: question.id,
      examId,
      questionNumber: clampStr(question.questionNumber, 24),
      orderIndex: clampNum(question.orderIndex, 0, 200),
      questionType: qType,
      choiceGroup: clampStr((question.choiceGroup || '').trim().toUpperCase(), 24),
      choiceType: question.choiceType === 'or' || question.choiceType === 'and' ? question.choiceType : 'compulsory',
      prompt: clampStr(question.prompt, 2500),
      caseContext: clampStr(question.caseContext || '', 4000),
      mcqOptions: (question.mcqOptions || []).slice(0, 10).map((o) => clampStr(o, 500)).filter(Boolean),
      correctOption: clampStr((question.correctOption || '').trim().toUpperCase(), 40),
      negativeMarks: clampNum(Number(question.negativeMarks) || 0, 0, 50),
      maxMarks: clampNum(Number(question.maxMarks) || 1, 0.25, 200),
      topic: clampStr(question.topic || 'General', 120),
      modelAnswer: clampStr(question.modelAnswer, 5000),
      rubricCriteria: (question.rubricCriteria || []).slice(0, 12).map((c) => ({
        criterion: clampStr(c.criterion, 120),
        marks: clampNum(Number(c.marks) || 0, 0, 200),
        description: clampStr(c.description, 300),
      })),
      keywords: (question.keywords || []).slice(0, 20).map((k) => clampStr(k, 80)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteSingleQuestion(examId: string, questionId: string): Promise<void> {
  const path = `exams/${examId}/questions/${questionId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Scripts ---
export async function listScripts(examId: string): Promise<StudentScript[]> {
  const path = `exams/${examId}/scripts`;
  try {
    const q = query(collection(db, path), where('examId', '==', examId), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as StudentScript)
      .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createScript(input: {
  id?: string;
  examId: string;
  studentName: string;
  rollNumber: string;
  section: string;
  fileName: string;
  pageCount: number;
  status: StudentScript['status'];
  totalAwarded: number;
  maxMarks: number;
  percentage: number;
  gradeBand: string;
  ocrConfidence: number;
  rawOcrText: string;
  overallFeedback: string;
  strengths: string[];
  areasToImprove: string[];
  errorMessage?: string;
  questionAssessments: QuestionAssessment[];
  uploadedBy: string;
  storagePath?: string;
  storageMimeType?: string;
}): Promise<StudentScript> {
  const id = input.id || makeSafeId('scr');
  const path = `exams/${input.examId}/scripts/${id}`;
  const docData: StudentScript = {
    id,
    examId: input.examId,
    studentName: clampStr(input.studentName || 'Unidentified Student', 160),
    rollNumber: clampStr(input.rollNumber || 'PENDING', 60),
    section: clampStr(input.section || '', 40),
    fileName: clampStr(input.fileName || 'script.pdf', 200),
    pageCount: clampNum(input.pageCount, 0, 100),
    status: input.status,
    totalAwarded: clampNum(input.totalAwarded, 0, 1000),
    maxMarks: clampNum(input.maxMarks, 0, 1000),
    percentage: clampNum(input.percentage, 0, 100),
    gradeBand: clampStr(input.gradeBand || computeGradeBand(input.percentage), 16),
    ocrConfidence: clampNum(input.ocrConfidence, 0, 100),
    rawOcrText: clampStr(input.rawOcrText, 25000),
    overallFeedback: clampStr(input.overallFeedback, 3000),
    strengths: (input.strengths || []).slice(0, 10).map((s) => clampStr(s, 300)),
    areasToImprove: (input.areasToImprove || []).slice(0, 10).map((s) => clampStr(s, 300)),
    errorMessage: clampStr(input.errorMessage || '', 500),
    questionAssessments: (input.questionAssessments || []).slice(0, 100),
    uploadedBy: input.uploadedBy,
    reviewedBy: '',
    ...(input.storagePath ? { storagePath: clampStr(input.storagePath, 400) } : {}),
    ...(input.storageMimeType ? { storageMimeType: clampStr(input.storageMimeType, 80) } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, path), docData);
    return docData;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateScriptReview(
  examId: string,
  scriptId: string,
  updates: {
    studentName: string;
    rollNumber: string;
    section: string;
    status: StudentScript['status'];
    totalAwarded: number;
    maxMarks: number;
    overallFeedback: string;
    questionAssessments: QuestionAssessment[];
    reviewedBy: string;
    storagePath?: string;
    storageMimeType?: string;
    portalPin?: string;
    portalLookupKey?: string;
  }
): Promise<void> {
  const path = `exams/${examId}/scripts/${scriptId}`;
  const totalAwarded = clampNum(Math.round(updates.totalAwarded * 100) / 100, 0, 1000);
  const pct =
    updates.maxMarks > 0
      ? clampNum(Math.round((totalAwarded / updates.maxMarks) * 1000) / 10, 0, 100)
      : 0;

  const payload: Record<string, unknown> = {
    studentName: clampStr(updates.studentName, 160),
    rollNumber: clampStr(updates.rollNumber, 60),
    section: clampStr(updates.section, 40),
    status: updates.status,
    totalAwarded,
    percentage: pct,
    gradeBand: computeGradeBand(pct),
    overallFeedback: clampStr(updates.overallFeedback, 3000),
    questionAssessments: updates.questionAssessments.slice(0, 100),
    reviewedBy: clampStr(updates.reviewedBy, 120),
    updatedAt: serverTimestamp(),
  };
  if (updates.storagePath !== undefined) payload.storagePath = clampStr(updates.storagePath, 400);
  if (updates.storageMimeType !== undefined)
    payload.storageMimeType = clampStr(updates.storageMimeType, 80);
  if (updates.portalPin !== undefined) payload.portalPin = clampStr(updates.portalPin, 16);
  if (updates.portalLookupKey !== undefined)
    payload.portalLookupKey = clampStr(updates.portalLookupKey, 128);

  try {
    await updateDoc(doc(db, path), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateScriptStorageLocation(
  examId: string,
  scriptId: string,
  storagePath: string,
  storageMimeType: string
): Promise<void> {
  const path = `exams/${examId}/scripts/${scriptId}`;
  try {
    await updateDoc(doc(db, path), {
      storagePath: clampStr(storagePath, 400),
      storageMimeType: clampStr(storageMimeType, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteScript(examId: string, scriptId: string): Promise<void> {
  const path = `exams/${examId}/scripts/${scriptId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Batch Jobs ---
export async function listBatchJobs(examId: string): Promise<BatchJob[]> {
  const path = `exams/${examId}/batches`;
  try {
    const q = query(collection(db, path), where('examId', '==', examId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as BatchJob)
      .sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createBatchJob(input: {
  examId: string;
  label: string;
  totalFiles: number;
  createdBy: string;
  createdByName: string;
}): Promise<BatchJob> {
  const id = makeSafeId('batch');
  const path = `exams/${input.examId}/batches/${id}`;
  const docData: BatchJob = {
    id,
    examId: input.examId,
    label: clampStr(input.label, 160),
    totalFiles: clampNum(input.totalFiles, 1, 200),
    processedCount: 0,
    failedCount: 0,
    status: 'running',
    createdBy: input.createdBy,
    createdByName: clampStr(input.createdByName, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, path), docData);
    return docData;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateBatchJob(
  examId: string,
  batchId: string,
  updates: Pick<BatchJob, 'processedCount' | 'failedCount' | 'status'>
): Promise<void> {
  const path = `exams/${examId}/batches/${batchId}`;
  try {
    await updateDoc(doc(db, path), {
      processedCount: clampNum(updates.processedCount, 0, 200),
      failedCount: clampNum(updates.failedCount, 0, 200),
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Question Bank & Rubric Templates ---
export async function listQuestionBank(): Promise<QuestionBankItem[]> {
  const path = 'questionBank';
  try {
    const q = query(
      collection(db, path),
      where('questionType', 'in', ['subjective', 'mcq', 'case_study']),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as QuestionBankItem)
      .sort((a, b) => {
        const ta = (a.updatedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const tb = (b.updatedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createQuestionBankItem(input: {
  title: string;
  courseTag: string;
  questionType: QuestionBankItem['questionType'];
  prompt: string;
  caseContext?: string;
  mcqOptions?: string[];
  correctOption?: string;
  negativeMarks?: number;
  maxMarks: number;
  topic: string;
  modelAnswer: string;
  rubricCriteria: QuestionBankItem['rubricCriteria'];
  keywords: string[];
  createdBy: string;
  createdByName: string;
}): Promise<QuestionBankItem> {
  const id = makeSafeId('qb');
  const path = `questionBank/${id}`;
  const qType =
    input.questionType === 'mcq' || input.questionType === 'case_study'
      ? input.questionType
      : 'subjective';
  const docData: QuestionBankItem = {
    id,
    title: clampStr((input.title || input.prompt || 'Untitled Template').trim(), 120),
    courseTag: clampStr((input.courseTag || '').trim().toUpperCase(), 40),
    questionType: qType,
    prompt: clampStr(input.prompt, 2500),
    caseContext: clampStr(input.caseContext || '', 4000),
    mcqOptions: (input.mcqOptions || []).slice(0, 10).map((o) => clampStr(o, 500)).filter(Boolean),
    correctOption: clampStr((input.correctOption || '').trim().toUpperCase(), 40),
    negativeMarks: clampNum(Number(input.negativeMarks) || 0, 0, 50),
    maxMarks: clampNum(Number(input.maxMarks) || 1, 0.25, 200),
    topic: clampStr(input.topic || 'General', 120),
    modelAnswer: clampStr(input.modelAnswer, 5000),
    rubricCriteria: (input.rubricCriteria || []).slice(0, 12).map((c) => ({
      criterion: clampStr(c.criterion || 'Criterion', 120),
      marks: clampNum(Number(c.marks) || 0, 0, 200),
      description: clampStr(c.description || '', 300),
    })),
    keywords: (input.keywords || []).slice(0, 20).map((k) => clampStr(k, 80)),
    createdBy: input.createdBy,
    createdByName: clampStr(input.createdByName, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, path), docData);
    return docData;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateQuestionBankItem(
  itemId: string,
  input: Omit<QuestionBankItem, 'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `questionBank/${itemId}`;
  const qType =
    input.questionType === 'mcq' || input.questionType === 'case_study'
      ? input.questionType
      : 'subjective';
  try {
    await updateDoc(doc(db, path), {
      title: clampStr((input.title || 'Untitled Template').trim(), 120),
      courseTag: clampStr((input.courseTag || '').trim().toUpperCase(), 40),
      questionType: qType,
      prompt: clampStr(input.prompt, 2500),
      caseContext: clampStr(input.caseContext || '', 4000),
      mcqOptions: (input.mcqOptions || []).slice(0, 10).map((o) => clampStr(o, 500)).filter(Boolean),
      correctOption: clampStr((input.correctOption || '').trim().toUpperCase(), 40),
      negativeMarks: clampNum(Number(input.negativeMarks) || 0, 0, 50),
      maxMarks: clampNum(Number(input.maxMarks) || 1, 0.25, 200),
      topic: clampStr(input.topic || 'General', 120),
      modelAnswer: clampStr(input.modelAnswer, 5000),
      rubricCriteria: (input.rubricCriteria || []).slice(0, 12).map((c) => ({
        criterion: clampStr(c.criterion || 'Criterion', 120),
        marks: clampNum(Number(c.marks) || 0, 0, 200),
        description: clampStr(c.description || '', 300),
      })),
      keywords: (input.keywords || []).slice(0, 20).map((k) => clampStr(k, 80)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteQuestionBankItem(itemId: string): Promise<void> {
  const path = `questionBank/${itemId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Student Lookup Portal (Tokenized, SHA-256 Read-Only) ---
export async function publishPortalResult(
  exam: Exam,
  script: StudentScript,
  user: StaffUser,
  regeneratePin = false
): Promise<{ portalPin: string; portalLookupKey: string }> {
  const pin = !regeneratePin && script.portalPin ? script.portalPin : generatePortalPin(6);
  const enrollmentNo = normalizeEnrollmentNo(script.rollNumber);
  const courseCode = normalizeCourseCode(exam.courseCode);
  const lookupKey = await computePortalLookupKey(courseCode, enrollmentNo, pin);

  // Clean up previous lookup entry if enrollment/code/PIN changed
  if (script.portalLookupKey && script.portalLookupKey !== lookupKey) {
    try {
      await deleteDoc(doc(db, 'portalResults', script.portalLookupKey));
    } catch {
      // Old entry might not exist
    }
  }

  const summaries: PortalQuestionSummary[] = script.questionAssessments.slice(0, 100).map((qa) => ({
    questionNumber: clampStr(qa.questionNumber, 24),
    questionType: qa.questionType || 'subjective',
    maxMarks: clampNum(qa.maxMarks, 0, 1000),
    awardedMarks: clampNum(qa.awardedMarks, -50, 1000),
    status: qa.status,
    countsTowardTotal: qa.countsTowardTotal !== false,
    reasoning: clampStr(qa.reasoning || '', 600),
    mathStepsNotes: clampStr(qa.mathStepsNotes || '', 300),
    diagramNotes: clampStr(qa.diagramNotes || '', 300),
    stepErrorCount: (qa.stepEvaluations || []).filter((s) => s.status === 'error').length,
    annotationCount: qa.annotations?.length || 0,
    pageRef: clampStr(qa.pageRef || '', 40),
  }));

  const payload: PortalResult = {
    lookupKey,
    examId: exam.id,
    scriptId: script.id,
    examTitle: clampStr(exam.title, 160),
    courseCode: clampStr(courseCode, 32),
    term: clampStr(exam.term || '', 60),
    examDate: clampStr(exam.examDate || '', 32),
    passingMarks: clampNum(exam.passingMarks || 0, 0, 1000),
    studentName: clampStr(script.studentName, 160),
    enrollmentNo: clampStr(enrollmentNo, 60),
    section: clampStr(script.section || '', 40),
    totalAwarded: clampNum(script.totalAwarded, 0, 1000),
    maxMarks: clampNum(script.maxMarks, 0, 1000),
    percentage: clampNum(script.percentage, 0, 100),
    gradeBand: clampStr(script.gradeBand || computeGradeBand(script.percentage), 16),
    passed: script.totalAwarded >= (exam.passingMarks || 0),
    overallFeedback: clampStr(script.overallFeedback || '', 3000),
    strengths: (script.strengths || []).slice(0, 10).map((s) => clampStr(s, 300)),
    areasToImprove: (script.areasToImprove || []).slice(0, 10).map((s) => clampStr(s, 300)),
    reviewedBy: clampStr(script.reviewedBy || user.displayName, 120),
    questionSummaries: summaries,
    publishedBy: user.uid,
    publishedAt: serverTimestamp(),
  };

  const portalPath = `portalResults/${lookupKey}`;
  try {
    await setDoc(doc(db, 'portalResults', lookupKey), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, portalPath);
  }

  const scriptPath = `exams/${exam.id}/scripts/${script.id}`;
  try {
    await updateDoc(doc(db, scriptPath), {
      portalPin: pin,
      portalLookupKey: lookupKey,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, scriptPath);
  }

  return { portalPin: pin, portalLookupKey: lookupKey };
}

export async function unpublishPortalResult(
  examId: string,
  scriptId: string,
  lookupKey?: string
): Promise<void> {
  if (lookupKey && /^[a-f0-9]{64}$/.test(lookupKey)) {
    try {
      await deleteDoc(doc(db, 'portalResults', lookupKey));
    } catch {
      // Non-fatal if already removed
    }
  }
  const scriptPath = `exams/${examId}/scripts/${scriptId}`;
  try {
    await updateDoc(doc(db, scriptPath), {
      portalPin: '',
      portalLookupKey: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, scriptPath);
  }
}

export async function lookupPortalResult(
  courseCode: string,
  enrollmentNo: string,
  pin: string
): Promise<PortalResult | null> {
  const lookupKey = await computePortalLookupKey(courseCode, enrollmentNo, pin);
  const ref = doc(db, 'portalResults', lookupKey);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return snap.data() as PortalResult;
}

