import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  BookMarked,
  CheckCircle2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Exam,
  QuestionBankItem,
  QuestionType,
  RubricCriterion,
  StaffUser,
} from '../types';
import {
  createQuestionBankItem,
  deleteQuestionBankItem,
  listQuestionBank,
  updateQuestionBankItem,
} from '../lib/firestoreApi';

interface QuestionBankViewProps {
  user: StaffUser;
  selectedExam: Exam | null;
  onImportToExam: (item: QuestionBankItem) => Promise<void>;
}

const EMPTY_FORM = {
  title: '',
  courseTag: '',
  questionType: 'subjective' as QuestionType,
  topic: '',
  maxMarks: 10,
  negativeMarks: 0,
  prompt: '',
  caseContext: '',
  mcqOptionsText: '',
  correctOption: '',
  modelAnswer: '',
  keywordsText: '',
  rubricCriteria: [{ criterion: 'Core Concept & Accuracy', marks: 10, description: '' }] as RubricCriterion[],
};

export const QuestionBankView: React.FC<QuestionBankViewProps> = ({
  user,
  selectedExam,
  onImportToExam,
}) => {
  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | QuestionType>('all');
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadBank = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listQuestionBank();
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load question bank.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBank();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (typeFilter !== 'all' && it.questionType !== typeFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.courseTag.toLowerCase().includes(q) ||
        it.topic.toLowerCase().includes(q) ||
        it.prompt.toLowerCase().includes(q)
      );
    });
  }, [items, search, typeFilter]);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      courseTag: selectedExam?.courseCode || '',
      rubricCriteria: [{ criterion: 'Core Concept & Accuracy', marks: 10, description: '' }],
    });
    setShowEditor(true);
    setError('');
  };

  const openEdit = (it: QuestionBankItem) => {
    setEditingId(it.id);
    setForm({
      title: it.title,
      courseTag: it.courseTag,
      questionType: it.questionType,
      topic: it.topic,
      maxMarks: it.maxMarks,
      negativeMarks: Number(it.negativeMarks) || 0,
      prompt: it.prompt,
      caseContext: it.caseContext || '',
      mcqOptionsText: (it.mcqOptions || []).join('\n'),
      correctOption: it.correctOption || '',
      modelAnswer: it.modelAnswer,
      keywordsText: (it.keywords || []).join(', '),
      rubricCriteria:
        it.rubricCriteria?.length > 0
          ? it.rubricCriteria.map((c) => ({ ...c }))
          : [{ criterion: 'Core Concept', marks: it.maxMarks, description: '' }],
    });
    setShowEditor(true);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('Template title is required.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    const payload = {
      title: form.title.trim(),
      courseTag: form.courseTag.trim().toUpperCase(),
      questionType: form.questionType,
      topic: form.topic.trim() || 'General',
      maxMarks: Math.max(0.25, Number(form.maxMarks) || 1),
      negativeMarks: Math.max(0, Number(form.negativeMarks) || 0),
      prompt: form.prompt.trim(),
      caseContext: form.caseContext.trim(),
      mcqOptions: form.mcqOptionsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      correctOption: form.correctOption.trim().toUpperCase(),
      modelAnswer: form.modelAnswer.trim(),
      keywords: form.keywordsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      rubricCriteria: form.rubricCriteria.filter((c) => c.criterion.trim()),
    };

    try {
      if (editingId) {
        await updateQuestionBankItem(editingId, payload);
        setNotice(`Updated template "${payload.title}".`);
      } else {
        await createQuestionBankItem({
          ...payload,
          createdBy: user.uid,
          createdByName: user.displayName,
        });
        setNotice(`Saved "${payload.title}" to the question bank.`);
      }
      setShowEditor(false);
      await loadBank();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (it: QuestionBankItem) => {
    if (!confirm(`Delete template "${it.title}" from the Question Bank?`)) return;
    setError('');
    try {
      await deleteQuestionBankItem(it.id);
      setItems((prev) => prev.filter((x) => x.id !== it.id));
      setNotice(`Deleted "${it.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete template.');
    }
  };

  const handleImport = async (it: QuestionBankItem) => {
    if (!selectedExam) return;
    setImportingId(it.id);
    setError('');
    setNotice('');
    try {
      await onImportToExam(it);
      setNotice(`Added "${it.title}" into ${selectedExam.courseCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import template.');
    } finally {
      setImportingId(null);
    }
  };

  const canModify = (it: QuestionBankItem) =>
    user.role === 'admin' || it.createdBy === user.uid;
  const canImport =
    Boolean(selectedExam) && (selectedExam!.status !== 'finalized' || user.role === 'admin');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Question Bank & Rubrics
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Save reusable MCQs, case studies, model answers, and step-marking rubrics across terms.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Template
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'all', label: 'All Types' },
              { id: 'subjective', label: 'Subjective' },
              { id: 'mcq', label: 'MCQ' },
              { id: 'case_study', label: 'Case Study' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setTypeFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                typeFilter === f.id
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
            placeholder="Search title, course tag, topic..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
          />
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Loading question bank templates...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <BookMarked className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {items.length === 0 ? 'No saved templates yet' : 'No matching templates'}
          </h2>
          <p className="text-sm text-slate-500 mt-1 mb-5 max-w-md mx-auto">
            {items.length === 0
              ? 'Create reusable questions here or click "Save to Bank" inside any Paper & Answer Key editor.'
              : 'Clear your search or question-type filter to see all saved templates.'}
          </p>
          {items.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Create First Template
            </button>
          )}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {filtered.map((it) => (
            <div
              key={it.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">{it.title}</h3>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono">
                      {it.courseTag || 'GENERAL'} · {it.questionType.replace('_', ' ').toUpperCase()} ·{' '}
                      {it.maxMarks} marks
                      {it.topic ? ` · ${it.topic}` : ''}
                    </div>
                  </div>
                  {canModify(it) && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(it)}
                        className="p-1.5 text-slate-400 hover:text-slate-800 rounded cursor-pointer"
                        aria-label={`Edit ${it.title}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(it)}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        aria-label={`Delete ${it.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {it.prompt && (
                  <p className="text-xs text-slate-700 leading-relaxed line-clamp-3">{it.prompt}</p>
                )}

                {it.questionType === 'mcq' && it.correctOption && (
                  <div className="text-[11px] font-mono text-emerald-700">
                    Correct Option: ({it.correctOption})
                    {it.negativeMarks ? ` · -${it.negativeMarks} negative` : ''}
                  </div>
                )}

                {it.modelAnswer && (
                  <div className="bg-[#F7F8FA] border border-slate-100 rounded-lg px-3 py-2 text-[11px] text-slate-600 line-clamp-2">
                    <span className="font-semibold text-slate-700">Model Key:</span>{' '}
                    {it.modelAnswer}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <span className="text-[11px] text-slate-400">
                  {it.rubricCriteria?.length || 0} rubric criteria · By {it.createdByName}
                </span>
                {canImport ? (
                  <button
                    type="button"
                    disabled={importingId === it.id}
                    onClick={() => void handleImport(it)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    {importingId === it.id ? 'Adding...' : `Import to ${selectedExam!.courseCode}`}
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400">Select unlocked exam to import</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showEditor && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-xl font-bold text-slate-900">
                {editingId ? 'Edit Question Template' : 'New Question Template'}
              </h2>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Template Title
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    placeholder="e.g. Dijkstra Shortest Path Complexity"
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Course Tag
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="CS204"
                    value={form.courseTag}
                    onChange={(e) => setForm((f) => ({ ...f, courseTag: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                  <select
                    value={form.questionType}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, questionType: e.target.value as QuestionType }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="subjective">Subjective</option>
                    <option value="mcq">MCQ</option>
                    <option value="case_study">Case Study</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Max Marks</label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    max="200"
                    value={form.maxMarks}
                    onChange={(e) => setForm((f) => ({ ...f, maxMarks: Number(e.target.value) }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Topic</label>
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="Graph Algorithms"
                    value={form.topic}
                    onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Question Prompt
                </label>
                <textarea
                  rows={2}
                  maxLength={2500}
                  value={form.prompt}
                  onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              {form.questionType === 'case_study' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Case Study Passage / Context
                  </label>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={form.caseContext}
                    onChange={(e) => setForm((f) => ({ ...f, caseContext: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              )}

              {form.questionType === 'mcq' && (
                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      MCQ Options (one per line)
                    </label>
                    <textarea
                      rows={3}
                      placeholder={'A) O(V^2)\nB) O(E log V)\nC) O(V + E)'}
                      value={form.mcqOptionsText}
                      onChange={(e) => setForm((f) => ({ ...f, mcqOptionsText: e.target.value }))}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="space-y-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Correct Option
                      </label>
                      <input
                        type="text"
                        placeholder="B"
                        maxLength={40}
                        value={form.correctOption}
                        onChange={(e) => setForm((f) => ({ ...f, correctOption: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Negative Marks
                      </label>
                      <input
                        type="number"
                        step="0.25"
                        min="0"
                        max="50"
                        value={form.negativeMarks}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, negativeMarks: Number(e.target.value) }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Official Model Answer / Key
                </label>
                <textarea
                  rows={3}
                  maxLength={5000}
                  value={form.modelAnswer}
                  onChange={(e) => setForm((f) => ({ ...f, modelAnswer: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Key Concepts / Keywords (comma-separated)
                </label>
                <input
                  type="text"
                  value={form.keywordsText}
                  onChange={(e) => setForm((f) => ({ ...f, keywordsText: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">Rubric Criteria</label>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        rubricCriteria: [
                          ...f.rubricCriteria,
                          { criterion: '', marks: 1, description: '' },
                        ],
                      }))
                    }
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    + Add Criterion
                  </button>
                </div>
                {form.rubricCriteria.map((c, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      placeholder="Criterion"
                      value={c.criterion}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          rubricCriteria: f.rubricCriteria.map((x, j) =>
                            j === idx ? { ...x, criterion: e.target.value } : x
                          ),
                        }))
                      }
                      className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                    />
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={c.marks}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          rubricCriteria: f.rubricCriteria.map((x, j) =>
                            j === idx ? { ...x, marks: Number(e.target.value) } : x
                          ),
                        }))
                      }
                      className="col-span-2 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    <input
                      type="text"
                      placeholder="Description"
                      value={c.description}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          rubricCriteria: f.rubricCriteria.map((x, j) =>
                            j === idx ? { ...x, description: e.target.value } : x
                          ),
                        }))
                      }
                      className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          rubricCriteria: f.rubricCriteria.filter((_, j) => j !== idx),
                        }))
                      }
                      className="col-span-1 p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {error && <p className="text-xs text-red-700">{error}</p>}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
