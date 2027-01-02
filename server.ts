import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = "gemini-helium";
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MAX_BASE64_BYTES = 28 * 1024 * 1024; // ~20MB binary payload
const LOW_CONFIDENCE_THRESHOLD = 70;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

interface UploadedDoc {
  base64: string;
  mimeType: string;
  fileName: string;
}

interface RubricCriterionInput {
  criterion: string;
  marks: number;
  description: string;
}

type QuestionType = "subjective" | "mcq" | "case_study";

interface QuestionInput {
  id: string;
  questionNumber: string;
  questionType?: QuestionType;
  choiceGroup?: string;
  choiceType?: "compulsory" | "or" | "and";
  prompt: string;
  caseContext?: string;
  mcqOptions?: string[];
  correctOption?: string;
  negativeMarks?: number;
  maxMarks: number;
  topic: string;
  modelAnswer: string;
  rubricCriteria: RubricCriterionInput[];
  keywords: string[];
}

function normalizeMcqKey(val: string | undefined): string {
  if (!val) return "";
  const cleaned = val
    .toUpperCase()
    .replace(/\b(OPTION|ANSWER|ANS|CHOICE|CORRECT)\b/g, " ")
    .replace(/[()[\]{}.:;-]/g, " ")
    .trim();
  if (!cleaned) return "";
  if (/^TRUE\b|^T$/.test(cleaned)) return "TRUE";
  if (/^FALSE\b|^F$/.test(cleaned)) return "FALSE";
  const tokens = cleaned
    .split(/[\s,/&]+|\bAND\b/g)
    .map((t) => t.trim())
    .filter((t) => /^[A-J]$|^[1-9]$|^10$/.test(t));
  if (tokens.length === 0) return cleaned.slice(0, 20);
  return Array.from(new Set(tokens)).sort().join(", ");
}

function computeEffectiveMaxMarks(
  items: Array<{ maxMarks: number; choiceGroup?: string; choiceType?: "compulsory" | "or" | "and" }>
): number {
  let total = 0;
  const orGroups = new Map<string, number>();
  for (const item of items) {
    const m = Math.max(0, Number(item.maxMarks) || 0);
    const grp = (item.choiceGroup || "").trim().toUpperCase();
    if (item.choiceType === "or" && grp) {
      orGroups.set(grp, Math.max(orGroups.get(grp) ?? 0, m));
    } else {
      total += m;
    }
  }
  for (const gm of orGroups.values()) total += gm;
  return Math.round(total * 100) / 100;
}

type StepStatus = "correct" | "error" | "partial" | "missing";
type MagicInkType = "tick" | "circle" | "cross" | "underline" | "note";

function parsePageNum(val: unknown, fallback = 1): number {
  if (typeof val === "number" && Number.isFinite(val) && val >= 1) {
    return Math.min(100, Math.round(val));
  }
  if (typeof val === "string") {
    const m = val.match(/\d+/);
    if (m) return Math.max(1, Math.min(100, Number(m[0]) || fallback));
  }
  return Math.max(1, Math.min(100, fallback));
}

function normalizeBbox(raw: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  // Handle accidental 0..1 normalized coordinates
  const maxAbs = Math.max(...nums.map((n) => Math.abs(n)));
  const scaled = maxAbs > 0 && maxAbs <= 1 ? nums.map((n) => n * 1000) : nums;
  let [ymin, xmin, ymax, xmax] = scaled.map((n) => Math.max(0, Math.min(1000, Math.round(n))));
  if (ymax < ymin) [ymin, ymax] = [ymax, ymin];
  if (xmax < xmin) [xmin, xmax] = [xmax, xmin];
  if (ymax - ymin < 14) {
    if (ymin + 18 <= 1000) ymax = ymin + 18;
    else ymin = Math.max(0, ymax - 18);
  }
  if (xmax - xmin < 14) {
    if (xmin + 18 <= 1000) xmax = xmin + 18;
    else xmin = Math.max(0, xmax - 18);
  }
  return [ymin, xmin, ymax, xmax];
}

function normalizeStepEvaluations(
  raw: unknown,
  fallbackPageRef?: string
): Array<{
  stepNumber: number;
  lineRef: string;
  pageNumber: number;
  studentWork: string;
  status: StepStatus;
  marksAwarded: number;
  maxStepMarks: number;
  errorType: string;
  correction: string;
  note: string;
  bbox?: [number, number, number, number];
}> {
  if (!Array.isArray(raw)) return [];
  const defaultPage = parsePageNum(fallbackPageRef, 1);
  return raw.slice(0, 10).map((item, idx) => {
    const s = (item || {}) as Record<string, unknown>;
    const rawStatus = String(s.status || "").toLowerCase();
    const status: StepStatus =
      rawStatus === "correct" ||
      rawStatus === "error" ||
      rawStatus === "partial" ||
      rawStatus === "missing"
        ? rawStatus
        : "partial";
    const bbox = normalizeBbox(s.bbox);
    const base = {
      stepNumber: Math.max(1, Math.min(50, Math.round(Number(s.stepNumber) || idx + 1))),
      lineRef: String(s.lineRef || `Step ${idx + 1}`).slice(0, 36),
      pageNumber: parsePageNum(s.pageNumber, defaultPage),
      studentWork: String(s.studentWork || "").slice(0, 260),
      status,
      marksAwarded: Math.max(
        -50,
        Math.min(200, Math.round((Number(s.marksAwarded) || 0) * 100) / 100)
      ),
      maxStepMarks: Math.max(
        0,
        Math.min(200, Math.round((Number(s.maxStepMarks) || 0) * 100) / 100)
      ),
      errorType: String(s.errorType || "").slice(0, 48),
      correction: String(s.correction || "").slice(0, 220),
      note: String(s.note || "").slice(0, 260),
    };
    return bbox ? { ...base, bbox } : base;
  });
}

