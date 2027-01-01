import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Printer,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { PortalResult } from '../types';
import { lookupPortalResult } from '../lib/firestoreApi';
import { normalizeCourseCode, normalizeEnrollmentNo, normalizePortalPin } from '../lib/portalUtils';

interface StudentPortalViewProps {
  initialCourseCode?: string;
  initialEnrollmentNo?: string;
  onBackToStaff: () => void;
}

export const StudentPortalView: React.FC<StudentPortalViewProps> = ({
  initialCourseCode = '',
  initialEnrollmentNo = '',
  onBackToStaff,
}) => {
  const [courseCode, setCourseCode] = useState(initialCourseCode);
  const [enrollmentNo, setEnrollmentNo] = useState(initialEnrollmentNo);
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PortalResult | null>(null);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const code = normalizeCourseCode(courseCode);
    const enr = normalizeEnrollmentNo(enrollmentNo);
    const cleanPin = normalizePortalPin(pin);
    if (!code || !enr || cleanPin.length < 4) {
      setError('Enter your course code, enrollment number, and access PIN.');
      return;
    }

    setLoading(true);
    try {
      const found = await lookupPortalResult(code, enr, cleanPin);
      if (!found) {
        setResult(null);
        setError(
          'No published scorecard matched those details. Check your course code, enrollment number, and 6-character PIN.'
        );
      } else {
        setResult(found);
      }
    } catch {
      setError('Unable to look up results right now. Please verify your details and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 print:hidden">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              MarkLedger
            </span>
            <span className="text-xs text-slate-400">· Student Result Portal</span>
          </div>
          <button
            type="button"
            onClick={onBackToStaff}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Staff Sign In
          </button>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-6 py-10 max-w-4xl mx-auto w-full space-y-6">
        {!result ? (
          <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2.5 mb-4">
              <KeyRound className="w-5 h-5 text-blue-700 shrink-0" />
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                Check Your Marked Result
              </h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              No account needed. Enter your course code, enrollment number, and the result PIN
              shared by your faculty or exam team to view your approved scorecard and feedback.
            </p>

            <form onSubmit={handleLookup} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Course / Exam Code
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. CS204"
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                  maxLength={32}
                  className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Enrollment Number
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. EN2026041"
                  value={enrollmentNo}
                  onChange={(e) => setEnrollmentNo(e.target.value.toUpperCase())}
                  maxLength={60}
                  className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Result Access PIN
                </label>
                <input
                  type="text"
                  required
                  placeholder="6-character PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.toUpperCase())}
                  maxLength={8}
                  className="w-full px-3 py-2.5 text-sm font-mono uppercase tracking-[0.2em] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              {error && (
                <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                {loading ? 'Looking up...' : 'View Scorecard'}
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Protected by one-way hashed lookup. Only approved results with a valid PIN can be
                accessed.
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setPin('');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Look up another result
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Scorecard
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-900 text-white p-6 sm:p-8">
                <p className="text-xs font-mono text-slate-400">
                  {result.courseCode}
                  {result.term ? ` · ${result.term}` : ''}
                  {result.examDate ? ` · ${result.examDate}` : ''}
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight mt-1">
                  {result.examTitle}
                </h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-4 text-sm text-slate-200">
                  <span className="font-semibold text-white">{result.studentName}</span>
                  <span className="font-mono text-xs text-slate-300">
                    Enrollment: {result.enrollmentNo}
                  </span>
                  {result.section && (
                    <span className="text-xs text-slate-300">Section {result.section}</span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Total Marks</div>
                  <div className="font-mono text-2xl font-bold text-blue-700 tabular-nums mt-1">
                    {result.totalAwarded}
                    <span className="text-slate-400 font-normal text-lg">/{result.maxMarks}</span>
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Percentage</div>
                  <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1">
                    {result.percentage.toFixed(1)}%
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Grade Band</div>
                  <div className="font-mono text-2xl font-bold text-slate-900 mt-1">
                    {result.gradeBand}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Outcome</div>
                  <div
                    className={`inline-flex items-center gap-1.5 text-lg font-bold mt-1.5 ${
                      result.passed ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {result.passed ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : (
                      <XCircle className="w-5 h-5" />
                    )}
                    {result.passed ? 'Pass' : 'Below Pass'}
                  </div>
                </div>
              </div>

              <div className="p-6 sm:p-8 space-y-6">
                {result.overallFeedback && (
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                      Examiner Feedback
                    </h2>
                    <p className="text-sm text-slate-700 leading-relaxed">
                      {result.overallFeedback}
                    </p>
                  </div>
                )}

                {((result.strengths?.length || 0) > 0 ||
                  (result.areasToImprove?.length || 0) > 0) && (
                  <div className="grid sm:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
                    {result.strengths?.length > 0 && (
                      <div>
                        <h3 className="text-xs font-semibold text-emerald-800 mb-2">Strengths</h3>
                        <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                          {result.strengths.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {result.areasToImprove?.length > 0 && (
                      <div>
                        <h3 className="text-xs font-semibold text-amber-800 mb-2">
                          Areas to Improve
                        </h3>
                        <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                          {result.areasToImprove.map((a, idx) => (
                            <li key={idx}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-4 border-t border-slate-100">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                    Question-Wise Evaluation
                  </h2>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                          <th className="py-2.5 px-4 w-24">Question</th>
                          <th className="py-2.5 px-3 text-right w-24">Marks</th>
                          <th className="py-2.5 px-4">Remarks & Working Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 align-top">
                        {result.questionSummaries.map((q, idx) => (
                          <tr
                            key={`${q.questionNumber}-${idx}`}
                            className={q.countsTowardTotal === false ? 'bg-slate-50/70 text-slate-500' : ''}
                          >
                            <td className="py-3 px-4">
                              <div className="font-mono font-semibold text-slate-900">
                                {q.questionNumber}
                              </div>
                              {q.pageRef && (
                                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                  {q.pageRef}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {q.awardedMarks} / {q.maxMarks}
                              {q.countsTowardTotal === false && (
                                <div className="text-[10px] font-normal text-slate-400">
                                  OR excluded
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-700 leading-relaxed space-y-1">
                              <div>{q.reasoning}</div>
                              {q.mathStepsNotes && (
                                <div className="text-[11px] text-slate-600">
                                  <span className="font-semibold text-slate-800">Math:</span>{' '}
                                  {q.mathStepsNotes}
                                </div>
                              )}
                              {q.diagramNotes && (
                                <div className="text-[11px] text-slate-600">
                                  <span className="font-semibold text-slate-800">Diagram:</span>{' '}
                                  {q.diagramNotes}
                                </div>
                              )}
                              {(q.stepErrorCount || 0) > 0 && (
                                <div className="text-[11px] text-red-700 font-medium">
                                  {q.stepErrorCount} working error
                                  {q.stepErrorCount === 1 ? '' : 's'} flagged on script
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-slate-500">
                  <span>Reviewed by: {result.reviewedBy || 'Faculty'}</span>
                  <span>Passing threshold: {result.passingMarks} marks</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
