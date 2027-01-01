import * as XLSX from 'xlsx';
import {
  confidenceLevelLabel,
  countPendingManualChecks,
  Exam,
  ExamQuestion,
  isAnswerFlaggedForManualCheck,
  LOW_CONFIDENCE_THRESHOLD,
  scriptStatusLabel,
  StudentScript,
} from '../types';

function safeFileName(str: string): string {
  return str.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/_+/g, '_').slice(0, 60);
}

export function exportExamReportExcel(
  exam: Exam,
  questions: ExamQuestion[],
  scripts: StudentScript[]
): void {
  const wb = XLSX.utils.book_new();
  const graded = scripts.filter((s) => ['graded', 'needs_review', 'approved'].includes(s.status));
  const scores = graded.map((s) => s.totalAwarded).sort((a, b) => a - b);
  const avg = graded.length ? scores.reduce((a, b) => a + b, 0) / graded.length : 0;
  const median =
    scores.length === 0
      ? 0
      : scores.length % 2 === 1
      ? scores[Math.floor(scores.length / 2)]
      : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2;
  const passCount = graded.filter((s) => s.totalAwarded >= exam.passingMarks).length;

  // Sheet 1: Exam Summary
  const summaryRows = [
    { Field: 'Exam Title', Value: exam.title },
    { Field: 'Course Code', Value: exam.courseCode },
    { Field: 'Department', Value: exam.department || '—' },
    { Field: 'Term', Value: exam.term },
    { Field: 'Exam Date', Value: exam.examDate || '—' },
    { Field: 'Status', Value: exam.status.toUpperCase() },
    { Field: 'Question Paper', Value: exam.questionPaperFileName || 'Manual Entry' },
    { Field: 'Answer Key', Value: exam.answerKeyFileName || 'Manual Entry' },
    { Field: 'Total Questions', Value: questions.length },
    { Field: 'Total Marks', Value: exam.totalMarks },
    { Field: 'Passing Marks', Value: exam.passingMarks },
    { Field: 'Total Student Scripts', Value: scripts.length },
    { Field: 'Graded Scripts', Value: graded.length },
    { Field: 'Approved Scripts', Value: scripts.filter((s) => s.status === 'approved').length },
    { Field: 'Needs Review', Value: scripts.filter((s) => s.status === 'needs_review').length },
    {
      Field: `Pending Manual Checks (<${LOW_CONFIDENCE_THRESHOLD}%)`,
      Value: scripts.reduce(
        (sum, s) => sum + (s.status === 'approved' ? 0 : countPendingManualChecks(s.questionAssessments)),
        0
      ),
    },
    { Field: 'Average Marks', Value: Math.round(avg * 100) / 100 },
    { Field: 'Median Marks', Value: Math.round(median * 100) / 100 },
    { Field: 'Highest Marks', Value: scores.length ? scores[scores.length - 1] : 0 },
    { Field: 'Lowest Marks', Value: scores.length ? scores[0] : 0 },
    {
      Field: 'Pass Rate (%)',
      Value: graded.length ? Math.round((passCount / graded.length) * 1000) / 10 : 0,
    },
    { Field: 'Exported At', Value: new Date().toLocaleString() },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 24 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Exam Summary');

  // Sheet 2: Student Results (with Q1..Qn columns)
  const studentRows = scripts.map((s) => {
    const row: Record<string, string | number> = {
      'Roll Number': s.rollNumber,
      'Student Name': s.studentName,
      Section: s.section || '—',
      Status: scriptStatusLabel(s.status),
      'Total Awarded': s.totalAwarded,
      'Max Marks': s.maxMarks,
      Percentage: s.percentage,
      Grade: s.gradeBand,
      Result:
        ['graded', 'needs_review', 'approved'].includes(s.status)
          ? s.totalAwarded >= exam.passingMarks
            ? 'PASS'
            : 'FAIL'
          : 'PENDING',
      'OCR Confidence (%)': s.ocrConfidence,
      Pages: s.pageCount,
    };
    for (const q of questions) {
      const qa = s.questionAssessments.find((a) => a.questionId === q.id);
      row[`${q.questionNumber} (/${q.maxMarks})`] = qa ? qa.awardedMarks : 0;
    }
    row['Reviewed By'] = s.reviewedBy || '—';
    row['Overall Feedback'] = s.overallFeedback || '';
    row['Source File'] = s.fileName;
    return row;
  });
  const wsStudents = XLSX.utils.json_to_sheet(studentRows);
  wsStudents['!cols'] = [
    { wch: 15 },
    { wch: 24 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 11 },
    { wch: 11 },
    { wch: 8 },
    { wch: 10 },
    { wch: 17 },
    { wch: 7 },
    ...questions.map(() => ({ wch: 12 })),
    { wch: 20 },
    { wch: 44 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, wsStudents, 'Student Results');

  // Sheet 3: Question Analytics
  const qRows = questions.map((q) => {
    const items = graded
      .map((s) => s.questionAssessments.find((a) => a.questionId === q.id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    const qAvg = items.length ? items.reduce((sum, a) => sum + a.awardedMarks, 0) / items.length : 0;
    return {
      Question: q.questionNumber,
      Type: (q.questionType || 'subjective').toUpperCase().replace('_', ' '),
      'Correct Option': q.correctOption || '—',
      'Negative Mark': Number(q.negativeMarks) || 0,
      'Choice Type': (q.choiceType || 'compulsory').toUpperCase(),
      'Choice Group': q.choiceGroup || '—',
      Topic: q.topic,
      'Max Marks': q.maxMarks,
      'Avg Awarded': Math.round(qAvg * 100) / 100,
      'Avg Score (%)': q.maxMarks > 0 ? Math.round((qAvg / q.maxMarks) * 1000) / 10 : 0,
      'Full Marks': items.filter((a) => a.awardedMarks >= q.maxMarks).length,
      Partial: items.filter((a) => a.awardedMarks > 0 && a.awardedMarks < q.maxMarks).length,
      Zero: items.filter((a) => a.awardedMarks <= 0 && a.status !== 'unanswered').length,
      Unanswered: items.filter((a) => a.status === 'unanswered').length,
      Overridden: items.filter((a) => a.awardedMarks !== a.aiAwardedMarks).length,
      'Question Prompt': q.prompt,
    };
  });
  const wsQuestions = XLSX.utils.json_to_sheet(qRows);
  wsQuestions['!cols'] = [
    { wch: 10 },
    { wch: 13 },
    { wch: 14 },
    { wch: 13 },
    { wch: 13 },
    { wch: 13 },
    { wch: 22 },
    { wch: 10 },
    { wch: 12 },
    { wch: 13 },
    { wch: 11 },
    { wch: 10 },
    { wch: 8 },
    { wch: 12 },
    { wch: 11 },
    { wch: 52 },
  ];
  XLSX.utils.book_append_sheet(wb, wsQuestions, 'Question Analytics');

  // Sheet 4: Detailed Question-Wise Justifications
  const detailRows: Array<Record<string, string | number>> = [];
  for (const s of scripts) {
    for (const qa of s.questionAssessments) {
      const choiceLabel =
        qa.choiceType === 'or' && qa.choiceGroup
          ? `OR (${qa.choiceGroup})`
          : qa.choiceType === 'and' && qa.choiceGroup
          ? `AND (${qa.choiceGroup})`
          : 'Compulsory';
      const pendingManual = isAnswerFlaggedForManualCheck(qa);
      const manualCheckLabel = qa.manualCheckResolved
        ? 'Verified'
        : pendingManual
        ? 'Pending Manual Check'
        : 'Not Required';
      detailRows.push({
        'Roll Number': s.rollNumber,
        'Student Name': s.studentName,
        Question: qa.questionNumber,
        Type: (qa.questionType || 'subjective').toUpperCase().replace('_', ' '),
        Choice: choiceLabel,
        'Counted in Total': qa.countsTowardTotal === false ? 'No' : 'Yes',
        'Selected Option': qa.selectedOption || '—',
        'Correct Option': qa.correctOption || '—',
        'Negative Applied': qa.negativeMarksApplied || 0,
        'Page Ref': qa.pageRef || '—',
        'Awarded Marks': qa.awardedMarks,
        'AI Initial Marks': qa.aiAwardedMarks,
        'Max Marks': qa.maxMarks,
        Status: qa.status.toUpperCase(),
        'Confidence (%)': qa.confidence,
        'Confidence Level': confidenceLevelLabel(qa.confidence).toUpperCase(),
        'Manual Check': manualCheckLabel,
        'Why Marks Were Given (Justification)': qa.reasoning,
        'Math Verification': qa.mathStepsNotes || '',
        'Diagram Evaluation': qa.diagramNotes || '',
        'Steps Checked': qa.stepEvaluations?.length || 0,
        'Working Errors Pinpointed': (qa.stepEvaluations || [])
          .filter((st) => st.status === 'error' || st.status === 'missing')
          .map(
            (st) =>
              `${st.lineRef || `Step ${st.stepNumber}`} (P${st.pageNumber}): ${
                st.errorType || st.status
              }${st.correction ? ` -> Expected: ${st.correction}` : st.note ? ` — ${st.note}` : ''}`
          )
          .join(' | '),
        'Key Points Matched': qa.keyPointsMatched.join('; '),
        'Key Points Missed': qa.keyPointsMissed.join('; '),
        'Faculty Override Reason': qa.facultyOverrideReason || '',
        'Transcribed Handwritten Answer': qa.ocrAnswer,
      });
    }
  }
  const wsDetails = XLSX.utils.json_to_sheet(detailRows);
  wsDetails['!cols'] = [
    { wch: 14 },
    { wch: 22 },
    { wch: 10 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 10 },
    { wch: 13 },
    { wch: 14 },
    { wch: 10 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 56 },
    { wch: 36 },
    { wch: 36 },
    { wch: 13 },
    { wch: 48 },
    { wch: 36 },
    { wch: 36 },
    { wch: 32 },
    { wch: 56 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetails, 'Detailed Justifications');

  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `MarkLedger_${safeFileName(exam.courseCode)}_${safeFileName(exam.title)}_${dateStamp}.xlsx`);
}

export function exportSingleStudentExcel(
  exam: Exam,
  script: StudentScript
): void {
  const wb = XLSX.utils.book_new();
  const overview = [
    { Field: 'Exam', Value: `${exam.courseCode} — ${exam.title}` },
    { Field: 'Student Name', Value: script.studentName },
    { Field: 'Roll Number', Value: script.rollNumber },
    { Field: 'Section', Value: script.section || '—' },
    { Field: 'Total Awarded', Value: script.totalAwarded },
    { Field: 'Max Marks', Value: script.maxMarks },
    { Field: 'Percentage (%)', Value: script.percentage },
    { Field: 'Grade', Value: script.gradeBand },
    { Field: 'Status', Value: scriptStatusLabel(script.status) },
    { Field: 'OCR Confidence (%)', Value: script.ocrConfidence },
    { Field: 'Reviewed By', Value: script.reviewedBy || '—' },
    { Field: 'Strengths', Value: script.strengths.join('; ') },
    { Field: 'Areas To Improve', Value: script.areasToImprove.join('; ') },
    { Field: 'Overall Feedback', Value: script.overallFeedback },
  ];
  const wsOverview = XLSX.utils.json_to_sheet(overview);
  wsOverview['!cols'] = [{ wch: 22 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, wsOverview, 'Student Summary');

  const qDetails = script.questionAssessments.map((qa) => {
    const choiceLabel =
      qa.choiceType === 'or' && qa.choiceGroup
        ? `OR (${qa.choiceGroup})`
        : qa.choiceType === 'and' && qa.choiceGroup
        ? `AND (${qa.choiceGroup})`
        : 'Compulsory';
    const manualCheckLabel = qa.manualCheckResolved
      ? 'Verified'
      : isAnswerFlaggedForManualCheck(qa)
      ? 'Pending Manual Check'
      : 'Not Required';
    return {
      Question: qa.questionNumber,
      Type: (qa.questionType || 'subjective').toUpperCase().replace('_', ' '),
      Choice: choiceLabel,
      'Counted in Total': qa.countsTowardTotal === false ? 'No' : 'Yes',
      'Selected Option': qa.selectedOption || '—',
      'Correct Option': qa.correctOption || '—',
      'Negative Applied': qa.negativeMarksApplied || 0,
      Page: qa.pageRef || '—',
      Awarded: qa.awardedMarks,
      Max: qa.maxMarks,
      'AI Marks': qa.aiAwardedMarks,
      Status: qa.status.toUpperCase(),
      'Confidence (%)': qa.confidence,
      'Confidence Level': confidenceLevelLabel(qa.confidence).toUpperCase(),
      'Manual Check': manualCheckLabel,
      'Justification (Why Marks Given)': qa.reasoning,
      'Math Verification': qa.mathStepsNotes || '',
      'Diagram Evaluation': qa.diagramNotes || '',
      'Steps Checked': qa.stepEvaluations?.length || 0,
      'Working Errors': (qa.stepEvaluations || [])
        .filter((st) => st.status === 'error' || st.status === 'missing')
        .map(
          (st) =>
            `${st.lineRef || `Step ${st.stepNumber}`} (P${st.pageNumber}): ${
              st.errorType || st.status
            }${st.correction ? ` -> ${st.correction}` : st.note ? ` — ${st.note}` : ''}`
        )
        .join(' | '),
      'Matched Points': qa.keyPointsMatched.join('; '),
      'Missed Points': qa.keyPointsMissed.join('; '),
      'Faculty Remark': qa.facultyOverrideReason || '',
      'OCR Answer': qa.ocrAnswer,
    };
  });
  const wsQ = XLSX.utils.json_to_sheet(qDetails);
  wsQ['!cols'] = [
    { wch: 10 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 10 },
    { wch: 9 },
    { wch: 8 },
    { wch: 9 },
    { wch: 12 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 56 },
    { wch: 36 },
    { wch: 36 },
    { wch: 13 },
    { wch: 48 },
    { wch: 32 },
    { wch: 32 },
    { wch: 28 },
    { wch: 52 },
  ];
  XLSX.utils.book_append_sheet(wb, wsQ, 'Question Breakdown');

  XLSX.writeFile(
    wb,
    `MarkLedger_${safeFileName(script.rollNumber)}_${safeFileName(exam.courseCode)}.xlsx`
  );
}