function normalizeAnnotations(
  raw: unknown,
  questionId: string,
  fallbackPageRef?: string
): Array<{
  id: string;
  pageNumber: number;
  type: MagicInkType;
  bbox: [number, number, number, number];
  label: string;
  note: string;
  stepNumber?: number;
  author: "ai";
}> {
  if (!Array.isArray(raw)) return [];
  const defaultPage = parsePageNum(fallbackPageRef, 1);
  const safeQ = questionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "q";
  const out: Array<{
    id: string;
    pageNumber: number;
    type: MagicInkType;
    bbox: [number, number, number, number];
    label: string;
    note: string;
    stepNumber?: number;
    author: "ai";
  }> = [];

  for (let idx = 0; idx < raw.length && out.length < 12; idx++) {
    const item = (raw[idx] || {}) as Record<string, unknown>;
    const bbox = normalizeBbox(item.bbox);
    if (!bbox) continue;
    const rawType = String(item.type || "").toLowerCase();
    const type: MagicInkType =
      rawType === "tick" ||
      rawType === "circle" ||
      rawType === "cross" ||
      rawType === "underline" ||
      rawType === "note"
        ? rawType
        : "note";
    const stepNum = Number(item.stepNumber);
    const base = {
      id: `ink_${safeQ}_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`,
      pageNumber: parsePageNum(item.pageNumber, defaultPage),
      type,
      bbox,
      label: String(item.label || "").slice(0, 40),
      note: String(item.note || "").slice(0, 220),
      author: "ai" as const,
    };
    out.push(
      Number.isFinite(stepNum) && stepNum >= 1
        ? { ...base, stepNumber: Math.round(stepNum) }
        : base
    );
  }
  return out;
}

function isValidDoc(doc: unknown): doc is UploadedDoc {
  if (!doc || typeof doc !== "object") return false;
  const candidate = doc as Record<string, unknown>;
  if (typeof candidate.base64 !== "string" || candidate.base64.length === 0) return false;
  if (candidate.base64.length > MAX_BASE64_BYTES) return false;
  if (typeof candidate.mimeType !== "string" || !ALLOWED_MIME_TYPES.has(candidate.mimeType)) return false;
  return true;
}

