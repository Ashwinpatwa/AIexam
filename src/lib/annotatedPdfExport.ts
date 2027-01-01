import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import {
  collectScriptAnnotations,
  Exam,
  ExamQuestion,
  FlattenedAnnotation,
  scriptStatusLabel,
  StudentScript,
} from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const clean = String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    // WinAnsi standard PDF fonts only support Latin-1 characters; substitute common symbols cleanly.
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2713/g, '[ok]')
    .replace(/\u2717/g, '[x]')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .trim();

  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      // Hard-break very long tokens (e.g. URLs)
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function pdfSafe(text: string): string {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, ' - ')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .trim();
}

function drawWrappedText(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  color: ReturnType<typeof rgb>,
  maxWidth: number,
  lineHeight: number,
  maxLines?: number
): number {
  let lines = wrapText(text, font, size, maxWidth);
  if (maxLines && lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[lines.length - 1] = `${lines[lines.length - 1].slice(0, Math.max(0, lines[lines.length - 1].length - 3))}...`;
  }
  let curY = y;
  for (const ln of lines) {
    page.drawText(ln, { x, y: curY, size, font, color });
    curY -= lineHeight;
  }
  return curY;
}

function drawMagicInkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotations: FlattenedAnnotation[]
) {
  const scale = Math.max(0.8, Math.min(2.2, width / 900));

  for (const ann of annotations) {
    const [ymin, xmin, ymax, xmax] = ann.bbox;
    const x1 = (xmin / 1000) * width;
    const y1 = (ymin / 1000) * height;
    const x2 = (xmax / 1000) * width;
    const y2 = (ymax / 1000) * height;
    const bw = Math.max(18 * scale, x2 - x1);
    const bh = Math.max(18 * scale, y2 - y1);
    const cx = x1 + bw / 2;
    const cy = y1 + bh / 2;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (ann.type === 'tick') {
      const sz = Math.max(18 * scale, Math.min(34 * scale, Math.min(bw, bh) * 0.9));
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 3.6 * scale;
      ctx.beginPath();
      ctx.moveTo(x1 + sz * 0.1, cy + sz * 0.05);
      ctx.lineTo(x1 + sz * 0.42, cy + sz * 0.4);
      ctx.lineTo(x1 + sz * 1.05, cy - sz * 0.45);
      ctx.stroke();

      if (ann.label) {
        drawCanvasTag(ctx, width, height, x1 + sz * 1.15, Math.max(8, cy - 11 * scale), ann.label, '#ECFDF5', '#059669', '#065F46', scale);
      }
    } else if (ann.type === 'cross') {
      const sz = Math.max(16 * scale, Math.min(28 * scale, Math.min(bw, bh) * 0.85));
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 3.4 * scale;
      ctx.beginPath();
      ctx.moveTo(cx - sz * 0.45, cy - sz * 0.45);
      ctx.lineTo(cx + sz * 0.45, cy + sz * 0.45);
      ctx.moveTo(cx + sz * 0.45, cy - sz * 0.45);
      ctx.lineTo(cx - sz * 0.45, cy + sz * 0.45);
      ctx.stroke();

      if (ann.label) {
        drawCanvasTag(ctx, width, height, cx + sz * 0.6, Math.max(8, cy - 11 * scale), ann.label, '#FEF2F2', '#DC2626', '#991B1B', scale);
      }
    } else if (ann.type === 'circle') {
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.92)';
      ctx.fillStyle = 'rgba(220, 38, 38, 0.07)';
      ctx.lineWidth = 3 * scale;
      ctx.beginPath();
      ctx.ellipse(cx, cy, bw / 2 + 6 * scale, bh / 2 + 5 * scale, -0.025, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.ellipse(cx + 1.5 * scale, cy - 1 * scale, bw / 2 + 9 * scale, bh / 2 + 7 * scale, 0.02, 0, Math.PI * 2);
      ctx.stroke();

      if (ann.label) {
        drawCanvasTag(
          ctx,
          width,
          height,
          x1,
          Math.max(8, y1 - 24 * scale),
          ann.label,
          '#DC2626',
          '#B91C1C',
          '#FFFFFF',
          scale
        );
      }
    } else if (ann.type === 'underline') {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2.6 * scale;
      ctx.beginPath();
      const waveLen = 9 * scale;
      const amp = 2.6 * scale;
      const startY = y2 + 2 * scale;
      ctx.moveTo(x1, startY);
      for (let x = x1; x < x2; x += waveLen) {
        const mx = Math.min(x2, x + waveLen / 2);
        const ex = Math.min(x2, x + waveLen);
        ctx.quadraticCurveTo(mx, startY + ((Math.round((x - x1) / waveLen) % 2 === 0 ? 1 : -1) * amp), ex, startY);
      }
      ctx.stroke();
      if (ann.label) {
        drawCanvasTag(ctx, width, height, x1, Math.min(height - 24 * scale, startY + 6 * scale), ann.label, '#FEF2F2', '#DC2626', '#991B1B', scale);
      }
    } else if (ann.type === 'note') {
      const noteText = (ann.note || ann.label || 'Note').slice(0, 140);
      drawNoteCallout(ctx, width, height, x1, y1, ann.label || ann.questionNumber, noteText, scale);
    }

    ctx.restore();
  }
}

