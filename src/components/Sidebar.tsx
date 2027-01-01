import React, { useState } from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileUp,
  KeyRound,
  LayoutGrid,
  LogOut,
  Users,
  X,
} from 'lucide-react';
import { Exam, roleLabel, StaffUser } from '../types';
import {
  formatAuthError,
  formatLoginIdentifier,
  hasPasswordProviderLinked,
  linkOrUpdateOwnPassword,
} from '../lib/usernameAuth';

export type NavTab = 'exams' | 'setup' | 'bank' | 'batch' | 'results' | 'analytics' | 'admin';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: StaffUser;
  selectedExam: Exam | null;
  manualCheckCount?: number;
  onSignOut: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  user,
  selectedExam,
  manualCheckCount = 0,
  onSignOut,
}) => {
  const [showPwModal, setShowPwModal] = useState(false);
  const [pwValue, setPwValue] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [showPwText, setShowPwText] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwNotice, setPwNotice] = useState('');
  const passwordAlreadyLinked = hasPasswordProviderLinked();

  const openPwModal = () => {
    setPwValue('');
    setPwConfirm('');
    setPwError('');
    setPwNotice('');
    setShowPwModal(true);
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    setPwNotice('');
    if (pwValue.length < 6) {
      setPwError('Password must be at least 6 characters long.');
      return;
    }
    if (pwValue !== pwConfirm) {
      setPwError('Passwords do not match.');
      return;
    }
    setPwSaving(true);
    try {
      const result = await linkOrUpdateOwnPassword(pwValue);
      setPwNotice(
        result === 'linked'
          ? `Password set! You can now sign in with ${formatLoginIdentifier(user.email)} and this password (or continue using Google).`
          : 'Password updated successfully.'
      );
      setPwValue('');
      setPwConfirm('');
    } catch (err) {
      setPwError(formatAuthError(err));
    } finally {
      setPwSaving(false);
    }
  };

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    requiresExam?: boolean;
    adminOnly?: boolean;
  }> = [
    { id: 'exams', label: 'All Exams', icon: LayoutGrid },
    { id: 'setup', label: 'Paper & Answer Key', icon: BookOpen },
    { id: 'bank', label: 'Question Bank', icon: BookMarked },
    { id: 'batch', label: 'Upload Copies', icon: FileUp, requiresExam: true },
    { id: 'results', label: 'Review Results', icon: ClipboardCheck, requiresExam: true },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, requiresExam: true },
    { id: 'admin', label: 'Team & Roles', icon: Users, adminOnly: true },
  ];

  const visibleItems = navItems.filter((item) => {
    if (item.adminOnly && user.role !== 'admin') return false;
    return true;
  });

  return (
    <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between min-h-screen sticky top-0 h-screen">
      <div className="p-5">
        <div className="flex items-center justify-between mb-6 px-2">
          <button
            onClick={() => onSelectTab('exams')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap cursor-pointer"
          >
            MarkLedger
          </button>
        </div>

        {selectedExam && (
          <div className="mb-5 px-3 py-2.5 bg-[#F7F8FA] border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">Active Exam</div>
            <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
              {selectedExam.title}
            </div>
            <div className="text-xs font-mono text-slate-500 mt-0.5 truncate">
              {selectedExam.courseCode} · {selectedExam.totalMarks} marks
            </div>
          </div>
        )}

        <nav className="space-y-1">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const disabled = Boolean(item.requiresExam && !selectedExam);
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => !disabled && onSelectTab(item.id)}
                disabled={disabled}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : disabled
                    ? 'text-slate-300 cursor-not-allowed'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate flex-1 text-left">{item.label}</span>
                {item.id === 'results' && manualCheckCount > 0 && (
                  <span
                    className={`font-mono text-[11px] tabular-nums shrink-0 ${
                      active ? 'text-amber-300' : 'text-amber-700'
                    }`}
                  >
                    {manualCheckCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-200">
        <div className="px-2 mb-3">
          <div className="text-sm font-semibold text-slate-900 truncate">{user.displayName}</div>
          <div className="text-xs text-slate-500 truncate mt-0.5">
            {roleLabel(user.role)}
            {user.department ? ` · ${user.department}` : ''}
          </div>
        </div>
        <div className="space-y-1">
          <button
            type="button"
            onClick={openPwModal}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            {passwordAlreadyLinked ? 'Change Password' : 'Set Password'}
          </button>
          <button
            onClick={onSignOut}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            Sign Out
          </button>
        </div>
      </div>

      {showPwModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {passwordAlreadyLinked ? 'Change Password' : 'Set Account Password'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Account: <span className="font-mono text-slate-700">{formatLoginIdentifier(user.email)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPwModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close password modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {passwordAlreadyLinked
                ? 'Update the password used for email/username sign-in.'
                : 'Attach a password directly to your existing account so you can sign in with your email & password in addition to Google Sign-In.'}
            </p>

            <form onSubmit={handleSavePassword} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showPwText ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={pwValue}
                    onChange={(e) => setPwValue(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-3 pr-9 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwText((v) => !v)}
                    aria-label={showPwText ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPwText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confirm Password
                </label>
                <input
                  type={showPwText ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={pwConfirm}
                  onChange={(e) => setPwConfirm(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              {pwError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 leading-relaxed">
                  {pwError}
                </div>
              )}
              {pwNotice && (
                <div className="flex items-start gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pwNotice}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPwModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {pwSaving ? 'Saving...' : passwordAlreadyLinked ? 'Update Password' : 'Save Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </aside>
  );
};