function toMultimodalBlock(doc: UploadedDoc) {
  const cleanBase64 = doc.base64.includes(",") ? doc.base64.split(",")[1] : doc.base64;
  if (doc.mimeType === "application/pdf") {
    return {
      type: "document" as const,
      mime_type: "application/pdf" as const,
      data: cleanBase64,
    };
  }
  return {
    type: "image" as const,
    mime_type: doc.mimeType as "image/png" | "image/jpeg" | "image/webp",
    data: cleanBase64,
  };
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("overloaded");
      if (!isRetryable || attempt === maxRetries) {
        break;
      }
      await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("API_KEY_INVALID") || raw.includes("403") || raw.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      message: "Evaluation service authentication error. Please contact your administrator.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message: "Evaluation service rate limit reached. Please wait briefly and retry.",
    };
  }
  console.error("Evaluation engine error:", raw);
  const hasInternalProviderTerms = /gemini|ai[-_ ]?studio|helium|generativelanguage|api[_ ]?key|google/i.test(
    raw
  );
  return {
    status: 500,
    message: hasInternalProviderTerms
      ? "Failed to process document with the evaluation engine. Please try again."
      : raw.slice(0, 320) || "Failed to process document with the evaluation engine.",
  };
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1)) as T;
    }
    throw new Error("Model returned malformed JSON output.");
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "50mb" }));

  const allowedOrigins = new Set<string>(["https://aiexami.netlify.app"]);
  if (process.env.APP_URL) {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const raw of process.env.ALLOWED_ORIGINS.split(",")) {
      const origin = raw.trim().replace(/\/+$/, "");
      if (origin) allowedOrigins.add(origin);
    }
  }

  app.use("/api", (req, res, next) => {
    const reqOrigin = req.headers.origin;
    if (reqOrigin && allowedOrigins.has(reqOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
    }
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // 1. Parse Question Paper &/or Faculty Answer Key into structured rubric JSON
  app.post("/api/parse-exam-docs", async (req, res) => {
    try {
      const { questionPaper, answerKey, questionPaperText, answerKeyText, examTitle, courseCode } =
        req.body as {
          questionPaper?: UploadedDoc;
          answerKey?: UploadedDoc;
          questionPaperText?: string;
          answerKeyText?: string;
          examTitle?: string;
          courseCode?: string;
        };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Evaluation service is temporarily unavailable. Contact your administrator.",
        });
      }

      const hasQpDoc = Boolean(questionPaper && isValidDoc(questionPaper));
      const hasAkDoc = Boolean(answerKey && isValidDoc(answerKey));
      const hasQpText = typeof questionPaperText === "string" && questionPaperText.trim().length > 0;
      const hasAkText = typeof answerKeyText === "string" && answerKeyText.trim().length > 0;

      if (!hasQpDoc && !hasAkDoc && !hasQpText && !hasAkText) {
        return res.status(400).json({
          error: "Upload a valid Question Paper or Answer Key (PDF/PNG/JPEG/WebP), or paste text.",
        });
      }

      const inputBlocks: Array<
        | { type: "text"; text: string }
        | { type: "document"; mime_type: "application/pdf"; data: string }
        | { type: "image"; mime_type: "image/png" | "image/jpeg" | "image/webp"; data: string }
      > = [];

      if (hasQpDoc && questionPaper) {
        inputBlocks.push({ type: "text", text: `QUESTION PAPER FILE (${questionPaper.fileName}):` });
        inputBlocks.push(toMultimodalBlock(questionPaper));
      }
      if (hasQpText) {
        inputBlocks.push({ type: "text", text: `QUESTION PAPER TEXT:\n${questionPaperText!.slice(0, 20000)}` });
      }
      if (hasAkDoc && answerKey) {
        inputBlocks.push({ type: "text", text: `FACULTY ANSWER KEY / RUBRIC FILE (${answerKey.fileName}):` });
        inputBlocks.push(toMultimodalBlock(answerKey));
      }
      if (hasAkText) {
        inputBlocks.push({ type: "text", text: `FACULTY ANSWER KEY TEXT:\n${answerKeyText!.slice(0, 20000)}` });
      }

      inputBlocks.push({
        type: "text",
        text: `Extract every question and its corresponding answer key/rubric for the exam "${examTitle || "Exam"}" (${courseCode || "Course"}).
CRITICAL EXAM STRUCTURE RULES:
- If sub-parts exist (e.g., Q1a, Q1b, or individual MCQs like 1, 2, 3), extract each gradable item separately so grading is question-wise.
- For MCQ / Objective / True-False / Assertion-Reason questions:
  * Set "questionType": "mcq".
  * Populate "mcqOptions" with each option string (e.g. ["A) ...", "B) ...", "C) ...", "D) ..."]).
  * Set "correctOption" to the key letter(s) (e.g. "B" or "A, C" for multi-select, or "TRUE"/"FALSE").
  * Extract "negativeMarks" if the paper specifies negative marking (e.g. 0.25 or 0.5 or 1), otherwise 0.
- For Case Study / Passage / Comprehension / Scenario-based questions:
  * Extract EVERY sub-question separately so marks and remarks are recorded per sub-question.
  * Attach the full shared case study passage / data summary in "caseContext" on EACH sub-question belonging to that case.
  * Group sub-questions from the same case with the same "choiceGroup" (e.g. "CASE1" or "Q5") and "choiceType": "and" (or "or" if the student picks one option).
  * If a case study sub-question is an MCQ, set "questionType": "mcq" AND populate "caseContext", "mcqOptions", and "correctOption". For written case study sub-questions, set "questionType": "case_study".
- For standard descriptive, short-answer, math, or diagram questions, set "questionType": "subjective", "caseContext": "", "mcqOptions": [], "correctOption": "", "negativeMarks": 0.
- For "OR" choice questions (e.g. "Q2(A) ... [10] OR Q2(B) ... [10]" or "Attempt any one"): extract EVERY alternative option as its own item, give them the exact same "choiceGroup" (e.g. "Q2"), and set "choiceType": "or".
- For "AND" / linked multi-part compulsory questions (e.g. "Q3(a) ... [5] AND Q3(b) ... [5]"): extract each part as its own item, give them the same "choiceGroup" (e.g. "Q3"), and set "choiceType": "and".
- For standalone compulsory questions, set "choiceGroup": "" and "choiceType": "compulsory".
- For math, derivations, or diagram/graph/circuit questions, explicitly note step-marking and required diagram labels/connections inside rubricCriteria.
- If only a question paper is provided without an answer key, draft a concise model answer, rubric criteria that sum strictly to maxMarks, and keywords so faculty can review and edit them.
- If only an answer key is provided, infer the question prompt cleanly from the key.
- Ensure rubricCriteria marks for each question sum accurately to that question's maxMarks.`,
      });

      const interaction = await callGeminiWithRetry(() =>
        ai.interactions.create({
          model: MODEL_NAME,
          system_instruction:
            "You are an expert university examination controller. Extract accurate question numbers, question types (subjective, mcq, case_study), MCQ options/correct keys/negative marks, shared case study passages, OR/AND choice groupings, prompts, max marks, topic categories, faculty model answers, rubric criteria breakdowns (including math step-marking and diagram labeling), and essential keywords from uploaded exam question papers and answer keys. Return strictly valid JSON matching the requested schema.",
          input: inputBlocks,
          generation_config: { thinking_level: "medium" },
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                detectedTotalMarks: { type: "number" },
                questions: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      questionNumber: { type: "string", description: "e.g. Q1, Q1.1, Q2A, Q2B, Q5a" },
                      questionType: { type: "string", enum: ["subjective", "mcq", "case_study"] },
                      choiceGroup: { type: "string", description: "Shared group key for OR/AND pairs or case study sub-questions like Q2 or CASE1; empty string for standalone compulsory questions" },
                      choiceType: { type: "string", enum: ["compulsory", "or", "and"] },
                      prompt: { type: "string", description: "Full question text" },
                      caseContext: { type: "string", description: "Shared case study passage/data/scenario for case-based questions, or empty string" },
                      mcqOptions: { type: "array", items: { type: "string" }, description: "MCQ choices like A) ..., B) ... or empty array" },
                      correctOption: { type: "string", description: "Correct MCQ option letter(s) e.g. B or A, C or TRUE/FALSE, or empty string" },
                      negativeMarks: { type: "number", description: "Positive penalty deducted for wrong MCQ attempt (e.g. 0.25), or 0" },
                      maxMarks: { type: "number", description: "Maximum marks for this question" },
                      topic: { type: "string", description: "Concise subject topic label" },
                      modelAnswer: { type: "string", description: "Expected answer from the faculty key" },
                      rubricCriteria: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            criterion: { type: "string" },
                            marks: { type: "number" },
                            description: { type: "string" },
                          },
                          required: ["criterion", "marks", "description"],
                        },
                      },
                      keywords: {
                        type: "array",
                        items: { type: "string" },
                      },
                    },
                    required: [
                      "questionNumber",
                      "questionType",
                      "choiceGroup",
                      "choiceType",
                      "prompt",
                      "caseContext",
                      "mcqOptions",
                      "correctOption",
                      "negativeMarks",
                      "maxMarks",
                      "topic",
                      "modelAnswer",
                      "rubricCriteria",
                      "keywords",
                    ],
                  },
                },
              },
              required: ["detectedTotalMarks", "questions"],
            },
          },
        })
      );

      const parsed = safeJsonParse<{
        detectedTotalMarks: number;
        questions: Array<{
          questionNumber: string;
          questionType?: QuestionType;
          choiceGroup?: string;
          choiceType?: "compulsory" | "or" | "and";
          prompt: string;
          caseContext?: string;
          mcqOptions?: string[];
          correctOption?: string;
          negativeMarks?: number;
          maxMarks: number;
          topic: string;
          modelAnswer: string;
          rubricCriteria: RubricCriterionInput[];
          keywords: string[];
        }>;
      }>(interaction.output_text, { detectedTotalMarks: 0, questions: [] });

      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        return res.status(422).json({
          error: "Could not detect any structured questions in the uploaded document. Try a clearer scan or add questions manually.",
        });
      }

      const normalizedQuestions = parsed.questions.slice(0, 100).map((q, idx) => ({
        questionNumber: String(q.questionNumber || `Q${idx + 1}`).slice(0, 24),
        questionType: (q.questionType === "mcq" || q.questionType === "case_study"
          ? q.questionType
          : "subjective") as QuestionType,
        choiceGroup: String(q.choiceGroup || "").trim().toUpperCase().slice(0, 24),
        choiceType: q.choiceType === "or" || q.choiceType === "and" ? q.choiceType : ("compulsory" as const),
        prompt: String(q.prompt || "").slice(0, 2400),
        caseContext: String(q.caseContext || "").slice(0, 3900),
        mcqOptions: Array.isArray(q.mcqOptions)
          ? q.mcqOptions.slice(0, 10).map((o) => String(o).slice(0, 480)).filter(Boolean)
          : [],
        correctOption: String(q.correctOption || "").trim().toUpperCase().slice(0, 40),
        negativeMarks: Math.max(0, Math.min(50, Number(q.negativeMarks) || 0)),
        maxMarks: Math.max(0.25, Number(q.maxMarks) || 1),
        topic: String(q.topic || "General").slice(0, 100),
        modelAnswer: String(q.modelAnswer || "").slice(0, 4800),
        rubricCriteria: Array.isArray(q.rubricCriteria)
          ? q.rubricCriteria.slice(0, 10).map((c) => ({
              criterion: String(c.criterion || "Point").slice(0, 120),
              marks: Math.max(0, Number(c.marks) || 0),
              description: String(c.description || "").slice(0, 300),
            }))
          : [],
        keywords: Array.isArray(q.keywords)
          ? q.keywords.slice(0, 16).map((k) => String(k).slice(0, 60))
          : [],
      }));

      const total = computeEffectiveMaxMarks(normalizedQuestions);
      return res.json({
        detectedTotalMarks: total,
        questions: normalizedQuestions,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 2. OCR Handwritten Scanned Exam Copy & Grade Question-Wise Against Faculty Answer Key
  app.post("/api/grade-script", async (req, res) => {
    try {
      const { scriptFile, questions, examMeta, studentHint } = req.body as {
        scriptFile?: UploadedDoc;
        questions?: QuestionInput[];
        examMeta?: { title?: string; courseCode?: string; totalMarks?: number; instructions?: string };
        studentHint?: { studentName?: string; rollNumber?: string; section?: string };
      };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Evaluation service is temporarily unavailable. Contact your administrator.",
        });
      }

      if (!scriptFile || !isValidDoc(scriptFile)) {
        return res.status(400).json({
          error: "Invalid scanned script file. Supported formats: PDF, PNG, JPEG, WebP (max 20 MB).",
        });
      }

      if (!Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({
          error: "This exam has no answer key questions yet. Upload or add questions before grading.",
        });
      }

      const rubricSummary = questions.map((q) => ({
        questionId: q.id,
        questionNumber: q.questionNumber,
        questionType: q.questionType || "subjective",
        choiceGroup: q.choiceGroup || "",
        choiceType: q.choiceType || "compulsory",
        maxMarks: q.maxMarks,
        topic: q.topic,
        prompt: q.prompt,
        caseContext: q.caseContext || "",
        mcqOptions: q.mcqOptions || [],
        correctOption: q.correctOption || "",
        negativeMarks: Number(q.negativeMarks) || 0,
        modelAnswer: q.modelAnswer,
        rubricCriteria: q.rubricCriteria,
        keywords: q.keywords,
      }));

      const interaction = await callGeminiWithRetry(() =>
        ai.interactions.create({
          model: MODEL_NAME,
          system_instruction:
            "You are a meticulous, fair university examiner with strong multimodal vision skills. You evaluate complete handwritten examination answer booklets (including subjective essays, MCQs/OMR/circled/ticked options, case study scenario answers, mathematics, equations, derivations, graphs, circuits, flowcharts, and labeled sketches) strictly against the faculty-submitted answer key and rubric. You must ALWAYS: (1) accurately transcribe handwritten answers including formulas, mathematical notation, diagrams described accurately, and crossed-out text noted as [crossed out]; (2) for MCQs, visually read written letters (e.g. 'Q1: B'), ticked/circled/underlined options, or filled OMR bubbles, respect crossed-out revisions, and put the student's final chosen letter(s) in selectedOption (empty string if blank); (3) for case study questions, grade specifically against facts, data, constraints, and numbers inside caseContext — penalize generic textbook definitions that ignore the scenario; (4) visually inspect every handwritten diagram, axis, arrow, node, circuit connection, and label — never ignore drawings; (5) mark handwritten answers STEP BY STEP and pinpoint every working error LINE BY LINE (sign flips, wrong substitutions, dropped exponents, algebra slips, unit omissions, logical leaps, missing diagram labels), awarding partial step marks for valid setup/formulas even when an arithmetic slip affects the final answer; (6) generate accurate Magic Ink on-sheet annotation boxes using normalized [ymin, xmin, ymax, xmax] coordinates (0 to 1000 per page, top-left [0,0] to bottom-right [1000,1000]) so ticks mark correct lines/answers, circles tightly enclose working mistakes/wrong terms/wrong options, crosses mark wrong final answers, underlines highlight partial or unit-missing work, and short notes sit near the line explaining the marks/error; (7) handle OR and AND choice groups cleanly — evaluate every attempted option honestly; (8) never invent student text that is not written; (9) write a crystal-clear, specific remark/justification explaining WHY those exact marks were awarded or deducted; (10) flag unreadable/ambiguous handwriting, double-marked MCQs, or sketches with lower confidence so faculty can review them.",
          input: [
            toMultimodalBlock(scriptFile),
            {
              type: "text",
              text: `EXAM: ${examMeta?.title || "Examination"} (${examMeta?.courseCode || ""})
Total Effective Marks: ${examMeta?.totalMarks || computeEffectiveMaxMarks(questions)}
Faculty Grading Instructions: ${examMeta?.instructions || "Award marks strictly per rubric criteria with transparent step-by-step justification, awarding step marks for valid math work and accurate diagrams."}
Filename hint: ${scriptFile.fileName}
Optional Student Hint (use only if handwritten cover details are absent/illegible): Name="${studentHint?.studentName || ""}", Roll="${studentHint?.rollNumber || ""}", Section="${studentHint?.section || ""}"

OFFICIAL QUESTIONS & FACULTY ANSWER KEY RUBRIC (evaluate EVERY question listed below, including MCQs, case study sub-questions, OR options, and AND parts):
${JSON.stringify(rubricSummary, null, 2)}

Instructions:
1. Read the handwritten student copy cover page and extract studentName, rollNumber, and section.
2. Estimate total pageCount and transcribe the complete handwritten content into rawOcrText organized by page markers (e.g. "--- Page 1 ---"). Note any diagrams inline as [Diagram: ...].
3. For EVERY question in the rubric above:
   - Locate the student's written answer (even if answered out of order).
   - If questionType is "mcq": read the student's final chosen option letter(s) (e.g. "B", "A, C", "TRUE", "FALSE") into "selectedOption" (or "" if unanswered or illegible). If the student crossed out an earlier option and wrote a new one, pick the final uncrossed option. If both options are marked ambiguously with no clear crossing out, lower confidence below 60 so faculty reviews it. Transcribe what is written into ocrAnswer (e.g. "(B) QuickSort").
   - If questionType is "case_study" (or has a non-empty caseContext): evaluate whether the student applied concepts accurately to the specific case scenario, figures, stakeholders, or facts in caseContext — clearly mention case-context evidence matched or missed in "reasoning".
   - If choiceType is "or" and the student attempted only one option in that choiceGroup, mark the unattempted alternative as status "unanswered" with 0 marks and remark "OR alternative not attempted". If the student attempted BOTH options, evaluate BOTH honestly!
   - If choiceType is "and", evaluate each sub-part independently so all parts are summed together.
   - Transcribe the full answer accurately into ocrAnswer.
   - If the answer contains mathematics, equations, or numerical derivations, verify every step in "mathStepsNotes" (otherwise empty string "").
   - If the answer contains any diagram, graph, flowchart, circuit, table, or sketch, describe and evaluate its accuracy, labels, arrows, and connections in "diagramNotes" (otherwise empty string "").
   - STEP-BY-STEP WORKING & LINE-BY-LINE ERROR PINNING ("stepEvaluations"):
     * For every attempted question (especially math, derivations, code/logic, case studies, diagrams, and multi-point answers), break the student's work into sequential steps (up to 10 steps per question).
     * Each step needs: stepNumber (1,2,...), lineRef (e.g. "Line 1", "Eq. 2", "Final Ans", "Option B"), pageNumber (1-indexed integer), studentWork (exact short line written), status ("correct" | "error" | "partial" | "missing"), marksAwarded, maxStepMarks, errorType (e.g. "Sign error", "Algebra slip", "Formula error", "Missing unit", "Conceptual gap", or ""), correction (what the correct line should be, or ""), note (brief line-by-line remark), and bbox ([ymin, xmin, ymax, xmax] normalized 0..1000 on that page, or empty array [] if unanswered/missing).
     * Leave stepEvaluations as [] only if the question is completely unanswered.
   - MAGIC INK ON-SHEET ANNOTATIONS ("annotations"):
     * Visually locate exact coordinates [ymin, xmin, ymax, xmax] (0 to 1000, relative to the exact 1-indexed pageNumber) directly on the scanned handwritten sheet (up to 12 marks per question).
     * Place "tick" marks on correct formulas, lines, answers, and right MCQs (label e.g. "+2" or "OK").
     * Place "circle" marks tightly around the exact mistaken term, sign flip, wrong number, mislabeled diagram element, or incorrect step (label e.g. "Sign error", "Wrong value").
     * Place "cross" marks on incorrect final answers or wrong MCQ choices (label e.g. "-0.25" or "×").
     * Place "underline" marks under partially correct lines or missing units (label e.g. "Missing unit").
     * Place "note" markers near important lines when a concise handwritten-style margin remark clarifies step credit or error (keep label <= 24 chars, note <= 140 chars).
     * Leave annotations as [] only if the question is completely unanswered.
   - Identify pageRef (e.g. "Page 2"), assign awardedMarks (for MCQs with negative marking, award full maxMarks if right, 0 if blank, or negativeMarks deducted if wrong; for non-MCQs 0 to maxMarks), and write a clear examiner remark in "reasoning" explaining exactly WHY the student received those marks.
   - Assign a calibrated per-answer evaluation "confidence" (0-100): 85-100 when handwriting is crisp and rubric/key match is unambiguous; 70-84 when mostly clear with minor subjective nuance or partial step judgment; BELOW 70 whenever handwriting/equations/diagrams are faint, smudged, ambiguous, double-marked (MCQs), crossed out confusingly, or uncertain against the rubric — and briefly state why confidence is low in "reasoning" so faculty can manually verify it.
4. List matched key concepts in keyPointsMatched and missing/incorrect concepts in keyPointsMissed.
5. Set status to "full" (awarded == maxMarks), "partial" (0 < awarded < maxMarks), "zero" (attempted but <= 0 marks), or "unanswered" (no attempt found).
6. Provide concise overallFeedback, 2-4 strengths, and 2-4 areasToImprove for the student's analytic report.`,
            },
          ],
          generation_config: { thinking_level: "medium" },
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                studentName: { type: "string" },
                rollNumber: { type: "string" },
                section: { type: "string" },
                pageCount: { type: "number" },
                ocrConfidence: { type: "number", description: "Overall handwriting legibility confidence 0 to 100" },
                rawOcrText: { type: "string" },
                overallFeedback: { type: "string" },
                strengths: { type: "array", items: { type: "string" } },
                areasToImprove: { type: "array", items: { type: "string" } },
                questionAssessments: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      questionId: { type: "string" },
                      questionNumber: { type: "string" },
                      selectedOption: { type: "string", description: "For MCQs: chosen option letter(s) like B or A, C or TRUE/FALSE; empty string if blank or non-MCQ" },
                      ocrAnswer: { type: "string" },
                      awardedMarks: { type: "number" },
                      confidence: { type: "number", description: "0 to 100" },
                      reasoning: { type: "string", description: "Detailed remark explaining why these marks were awarded or deducted" },
                      mathStepsNotes: { type: "string", description: "Step-by-step math/equation verification, or empty string if none" },
                      diagramNotes: { type: "string", description: "Visual assessment of handwritten diagram/graph/circuit/sketch, or empty string if none" },
                      stepEvaluations: {
                        type: "array",
                        description: "Sequential line-by-line working evaluation and error pinning for this answer",
                        items: {
                          type: "object",
                          properties: {
                            stepNumber: { type: "number" },
                            lineRef: { type: "string", description: "e.g. Line 1, Eq. 2, Step 3, Final Ans" },
                            pageNumber: { type: "number", description: "1-indexed page number" },
                            studentWork: { type: "string", description: "Short excerpt of what the student wrote" },
                            status: { type: "string", enum: ["correct", "error", "partial", "missing"] },
                            marksAwarded: { type: "number" },
                            maxStepMarks: { type: "number" },
                            errorType: { type: "string", description: "e.g. Sign error, Algebra slip, Formula error, Missing unit, or empty string" },
                            correction: { type: "string", description: "Expected correct line/value if error/missing, else empty string" },
                            note: { type: "string", description: "Concise examiner remark for this step" },
                            bbox: {
                              type: "array",
                              items: { type: "number" },
                              description: "Normalized [ymin, xmin, ymax, xmax] in 0..1000 on pageNumber, or empty array",
                            },
                          },
                          required: [
                            "stepNumber",
                            "lineRef",
                            "pageNumber",
                            "studentWork",
                            "status",
                            "marksAwarded",
                            "maxStepMarks",
                            "errorType",
                            "correction",
                            "note",
                            "bbox",
                          ],
                        },
                      },
                      annotations: {
                        type: "array",
                        description: "Magic Ink visual marks (tick, circle, cross, underline, note) directly on the scanned sheet",
                        items: {
                          type: "object",
                          properties: {
                            pageNumber: { type: "number", description: "1-indexed page number" },
                            type: { type: "string", enum: ["tick", "circle", "cross", "underline", "note"] },
                            bbox: {
                              type: "array",
                              items: { type: "number" },
                              description: "Normalized [ymin, xmin, ymax, xmax] in 0..1000 on pageNumber",
                            },
                            label: { type: "string", description: "Short mark tag e.g. +2, -1, Sign error, OK" },
                            note: { type: "string", description: "Optional margin note shown on click/hover" },
                            stepNumber: { type: "number", description: "Matching stepNumber from stepEvaluations, or 0" },
                          },
                          required: ["pageNumber", "type", "bbox", "label", "note", "stepNumber"],
                        },
                      },
                      keyPointsMatched: { type: "array", items: { type: "string" } },
                      keyPointsMissed: { type: "array", items: { type: "string" } },
                      status: { type: "string", enum: ["full", "partial", "zero", "unanswered"] },
                      pageRef: { type: "string" },
                    },
                    required: [
                      "questionId",
                      "questionNumber",
                      "selectedOption",
                      "ocrAnswer",
                      "awardedMarks",
                      "confidence",
                      "reasoning",
                      "mathStepsNotes",
                      "diagramNotes",
                      "stepEvaluations",
                      "annotations",
                      "keyPointsMatched",
                      "keyPointsMissed",
                      "status",
                      "pageRef",
                    ],
                  },
                },
              },
              required: [
                "studentName",
                "rollNumber",
                "section",
                "pageCount",
                "ocrConfidence",
                "rawOcrText",
                "overallFeedback",
                "strengths",
                "areasToImprove",
                "questionAssessments",
              ],
            },
          },
        })
      );

      const graded = safeJsonParse<{
        studentName: string;
        rollNumber: string;
        section: string;
        pageCount: number;
        ocrConfidence: number;
        rawOcrText: string;
        overallFeedback: string;
        strengths: string[];
        areasToImprove: string[];
        questionAssessments: Array<{
          questionId: string;
          questionNumber: string;
          selectedOption?: string;
          ocrAnswer: string;
          awardedMarks: number;
          confidence: number;
          reasoning: string;
          mathStepsNotes?: string;
          diagramNotes?: string;
          stepEvaluations?: unknown[];
          annotations?: unknown[];
          keyPointsMatched: string[];
          keyPointsMissed: string[];
          status: "full" | "partial" | "zero" | "unanswered";
          pageRef: string;
        }>;
      }>(interaction.output_text, {
        studentName: "",
        rollNumber: "",
        section: "",
        pageCount: 1,
        ocrConfidence: 0,
        rawOcrText: "",
        overallFeedback: "",
        strengths: [],
        areasToImprove: [],
        questionAssessments: [],
      });

      // Align assessments strictly with official questions list to prevent missing/hallucinated questions
      const byId = new Map<string, (typeof graded.questionAssessments)[number]>();
      const byNum = new Map<string, (typeof graded.questionAssessments)[number]>();
      for (const a of graded.questionAssessments || []) {
        if (a.questionId) byId.set(a.questionId, a);
        if (a.questionNumber) byNum.set(a.questionNumber.trim().toLowerCase(), a);
      }

      const rawNormalized = questions.map((q) => {
        const match = byId.get(q.id) || byNum.get(q.questionNumber.trim().toLowerCase());
        const qType: QuestionType =
          q.questionType === "mcq" || q.questionType === "case_study" ? q.questionType : "subjective";
        const negMark = Math.max(0, Number(q.negativeMarks) || 0);
        const rawSelected = String(match?.selectedOption || "").trim();
        const normSelected = normalizeMcqKey(rawSelected);
        const normKey = normalizeMcqKey(q.correctOption);
        const hasAttempt = Boolean(
          match &&
            match.status !== "unanswered" &&
            ((match.ocrAnswer && match.ocrAnswer.trim().length > 0) || normSelected.length > 0)
        );

        let clamped = Math.max(
          0,
          Math.min(q.maxMarks, Math.round((Number.isFinite(Number(match?.awardedMarks)) ? Number(match?.awardedMarks) : 0) * 100) / 100)
        );
        let negativeMarksApplied = 0;
        let reasoningText = String(
          match?.reasoning ||
            (q.choiceType === "or"
              ? "OR alternative not attempted."
              : "No handwritten attempt detected for this question.")
        ).slice(0, 1500);
        let status: "full" | "partial" | "zero" | "unanswered" = "unanswered";

        // Deterministic MCQ scoring against official correctOption (with optional negative marking)
        if (qType === "mcq" && normKey) {
          if (!hasAttempt || !normSelected) {
            clamped = 0;
            status = "unanswered";
            reasoningText = `MCQ unanswered (correct key: ${normKey}). No negative marks applied.`;
          } else if (normSelected === normKey) {
            clamped = q.maxMarks;
            status = "full";
            reasoningText = `Correct MCQ selection: student chose (${normSelected}), matching official key (${normKey}).`;
          } else {
            status = "zero";
            if (negMark > 0) {
              negativeMarksApplied = Math.round(negMark * 100) / 100;
              clamped = -negativeMarksApplied;
              reasoningText = `Incorrect MCQ selection: student chose (${normSelected}), expected (${normKey}). Negative mark -${negativeMarksApplied} applied.`;
            } else {
              clamped = 0;
              reasoningText = `Incorrect MCQ selection: student chose (${normSelected}), expected (${normKey}).`;
            }
          }
        } else if (hasAttempt) {
          if (clamped >= q.maxMarks) status = "full";
          else if (clamped > 0) status = "partial";
          else status = "zero";
        }

        const normalizedConf = match
          ? Math.max(
              0,
              Math.min(
                100,
                Math.round(
                  Number.isFinite(Number(match.confidence)) && String(match.confidence ?? "").trim() !== ""
                    ? Number(match.confidence)
                    : 75
                )
              )
            )
          : 60;

        return {
          questionId: q.id,
          questionNumber: q.questionNumber,
          questionType: qType,
          choiceGroup: (q.choiceGroup || "").trim().toUpperCase(),
          choiceType: (q.choiceType === "or" || q.choiceType === "and" ? q.choiceType : "compulsory") as "compulsory" | "or" | "and",
          countsTowardTotal: true,
          caseContext: String(q.caseContext || "").slice(0, 4000),
          selectedOption: normSelected.slice(0, 40),
          correctOption: normKey.slice(0, 40),
          negativeMarks: negMark,
          negativeMarksApplied,
          maxMarks: q.maxMarks,
          awardedMarks: clamped,
          aiAwardedMarks: clamped,
          confidence: normalizedConf,
          ocrAnswer: String(match?.ocrAnswer || "").slice(0, 3500),
          reasoning: reasoningText,
          mathStepsNotes: String(match?.mathStepsNotes || "").slice(0, 1200),
          diagramNotes: String(match?.diagramNotes || "").slice(0, 1200),
          stepEvaluations: normalizeStepEvaluations(match?.stepEvaluations, match?.pageRef),
          annotations: normalizeAnnotations(match?.annotations, q.id, match?.pageRef),
          keyPointsMatched: Array.isArray(match?.keyPointsMatched)
            ? match!.keyPointsMatched.slice(0, 8).map((s) => String(s).slice(0, 180))
            : [],
          keyPointsMissed: Array.isArray(match?.keyPointsMissed)
            ? match!.keyPointsMissed.slice(0, 8).map((s) => String(s).slice(0, 180))
            : [],
          status,
          manualCheckRequired: normalizedConf < LOW_CONFIDENCE_THRESHOLD,
          manualCheckResolved: false,
          manualCheckResolvedBy: "",
          facultyOverrideReason: "",
          pageRef: String(match?.pageRef || "").slice(0, 40),
        };
      });

      // Deterministic OR-choice group resolution: pick highest-scoring attempted option per OR group
      const orGroups = new Map<string, number[]>();
      rawNormalized.forEach((a, idx) => {
        if (a.choiceType === "or" && a.choiceGroup) {
          const list = orGroups.get(a.choiceGroup) || [];
          list.push(idx);
          orGroups.set(a.choiceGroup, list);
        }
      });

      const winningIndices = new Set<number>();
      for (const indices of orGroups.values()) {
        let bestIdx = indices[0];
        let bestScore = -Infinity;
        let bestAttempted = false;
        for (const idx of indices) {
          const a = rawNormalized[idx];
          const attempted = a.status !== "unanswered" && a.ocrAnswer.trim().length > 0;
          if ((attempted && !bestAttempted) || (attempted === bestAttempted && a.awardedMarks > bestScore)) {
            bestIdx = idx;
            bestScore = a.awardedMarks;
            bestAttempted = attempted;
          }
        }
        winningIndices.add(bestIdx);
      }

      const normalizedAssessments = rawNormalized.map((a, idx) => {
        if (a.choiceType === "or" && a.choiceGroup) {
          const counted = winningIndices.has(idx);
          return {
            ...a,
            countsTowardTotal: counted,
            reasoning: !counted && a.status !== "unanswered"
              ? `${a.reasoning} [OR choice: not counted — another option in group ${a.choiceGroup} scored higher or was counted.]`.slice(0, 1500)
              : a.reasoning,
          };
        }
        return a;
      });

      const maxMarks = computeEffectiveMaxMarks(normalizedAssessments);
      const rawTotal = normalizedAssessments.reduce(
        (sum, a) => sum + (a.countsTowardTotal ? a.awardedMarks : 0),
        0
      );
      const totalAwarded = Math.max(0, Math.round(rawTotal * 100) / 100);
      const percentage = maxMarks > 0 ? Math.round((totalAwarded / maxMarks) * 1000) / 10 : 0;
      const gradeBand =
        percentage >= 90
          ? "A+"
          : percentage >= 80
          ? "A"
          : percentage >= 70
          ? "B+"
          : percentage >= 60
          ? "B"
          : percentage >= 50
          ? "C"
          : percentage >= 40
          ? "D"
          : "F";

      const fallbackName = scriptFile.fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      const ocrConfidence = Math.max(0, Math.min(100, Math.round(Number(graded.ocrConfidence) || 80)));
      const needsReview =
        ocrConfidence < LOW_CONFIDENCE_THRESHOLD ||
        normalizedAssessments.some((a) => a.manualCheckRequired);

      return res.json({
        studentName: String(graded.studentName || studentHint?.studentName || fallbackName || "Unidentified Student").slice(0, 150),
        rollNumber: String(graded.rollNumber || studentHint?.rollNumber || `UNID-${Date.now().toString().slice(-4)}`).slice(0, 55),
        section: String(graded.section || studentHint?.section || "").slice(0, 35),
        pageCount: Math.max(1, Math.min(100, Math.round(Number(graded.pageCount) || 1))),
        ocrConfidence,
        status: needsReview ? "needs_review" : "graded",
        totalAwarded,
        maxMarks,
        percentage,
        gradeBand,
        rawOcrText: String(graded.rawOcrText || "").slice(0, 24000),
        overallFeedback: String(graded.overallFeedback || "").slice(0, 2800),
        strengths: Array.isArray(graded.strengths) ? graded.strengths.slice(0, 8).map((s) => String(s).slice(0, 260)) : [],
        areasToImprove: Array.isArray(graded.areasToImprove)
          ? graded.areasToImprove.slice(0, 8).map((s) => String(s).slice(0, 260))
          : [],
        questionAssessments: normalizedAssessments,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 3. On-demand Magic Ink annotation & line-by-line working error pinning for an existing graded script
  app.post("/api/annotate-script", async (req, res) => {
    try {
      const { scriptFile, questions, existingAssessments } = req.body as {
        scriptFile?: UploadedDoc;
        questions?: QuestionInput[];
        existingAssessments?: Array<{
          questionId: string;
          questionNumber: string;
          awardedMarks: number;
          maxMarks: number;
          pageRef?: string;
          ocrAnswer?: string;
          reasoning?: string;
        }>;
      };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Evaluation service is temporarily unavailable. Contact your administrator.",
        });
      }
      if (!scriptFile || !isValidDoc(scriptFile)) {
        return res.status(400).json({
          error: "Attach a valid scanned script file (PDF, PNG, JPEG, WebP up to 20 MB).",
        });
      }
      if (!Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: "No exam questions available for annotation." });
      }

      const contextList = questions.map((q) => {
        const prev = (existingAssessments || []).find((a) => a.questionId === q.id);
        return {
          questionId: q.id,
          questionNumber: q.questionNumber,
          questionType: q.questionType || "subjective",
          maxMarks: q.maxMarks,
          prompt: q.prompt.slice(0, 400),
          modelAnswer: q.modelAnswer.slice(0, 500),
          correctOption: q.correctOption || "",
          awardedMarks: prev?.awardedMarks ?? 0,
          pageRef: prev?.pageRef || "",
          ocrSnippet: (prev?.ocrAnswer || "").slice(0, 500),
          existingRemark: (prev?.reasoning || "").slice(0, 300),
        };
      });

      const interaction = await callGeminiWithRetry(() =>
        ai.interactions.create({
          model: MODEL_NAME,
          system_instruction:
            "You are a precision university examiner adding Magic Ink visual marks (ticks, red circles around errors, crosses, underlines, and margin notes) plus step-by-step line-by-line working evaluation directly onto a scanned handwritten answer sheet. Every bounding box MUST use normalized [ymin, xmin, ymax, xmax] coordinates from 0 to 1000 relative to each 1-indexed page (top-left [0,0] to bottom-right [1000,1000]). Be tight and exact around handwritten lines, equations, wrong terms, signs, MCQ choices, and diagram labels.",
          input: [
            toMultimodalBlock(scriptFile),
            {
              type: "text",
              text: `Generate step-by-step working evaluations ("stepEvaluations") and Magic Ink on-sheet annotations ("annotations") for EVERY attempted question listed below. Do NOT change question IDs.

QUESTIONS & CURRENT GRADING CONTEXT:
${JSON.stringify(contextList, null, 2)}

Rules:
- For each attempted question, break the student's written answer into sequential steps (max 10) with status ("correct" | "error" | "partial" | "missing"), marksAwarded, maxStepMarks, errorType (e.g. "Sign error", "Algebra slip", "Formula error", "Missing unit", "Wrong option"), correction, note, and bbox ([ymin, xmin, ymax, xmax] in 0..1000 or [] if missing).
- Create Magic Ink annotations (max 12 per question) placed directly on the handwriting:
  * "tick" for correct steps, formulas, answers, right MCQs (label like "+2" or "OK").
  * "circle" tightly around exact mistakes (wrong sign, bad arithmetic, wrong diagram label, wrong term).
  * "cross" for wrong final answers or wrong MCQ selections (label like "×" or "-0.25").
  * "underline" under partial-credit work or missing units.
  * "note" with short margin notes explaining step deductions or praise.
- Leave arrays empty [] for completely unanswered questions.`,
            },
          ],
          generation_config: { thinking_level: "medium" },
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                results: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      questionId: { type: "string" },
                      questionNumber: { type: "string" },
                      pageRef: { type: "string" },
                      stepEvaluations: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            stepNumber: { type: "number" },
                            lineRef: { type: "string" },
                            pageNumber: { type: "number" },
                            studentWork: { type: "string" },
                            status: { type: "string", enum: ["correct", "error", "partial", "missing"] },
                            marksAwarded: { type: "number" },
                            maxStepMarks: { type: "number" },
                            errorType: { type: "string" },
                            correction: { type: "string" },
                            note: { type: "string" },
                            bbox: { type: "array", items: { type: "number" } },
                          },
                          required: [
                            "stepNumber",
                            "lineRef",
                            "pageNumber",
                            "studentWork",
                            "status",
                            "marksAwarded",
                            "maxStepMarks",
                            "errorType",
                            "correction",
                            "note",
                            "bbox",
                          ],
                        },
                      },
                      annotations: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            pageNumber: { type: "number" },
                            type: { type: "string", enum: ["tick", "circle", "cross", "underline", "note"] },
                            bbox: { type: "array", items: { type: "number" } },
                            label: { type: "string" },
                            note: { type: "string" },
                            stepNumber: { type: "number" },
                          },
                          required: ["pageNumber", "type", "bbox", "label", "note", "stepNumber"],
                        },
                      },
                    },
                    required: ["questionId", "questionNumber", "pageRef", "stepEvaluations", "annotations"],
                  },
                },
              },
              required: ["results"],
            },
          },
        })
      );

      const parsed = safeJsonParse<{
        results: Array<{
          questionId: string;
          questionNumber: string;
          pageRef?: string;
          stepEvaluations?: unknown[];
          annotations?: unknown[];
        }>;
      }>(interaction.output_text, { results: [] });

      const normalized = (parsed.results || []).map((r) => {
        const qId = String(r.questionId || "");
        return {
          questionId: qId,
          questionNumber: String(r.questionNumber || ""),
          pageRef: String(r.pageRef || "").slice(0, 40),
          stepEvaluations: normalizeStepEvaluations(r.stepEvaluations, r.pageRef),
          annotations: normalizeAnnotations(r.annotations, qId, r.pageRef),
        };
      });

      return res.json({ results: normalized });
    } catch (err) {
      const { status, message } = formatApiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // Vite dev middleware vs static production serving
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const localDist = path.resolve(__dirname, "dist");
    const cwdDist = path.resolve(process.cwd(), "dist");
    const distPath = fs.existsSync(localDist) ? localDist : cwdDist;
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    } else {
      console.warn(`Production build directory not found at ${distPath}`);
    }
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`MarkLedger server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