function drawCanvasTag(
  ctx: CanvasRenderingContext2D,
  pageW: number,
  pageH: number,
  x: number,
  y: number,
  text: string,
  bg: string,
  border: string,
  fg: string,
  scale: number
) {
  const fontSize = Math.round(11 * scale);
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  const clipped = text.length > 26 ? `${text.slice(0, 24)}..` : text;
  const tw = ctx.measureText(clipped).width;
  const padX = 6 * scale;
  const boxW = tw + padX * 2;
  const boxH = fontSize + 7 * scale;
  const safeX = Math.max(6, Math.min(pageW - boxW - 6, x));
  const safeY = Math.max(6, Math.min(pageH - boxH - 6, y));

  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.2 * scale;
  ctx.beginPath();
  roundRectPath(ctx, safeX, safeY, boxW, boxH, 4 * scale);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(clipped, safeX + padX, safeY + boxH / 2 + 0.5);
}

function drawNoteCallout(
  ctx: CanvasRenderingContext2D,
  pageW: number,
  pageH: number,
  x: number,
  y: number,
  heading: string,
  body: string,
  scale: number
) {
  const maxBoxW = Math.min(240 * scale, pageW * 0.34);
  const pad = 7 * scale;
  const titleSize = Math.round(10 * scale);
  const bodySize = Math.round(10.5 * scale);
  ctx.font = `500 ${bodySize}px system-ui, -apple-system, sans-serif`;

  const words = body.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxBoxW - pad * 2) {
      line = test;
    } else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  const visibleLines = lines.slice(0, 4);

  const lineH = bodySize * 1.3;
  const boxW = Math.max(
    110 * scale,
    Math.min(maxBoxW, Math.max(...visibleLines.map((l) => ctx.measureText(l).width), 80 * scale) + pad * 2)
  );
  const boxH = pad * 2 + titleSize * 1.25 + visibleLines.length * lineH;

  const safeX = Math.max(8, Math.min(pageW - boxW - 8, x));
  const safeY = Math.max(8, Math.min(pageH - boxH - 8, y));

  ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 1.4 * scale;
  ctx.beginPath();
  roundRectPath(ctx, safeX, safeY, boxW, boxH, 5 * scale);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#92400E';
  ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(heading.slice(0, 22), safeX + pad, safeY + pad);

  ctx.fillStyle = '#451A03';
  ctx.font = `500 ${bodySize}px system-ui, -apple-system, sans-serif`;
  visibleLines.forEach((ln, idx) => {
    ctx.fillText(ln, safeX + pad, safeY + pad + titleSize * 1.28 + idx * lineH);
  });
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode scanned image.'));
    };
    img.src = url;
  });
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.82): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode marked page.'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      quality
    );
  });
}

