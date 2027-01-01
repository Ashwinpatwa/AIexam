import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { Exam, ExamQuestion, StudentScript } from '../types';
import { exportExamReportExcel } from '../lib/excelExport';

interface AnalyticsViewProps {
  exam: Exam;
  questions: ExamQuestion[];
  scripts: StudentScript[];
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ exam, questions, scripts }) => {
  const graded = useMemo(
    () => scripts.filter((s) => ['graded', 'needs_review', 'approved'].includes(s.status)),
    [scripts]
  );

  const [selectedStudentId, setSelectedStudentId] = useState<string>(graded[0]?.id || '');

  const stats = useMemo(() => {
    const scores = graded.map((s) => s.totalAwarded).sort((a, b) => a - b);
    const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    const median =
      scores.length === 0
        ? 0
        : scores.length % 2 === 1
        ? scores[Math.floor(scores.length / 2)]
        : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2;
    const passCount = graded.filter((s) => s.totalAwarded >= exam.passingMarks).length;
    return {
      mean: Math.round(mean * 10) / 10,
      median: Math.round(median * 10) / 10,
      highest: scores.length ? scores[scores.length - 1] : 0,
      lowest: scores.length ? scores[0] : 0,
      passRate: graded.length ? Math.round((passCount / graded.length) * 100) : 0,
      passCount,
    };
  }, [graded, exam.passingMarks]);

  const distributionData = useMemo(() => {
    const buckets = [
      { range: '0-20%', min: 0, max: 20, count: 0 },
      { range: '21-40%', min: 20.01, max: 40, count: 0 },
      { range: '41-60%', min: 40.01, max: 60, count: 0 },
      { range: '61-80%', min: 60.01, max: 80, count: 0 },
      { range: '81-100%', min: 80.01, max: 100, count: 0 },
    ];
    for (const s of graded) {
      const b = buckets.find((bk) => s.percentage >= bk.min && s.percentage <= bk.max);
      if (b) b.count += 1;
    }
    return buckets;
  }, [graded]);

  const questionAnalytics = useMemo(() => {
    return questions.map((q) => {
      const items = graded
        .map((s) => s.questionAssessments.find((a) => a.questionId === q.id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const avg = items.length ? items.reduce((sum, a) => sum + a.awardedMarks, 0) / items.length : 0;
      const avgPct = q.maxMarks > 0 ? Math.round((avg / q.maxMarks) * 1000) / 10 : 0;
      return {
        id: q.id,
        questionNumber: q.questionNumber,
        topic: q.topic,
        maxMarks: q.maxMarks,
        avgMarks: Math.round(avg * 100) / 100,
        avgPct,
        fullCount: items.filter((a) => a.awardedMarks >= q.maxMarks).length,
        partialCount: items.filter((a) => a.awardedMarks > 0 && a.awardedMarks < q.maxMarks).length,
        zeroCount: items.filter((a) => a.awardedMarks === 0 && a.status !== 'unanswered').length,
        unansweredCount: items.filter((a) => a.status === 'unanswered').length,
        overriddenCount: items.filter((a) => a.awardedMarks !== a.aiAwardedMarks).length,
      };
    });
  }, [questions, graded]);

  const activeStudent =
    graded.find((s) => s.id === selectedStudentId) || graded[0] || null;

  const studentComparisonData = useMemo(() => {
    if (!activeStudent) return [];
    return questionAnalytics.map((qa) => {
      const sa = activeStudent.questionAssessments.find((a) => a.questionId === qa.id);
      const studentPct =
        sa && qa.maxMarks > 0 ? Math.round((sa.awardedMarks / qa.maxMarks) * 1000) / 10 : 0;
      return {
        question: qa.questionNumber,
        studentPct,
        classAvgPct: qa.avgPct,
      };
    });
  }, [activeStudent, questionAnalytics]);

  if (graded.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-mono text-slate-500">
            {exam.courseCode} · {exam.term}
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Exam & Student Analytics
          </h1>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          Analytics will appear once at least one handwritten script is graded.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-slate-500">
            {exam.courseCode} · {graded.length} graded script{graded.length === 1 ? '' : 's'}
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Exam & Student Analytics
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Score distribution, question-wise mastery, and individual student performance comparisons.
          </p>
        </div>
        <button
          onClick={() => exportExamReportExcel(exam, questions, scripts)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Export Excel Report
        </button>
      </div>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Mean Score</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {stats.mean}
            <span className="text-sm text-slate-400 font-normal"> / {exam.totalMarks}</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Cohort average</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Median Score</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {stats.median}
          </div>
          <div className="text-xs text-slate-500 mt-1">Midpoint performance</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Pass Rate</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {stats.passRate}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.passCount} of {graded.length} passed
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Score Range</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {stats.lowest}–{stats.highest}
          </div>
          <div className="text-xs text-slate-500 mt-1">Lowest to highest</div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-slate-900 mb-1">
            Score Distribution
          </h2>
          <p className="text-xs text-slate-500 mb-5">Number of students per percentage band</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={distributionData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="range" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="count" name="Students" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-slate-900 mb-1">
            Question-Wise Class Average (%)
          </h2>
          <p className="text-xs text-slate-500 mb-5">
            Identify difficult topics where students lost marks
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={questionAnalytics} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="questionNumber" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <ReferenceLine y={50} stroke="#B45309" strokeDasharray="4 4" />
                <Tooltip
                  formatter={(value: unknown) => [`${value}%`, 'Avg Score']}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="avgPct" name="Avg %" fill="#0F172A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Individual Student Drilldown */}
      {activeStudent && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Individual Student Analytics
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare question-wise mastery against the class average
              </p>
            </div>
            <select
              value={activeStudent.id}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
            >
              {graded.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.rollNumber} — {s.studentName} ({s.percentage}%)
                </option>
              ))}
            </select>
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={studentComparisonData}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="question" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip
                    formatter={(val: unknown) => `${val}%`}
                    contentStyle={{
                      borderRadius: 8,
                      border: '1px solid #E2E8F0',
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="studentPct"
                    name={activeStudent.studentName}
                    fill="#1D4ED8"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="classAvgPct"
                    name="Class Average"
                    fill="#94A3B8"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="lg:col-span-4 space-y-4">
              <div className="p-4 bg-[#F7F8FA] rounded-lg border border-slate-200">
                <div className="font-mono text-xl font-bold tabular-nums text-slate-900">
                  {activeStudent.totalAwarded} / {activeStudent.maxMarks}
                </div>
                <div className="text-xs font-mono text-slate-500 mt-0.5">
                  {activeStudent.percentage}% · Grade {activeStudent.gradeBand} · OCR{' '}
                  {activeStudent.ocrConfidence}%
                </div>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-emerald-800 mb-1">Key Strengths</h3>
                <ul className="text-xs text-slate-600 list-disc pl-4 space-y-1">
                  {activeStudent.strengths.length > 0 ? (
                    activeStudent.strengths.map((st, idx) => <li key={idx}>{st}</li>)
                  ) : (
                    <li>No strengths recorded.</li>
                  )}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-amber-800 mb-1">Areas to Improve</h3>
                <ul className="text-xs text-slate-600 list-disc pl-4 space-y-1">
                  {activeStudent.areasToImprove.length > 0 ? (
                    activeStudent.areasToImprove.map((st, idx) => <li key={idx}>{st}</li>)
                  ) : (
                    <li>No improvement areas recorded.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Question-Wise Breakdown Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Question-Wise Mastery Breakdown
          </h2>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-3 px-5">Question</th>
              <th className="py-3 px-4">Topic</th>
              <th className="py-3 px-4 text-right">Max</th>
              <th className="py-3 px-4 text-right">Avg Marks</th>
              <th className="py-3 px-4 text-right">Avg %</th>
              <th className="py-3 px-4 text-right">Full</th>
              <th className="py-3 px-4 text-right">Partial</th>
              <th className="py-3 px-4 text-right">Zero</th>
              <th className="py-3 px-4 text-right">Unans.</th>
              <th className="py-3 px-5 text-right">Overrides</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {questionAnalytics.map((qa) => (
              <tr key={qa.id}>
                <td className="py-3 px-5 font-mono font-semibold text-slate-900">
                  {qa.questionNumber}
                </td>
                <td className="py-3 px-4 text-slate-600">{qa.topic}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">{qa.maxMarks}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                  {qa.avgMarks}
                </td>
                <td
                  className={`py-3 px-4 text-right font-mono tabular-nums font-medium ${
                    qa.avgPct < 50 ? 'text-red-700' : qa.avgPct >= 75 ? 'text-emerald-700' : 'text-slate-700'
                  }`}
                >
                  {qa.avgPct}%
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                  {qa.fullCount}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                  {qa.partialCount}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">
                  {qa.zeroCount}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                  {qa.unansweredCount}
                </td>
                <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600">
                  {qa.overriddenCount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
