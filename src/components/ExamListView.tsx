import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Exam, examStatusLabel, StaffUser } from '../types';

const EMPTY_IMG_PATH = '/src/assets/images/empty_state_scripts_1798779395225.jpg';

interface ExamListViewProps {
  exams: Exam[];
  loading: boolean;
  user: StaffUser;
  onSelectExam: (exam: Exam, targetTab?: 'setup' | 'batch' | 'results' | 'analytics') => void;
  onCreateExam: (input: {
    title: string;
    courseCode: string;
    department: string;
    term: string;
    examDate: string;
    totalMarks: number;
    passingMarks: number;
    instructions: string;
    assignedFacultyEmails?: string[];
  }) => Promise<void>;
  onDeleteExam: (examId: string) => Promise<void>;
}

export const ExamListView: React.FC<ExamListViewProps> = ({
  exams,
  loading,
  user,
  onSelectExam,
  onCreateExam,
  onDeleteExam,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Exam['status']>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const [title, setTitle] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [department, setDepartment] = useState(user.department || '');
  const [term, setTerm] = useState('Semester 1 · 2026');
  const [examDate, setExamDate] = useState(new Date().toISOString().slice(0, 10));
  const [totalMarks, setTotalMarks] = useState(100);
  const [passingMarks, setPassingMarks] = useState(40);
  const [instructions, setInstructions] = useState('');
  const [assignedFacultyText, setAssignedFacultyText] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return exams.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.courseCode.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.term.toLowerCase().includes(q)
      );
    });
  }, [exams, search, statusFilter]);

  const totals = useMemo(() => {
    const scripts = exams.reduce((sum, e) => sum + e.scriptsCount, 0);
    const graded = exams.reduce((sum, e) => sum + e.gradedCount, 0);
    const approved = exams.reduce((sum, e) => sum + e.approvedCount, 0);
    const finalized = exams.filter((e) => e.status === 'finalized').length;
    return { scripts, graded, approved, pendingReview: Math.max(0, graded - approved), finalized };
  }, [exams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!title.trim() || !courseCode.trim()) {
      setFormError('Exam title and course code are required.');
      return;
    }
    setSubmitting(true);
    try {
      const parsedEmails = assignedFacultyText
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.includes('@'));
      if (user.role === 'faculty' && user.email && !parsedEmails.includes(user.email.toLowerCase())) {
        parsedEmails.push(user.email.toLowerCase());
      }
      await onCreateExam({
        title: title.trim(),
        courseCode: courseCode.trim().toUpperCase(),
        department: department.trim(),
        term: term.trim(),
        examDate,
        totalMarks: Number(totalMarks) || 100,
        passingMarks: Number(passingMarks) || 40,
        instructions: instructions.trim(),
        assignedFacultyEmails: parsedEmails,
      });
      setTitle('');
      setCourseCode('');
      setInstructions('');
      setAssignedFacultyText('');
      setShowCreate(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create exam.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Examinations
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Create exams, attach question papers and answer keys, and track batch script grading.
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Exam
        </button>
      </div>

      {/* Full-width 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Total Exams</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {exams.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">{totals.finalized} finalized</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Scripts Uploaded</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {totals.scripts}
          </div>
          <div className="text-xs text-slate-500 mt-1">{totals.graded} OCR graded</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Pending Faculty Review</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {totals.pendingReview}
          </div>
          <div className="text-xs text-slate-500 mt-1">Awaiting sign-off</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Approved Evaluations</div>
          <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {totals.approved}
          </div>
          <div className="text-xs text-slate-500 mt-1">Ready for Excel export</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'draft', label: 'Draft' },
              { id: 'ready', label: 'Key Ready' },
              { id: 'in_review', label: 'In Review' },
              { id: 'finalized', label: 'Finalized' },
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

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search course code or title..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
          />
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {[1, 2, 3].map((i) => (
            <div key={i} className="p-5 flex items-center justify-between animate-pulse">
              <div className="space-y-2 w-1/2">
                <div className="h-4 bg-slate-200 rounded w-2/3" />
                <div className="h-3 bg-slate-100 rounded w-1/2" />
              </div>
              <div className="h-4 bg-slate-100 rounded w-24" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid md:grid-cols-12 items-stretch">
          <div className="md:col-span-5 bg-slate-100 min-h-[220px]">
            {!imgFailed ? (
              <img
                src={EMPTY_IMG_PATH}
                alt="Organized stack of examination answer sheets"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
                <FileText className="w-10 h-10" />
              </div>
            )}
          </div>
          <div className="md:col-span-7 p-8 sm:p-10 flex flex-col justify-center">
            <h2 className="font-display text-xl font-semibold text-slate-900">
              {exams.length === 0 ? 'Create your first examination' : 'No matching exams'}
            </h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed max-w-md">
              {exams.length === 0
                ? 'Start by setting up an exam record. Next, upload the question paper and faculty answer key so scanned student PDFs can be graded question by question.'
                : 'Try clearing your search or status filter to view all scheduled examinations.'}
            </p>
            <div className="mt-6">
              {exams.length === 0 ? (
                <button
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Create First Exam
                </button>
              ) : (
                <button
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-5">Examination</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Questions</th>
                <th className="py-3 px-4 text-right">Max Marks</th>
                <th className="py-3 px-4 text-right">Scripts</th>
                <th className="py-3 px-4 text-right">Avg Score</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((exam) => (
                <tr
                  key={exam.id}
                  onClick={() =>
                    onSelectExam(
                      exam,
                      exam.questionsCount === 0
                        ? 'setup'
                        : exam.scriptsCount === 0
                        ? 'batch'
                        : 'results'
                    )
                  }
                  className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                >
                  <td className="py-3.5 px-5">
                    <div className="font-semibold text-slate-900">{exam.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">{exam.courseCode}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{exam.term}</span>
                      {exam.department ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{exam.department}</span>
                        </>
                      ) : null}
                      {(exam.assignedFacultyEmails?.length || 0) > 0 && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>
                            {exam.assignedFacultyEmails!.length} faculty assigned
                          </span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                        exam.status === 'finalized'
                          ? 'text-emerald-700'
                          : exam.status === 'in_review' || exam.status === 'grading'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {exam.status === 'finalized' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      {examStatusLabel(exam.status)}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {exam.questionsCount}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {exam.totalMarks}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {exam.gradedCount}/{exam.scriptsCount}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                    {exam.gradedCount > 0 ? `${exam.averageScore}` : '—'}
                  </td>
                  <td className="py-3.5 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {user.role === 'admin' && (
                        <button
                          type="button"
                          aria-label={`Delete ${exam.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (confirm(`Delete "${exam.title}" record?`)) {
                              void onDeleteExam(exam.id);
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                        Open
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Exam Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-xl font-bold text-slate-900">Create New Exam</h2>
              <button
                onClick={() => setShowCreate(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Exam Title
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Data Structures Mid-Term"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={160}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Course Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="CS204"
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    maxLength={32}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    placeholder="Computer Science"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    maxLength={120}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Term</label>
                  <input
                    type="text"
                    required
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                    maxLength={60}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exam Date</label>
                  <input
                    type="date"
                    value={examDate}
                    onChange={(e) => setExamDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Total Marks
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={totalMarks}
                    onChange={(e) => setTotalMarks(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Passing Marks
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={passingMarks}
                    onChange={(e) => setPassingMarks(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Faculty Grading Instructions (Optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  placeholder="e.g. Award step marks for correct formulas even if final arithmetic differs. Accept equivalent diagrams."
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assigned Faculty Emails (Optional, comma-separated)
                </label>
                <input
                  type="text"
                  placeholder="e.g. prof.sharma@college.edu, dr.lee@college.edu"
                  value={assignedFacultyText}
                  onChange={(e) => setAssignedFacultyText(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Faculty members only see papers they created or are assigned to here.
                </p>
              </div>

              {formError && <p className="text-xs text-red-700">{formError}</p>}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Creating...' : 'Create & Upload Key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