export async function exportAnnotatedPdfReport(params: {
  exam: Exam;
  questions: ExamQuestion[];
  script: StudentScript;
  fileBlob: Blob | null;
  mimeType?: string;
}): Promise<{ pageCount: number; includedScanPages: number }> {
  const { exam, script, fileBlob, mimeType } = params;
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const A4_W = 595.28;
  const A4_H = 841.89;
  const M = 40;
  const contentW = A4_W - M * 2;

  const slate900 = rgb(0.059, 0.09, 0.165);
  const slate700 = rgb(0.2, 0.255, 0.333);
  const slate500 = rgb(0.392, 0.455, 0.545);
  const slate200 = rgb(0.886, 0.91, 0.941);
  const slate50 = rgb(0.973, 0.98, 0.988);
  const blue700 = rgb(0.114, 0.306, 0.847);
  const emerald700 = rgb(0.016, 0.471, 0.341);
  const red700 = rgb(0.725, 0.11, 0.11);
  const amber800 = rgb(0.573, 0.251, 0.055);

  const allAnnotations = collectScriptAnnotations(script.questionAssessments);
  const pass = script.totalAwarded >= (exam.passingMarks || 0);

  // --- Cover Scorecard Page ---
  let page = pdfDoc.addPage([A4_W, A4_H]);
  let y = A4_H;

  // Institutional header band
  page.drawRectangle({ x: 0, y: A4_H - 96, width: A4_W, height: 96, color: slate900 });
  page.drawText('MARKLEDGER  |  MARKED EVALUATION REPORT', {
    x: M,
    y: A4_H - 36,
    size: 8.5,
    font: fontBold,
    color: rgb(0.58, 0.64, 0.72),
  });
  page.drawText(pdfSafe(`${exam.courseCode} - ${exam.title}`).slice(0, 68), {
    x: M,
    y: A4_H - 59,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    pdfSafe(`${exam.term || 'Term'}${exam.department ? `  |  ${exam.department}` : ''}${exam.examDate ? `  |  ${exam.examDate}` : ''}`),
    {
      x: M,
      y: A4_H - 78,
      size: 9,
      font: fontRegular,
      color: rgb(0.8, 0.84, 0.88),
    }
  );

  y = A4_H - 122;

  // Student metadata row
  page.drawRectangle({
    x: M,
    y: y - 58,
    width: contentW,
    height: 62,
    color: slate50,
    borderColor: slate200,
    borderWidth: 1,
  });
  page.drawText('STUDENT', { x: M + 14, y: y - 14, size: 7.5, font: fontBold, color: slate500 });
  page.drawText(pdfSafe(script.studentName).slice(0, 38), {
    x: M + 14,
    y: y - 30,
    size: 12,
    font: fontBold,
    color: slate900,
  });
  page.drawText(pdfSafe(`Section: ${script.section || '-'}`), {
    x: M + 14,
    y: y - 46,
    size: 8.5,
    font: fontRegular,
    color: slate500,
  });

  page.drawText('ENROLLMENT NO', { x: M + 250, y: y - 14, size: 7.5, font: fontBold, color: slate500 });
  page.drawText(pdfSafe(script.rollNumber).slice(0, 22), {
    x: M + 250,
    y: y - 31,
    size: 12,
    font: fontMono,
    color: slate900,
  });
  page.drawText(pdfSafe(`Status: ${scriptStatusLabel(script.status)}`), {
    x: M + 250,
    y: y - 46,
    size: 8.5,
    font: fontRegular,
    color: slate500,
  });

  page.drawText('OCR CONF.', { x: M + 415, y: y - 14, size: 7.5, font: fontBold, color: slate500 });
  page.drawText(`${script.ocrConfidence}%`, {
    x: M + 415,
    y: y - 31,
    size: 12,
    font: fontMono,
    color: slate700,
  });
  page.drawText(`${allAnnotations.length} ink marks`, {
    x: M + 415,
    y: y - 46,
    size: 8.5,
    font: fontRegular,
    color: slate500,
  });

  y -= 82;

  // 4-column KPI strip
  const boxW = contentW / 4;
  page.drawRectangle({ x: M, y: y - 54, width: contentW, height: 54, color: rgb(1, 1, 1), borderColor: slate200, borderWidth: 1 });
  const kpis = [
    { label: 'TOTAL MARKS', value: `${script.totalAwarded} / ${script.maxMarks}`, color: blue700 },
    { label: 'PERCENTAGE', value: `${script.percentage}%`, color: slate900 },
    { label: 'GRADE BAND', value: script.gradeBand, color: slate900 },
    { label: 'OUTCOME', value: pass ? 'PASS' : 'BELOW PASS', color: pass ? emerald700 : red700 },
  ];
  kpis.forEach((k, idx) => {
    const bx = M + idx * boxW;
    if (idx > 0) {
      page.drawLine({ start: { x: bx, y: y }, end: { x: bx, y: y - 54 }, thickness: 1, color: slate200 });
    }
    page.drawText(k.label, { x: bx + 12, y: y - 17, size: 7.5, font: fontBold, color: slate500 });
    page.drawText(pdfSafe(k.value), { x: bx + 12, y: y - 38, size: 15, font: fontBold, color: k.color });
  });

  y -= 78;

  // Overall feedback & highlights
  if (script.overallFeedback) {
    page.drawText('EXAMINER FEEDBACK', { x: M, y, size: 8, font: fontBold, color: slate500 });
    y -= 14;
    y = drawWrappedText(page, script.overallFeedback, M, y, fontRegular, 9.2, slate700, contentW, 13, 5);
    y -= 10;
  }

  if ((script.strengths?.length || 0) > 0 || (script.areasToImprove?.length || 0) > 0) {
    const colW = (contentW - 18) / 2;
    const startY = y;
    let leftY = startY;
    let rightY = startY;

    if (script.strengths?.length) {
      page.drawText('KEY STRENGTHS', { x: M, y: leftY, size: 8, font: fontBold, color: emerald700 });
      leftY -= 13;
      for (const s of script.strengths.slice(0, 4)) {
        leftY = drawWrappedText(page, `- ${s}`, M, leftY, fontRegular, 8.5, slate700, colW, 11.5, 2);
      }
    }
    if (script.areasToImprove?.length) {
      page.drawText('AREAS TO IMPROVE', { x: M + colW + 18, y: rightY, size: 8, font: fontBold, color: amber800 });
      rightY -= 13;
      for (const a of script.areasToImprove.slice(0, 4)) {
        rightY = drawWrappedText(page, `- ${a}`, M + colW + 18, rightY, fontRegular, 8.5, slate700, colW, 11.5, 2);
      }
    }
    y = Math.min(leftY, rightY) - 16;
  }

  // Question-wise scorecard table
  const drawTableHeader = (p: PDFPage, topY: number): number => {
    p.drawText('QUESTION-WISE EVALUATION SUMMARY', { x: M, y: topY, size: 8.5, font: fontBold, color: slate900 });
    const hy = topY - 12;
    p.drawRectangle({ x: M, y: hy - 18, width: contentW, height: 18, color: slate50, borderColor: slate200, borderWidth: 0.75 });
    p.drawText('Q#', { x: M + 8, y: hy - 12, size: 7.5, font: fontBold, color: slate500 });
    p.drawText('MARKS', { x: M + 60, y: hy - 12, size: 7.5, font: fontBold, color: slate500 });
    p.drawText('STATUS', { x: M + 126, y: hy - 12, size: 7.5, font: fontBold, color: slate500 });
    p.drawText('REMARKS & STEP ERRORS', { x: M + 195, y: hy - 12, size: 7.5, font: fontBold, color: slate500 });
    return hy - 22;
  };

  y = drawTableHeader(page, y);

  for (const qa of script.questionAssessments) {
    const errCount = (qa.stepEvaluations || []).filter((s) => s.status === 'error').length;
    const remarkParts: string[] = [];
    if (qa.countsTowardTotal === false) {
      remarkParts.push('[OR choice - excluded from total]');
    }
    if (qa.reasoning) remarkParts.push(qa.reasoning);
    if (qa.facultyOverrideReason) remarkParts.push(`Override: ${qa.facultyOverrideReason}`);
    if (errCount > 0) remarkParts.push(`${errCount} working error${errCount === 1 ? '' : 's'} flagged.`);
    const remarkText = remarkParts.join(' ');
    const remarkLines = wrapText(remarkText, fontRegular, 8, contentW - 205).slice(0, 3);
    const rowH = Math.max(24, remarkLines.length * 10.5 + 10);

    if (y - rowH < 52) {
      drawReportFooter(page, fontRegular, slate500, A4_W, M, exam.courseCode, script.rollNumber);
      page = pdfDoc.addPage([A4_W, A4_H]);
      y = drawTableHeader(page, A4_H - 48);
    }

    page.drawLine({ start: { x: M, y: y - rowH }, end: { x: M + contentW, y: y - rowH }, thickness: 0.5, color: slate200 });
    page.drawText(pdfSafe(qa.questionNumber), { x: M + 8, y: y - 14, size: 8.5, font: fontBold, color: slate900 });
    page.drawText(`${qa.awardedMarks} / ${qa.maxMarks}`, {
      x: M + 60,
      y: y - 14,
      size: 8.5,
      font: fontMono,
      color: qa.countsTowardTotal === false ? slate500 : slate900,
    });
    const statusLabel = qa.countsTowardTotal === false ? 'OR-Skip' : qa.status.toUpperCase();
    const stColor =
      qa.countsTowardTotal === false
        ? slate500
        : qa.status === 'full'
        ? emerald700
        : qa.status === 'zero' || qa.status === 'unanswered'
        ? red700
        : amber800;
    page.drawText(pdfSafe(statusLabel), { x: M + 126, y: y - 14, size: 7.5, font: fontBold, color: stColor });

    let ry = y - 12;
    for (const ln of remarkLines) {
      page.drawText(ln, { x: M + 195, y: ry, size: 8, font: fontRegular, color: slate700 });
      ry -= 10.5;
    }

    y -= rowH;
  }

  if (script.reviewedBy) {
    const signY = Math.max(58, y - 24);
    page.drawText(pdfSafe(`Reviewed by: ${script.reviewedBy}`), {
      x: M,
      y: signY,
      size: 8,
      font: fontRegular,
      color: slate500,
    });
  }
  drawReportFooter(page, fontRegular, slate500, A4_W, M, exam.courseCode, script.rollNumber);

  // --- Flattened Scanned Pages with Magic Ink ---
  let includedScanPages = 0;
  if (fileBlob) {
    const effectiveMime = mimeType || fileBlob.type || 'application/pdf';
    if (effectiveMime === 'application/pdf' || script.fileName.toLowerCase().endsWith('.pdf')) {
      const arrayBuf = await fileBlob.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({ data: arrayBuf });
      try {
        const srcPdf = await loadingTask.promise;
        for (let pNum = 1; pNum <= srcPdf.numPages; pNum++) {
          const srcPage = await srcPdf.getPage(pNum);
          const viewport = srcPage.getViewport({ scale: 1.65 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await srcPage.render({ canvasContext: ctx, viewport, canvas }).promise;

          const pageAnns = allAnnotations.filter((a) => (a.pageNumber || 1) === pNum);
          if (pageAnns.length > 0) {
            drawMagicInkOnCanvas(ctx, canvas.width, canvas.height, pageAnns);
          }

          const jpgBytes = await canvasToJpegBytes(canvas, 0.82);
          const jpgImg = await pdfDoc.embedJpg(jpgBytes);
          const footerH = 22;
          const outPage = pdfDoc.addPage([viewport.width / 1.65, viewport.height / 1.65 + footerH]);
          const pw = outPage.getWidth();
          const ph = outPage.getHeight();
          outPage.drawImage(jpgImg, { x: 0, y: footerH, width: pw, height: ph - footerH });
          outPage.drawRectangle({ x: 0, y: 0, width: pw, height: footerH, color: slate50 });
          outPage.drawLine({ start: { x: 0, y: footerH }, end: { x: pw, y: footerH }, thickness: 0.5, color: slate200 });
          outPage.drawText(
            pdfSafe(`${script.rollNumber}  |  ${exam.courseCode}  |  Sheet ${pNum}/${srcPdf.numPages}${pageAnns.length > 0 ? `  |  ${pageAnns.length} Magic Ink marks` : ''}`),
            { x: 14, y: 7, size: 7.5, font: fontRegular, color: slate500 }
          );
          includedScanPages += 1;
        }
      } finally {
        await loadingTask.destroy();
      }
    } else if (effectiveMime.startsWith('image/')) {
      const img = await loadImageElement(fileBlob);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 1200;
      canvas.height = img.naturalHeight || 1600;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pageAnns = allAnnotations.filter((a) => (a.pageNumber || 1) === 1);
        if (pageAnns.length > 0) {
          drawMagicInkOnCanvas(ctx, canvas.width, canvas.height, pageAnns);
        }
        const jpgBytes = await canvasToJpegBytes(canvas, 0.84);
        const jpgImg = await pdfDoc.embedJpg(jpgBytes);
        const fitScale = Math.min(A4_W / canvas.width, (A4_H - 28) / canvas.height);
        const dw = canvas.width * fitScale;
        const dh = canvas.height * fitScale;
        const outPage = pdfDoc.addPage([A4_W, A4_H]);
        outPage.drawImage(jpgImg, { x: (A4_W - dw) / 2, y: 24 + (A4_H - 28 - dh) / 2, width: dw, height: dh });
        drawReportFooter(outPage, fontRegular, slate500, A4_W, M, exam.courseCode, `${script.rollNumber}  |  Sheet 1/1`);
        includedScanPages = 1;
      }
    }
  } else {
    // Append a concise notice if raw scan was not accessible from storage or cache
    const notePage = pdfDoc.addPage([A4_W, 200]);
    notePage.drawText('Scanned Answer Booklet Not Attached', {
      x: M,
      y: 132,
      size: 13,
      font: fontBold,
      color: slate900,
    });
    drawWrappedText(
      notePage,
      'This report card contains the full evaluation scorecard and question-wise remarks. To include the annotated handwritten pages, attach the scanned PDF inside the review modal or enable Firebase Storage for cross-device scan sync.',
      M,
      108,
      fontRegular,
      9.5,
      slate700,
      contentW,
      14
    );
  }

  const pdfBytes = await pdfDoc.save();
  const outBlob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
  const safeRoll = script.rollNumber.replace(/[^a-zA-Z0-9_-]/g, '_') || 'script';
  const safeCode = exam.courseCode.replace(/[^a-zA-Z0-9_-]/g, '_') || 'exam';
  const url = URL.createObjectURL(outBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeRoll}_${safeCode}_marked.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { pageCount: pdfDoc.getPageCount(), includedScanPages };
}

function drawReportFooter(
  page: PDFPage,
  font: PDFFont,
  color: ReturnType<typeof rgb>,
  pageW: number,
  margin: number,
  courseCode: string,
  label: string
) {
  page.drawLine({
    start: { x: margin, y: 34 },
    end: { x: pageW - margin, y: 34 },
    thickness: 0.5,
    color: rgb(0.886, 0.91, 0.941),
  });
  page.drawText(pdfSafe(`MarkLedger  |  ${courseCode}  |  ${label}`), {
    x: margin,
    y: 20,
    size: 7.5,
    font,
    color,
  });
  page.drawText(pdfSafe(`Generated ${new Date().toLocaleDateString('en-US')}`), {
    x: pageW - margin - 108,
    y: 20,
    size: 7.5,
    font,
    color,
  });
}
