import React, { useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { ArrowRight, CheckCircle2, Clock, Eye, EyeOff, LogOut, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { RequestedRole, StaffUser } from '../types';
import { updateOwnProfileRequest } from '../lib/firestoreApi';
import {
  formatAuthError,
  formatLoginIdentifier,
  registerWithUsernamePassword,
  signInWithUsernamePassword,
} from '../lib/usernameAuth';

const HERO_IMG_PATH = '/src/assets/images/auth_hero_exam_desk_1798779395257.jpg';

interface AuthGateProps {
  firebaseUser: { uid: string; email: string | null; displayName: string | null } | null;
  staffUser: StaffUser | null;
  loading: boolean;
  onProfileUpdated: (updated: Partial<StaffUser>) => void;
  onOpenStudentPortal: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  firebaseUser,
  staffUser,
  loading,
  onProfileUpdated,
  onOpenStudentPortal,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  // Username & password auth state
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);

  // Pending access request state
  const [displayName, setDisplayName] = useState(staffUser?.displayName || '');
  const [department, setDepartment] = useState(staffUser?.department || '');
  const [requestedRole, setRequestedRole] = useState<RequestedRole>(
    staffUser?.requestedRole && staffUser.requestedRole !== 'none'
      ? staffUser.requestedRole
      : 'faculty'
  );
  const [savingReq, setSavingReq] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);

  const handleGoogleSignIn = async () => {
    setError('');
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setError('Sign-in could not be completed. Please allow popups and try again.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPwLoading(true);
    try {
      if (authMode === 'signin') {
        await signInWithUsernamePassword(username, password);
      } else {
        await registerWithUsernamePassword({
          usernameOrEmail: username,
          password,
          displayName: regName,
        });
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setPwLoading(false);
    }
  };

  const handleSaveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffUser) return;
    setSavingReq(true);
    setSavedBanner(false);
    try {
      const finalName = displayName.trim() || staffUser.displayName;
      await updateOwnProfileRequest(staffUser.uid, {
        displayName: finalName,
        requestedRole,
        department: department.trim(),
        photoURL: staffUser.photoURL,
      });
      onProfileUpdated({
        displayName: finalName,
        requestedRole,
        department: department.trim(),
      });
      setSavedBanner(true);
    } catch {
      setError('Could not update your access request. Please try again.');
    } finally {
      setSavingReq(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="text-sm text-slate-500 font-medium">Loading MarkLedger...</div>
      </div>
    );
  }

  // Signed in, awaiting Admin role approval
  if (firebaseUser && staffUser && staffUser.role === 'pending') {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center justify-between gap-4 mb-6">
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              MarkLedger
            </span>
            <button
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>

          <div className="flex items-start gap-3 mb-5 pb-5 border-b border-slate-100">
            <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-lg font-semibold text-slate-900">Role Approval Pending</h1>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                Signed in as{' '}
                <span className="font-medium text-slate-900">
                  {formatLoginIdentifier(staffUser.email)}
                </span>
                . An administrator must approve your staff role before you can access exam papers or
                student scripts.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveRequest} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
              <input
                type="text"
                value={displayName || staffUser.displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                maxLength={120}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Requested Role</label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'faculty', title: 'Faculty', desc: 'Upload keys & review marks' },
                    { id: 'exam_team', title: 'Exam Team', desc: 'Batch upload & operations' },
                  ] as const
                ).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => setRequestedRole(item.id)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      requestedRole === item.id
                        ? 'border-blue-700 bg-blue-50/50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-sm font-semibold">{item.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{item.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Department</label>
              <input
                type="text"
                placeholder="e.g. Computer Science & Engineering"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                maxLength={120}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              />
            </div>

            {savedBanner && (
              <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Request details updated. Refresh once an administrator approves your account.
              </div>
            )}
            {error && <p className="text-xs text-red-700">{error}</p>}

            <div className="flex items-center justify-between pt-2">
              <button
                type="submit"
                disabled={savingReq}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {savingReq ? 'Saving...' : 'Update Request'}
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                Check Status
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Unauthenticated institutional sign-in screen
  return (
    <div className="min-h-screen bg-[#F7F8FA] grid lg:grid-cols-12 items-stretch">
      <div className="lg:col-span-7 flex flex-col justify-between p-8 sm:p-12 lg:p-16 bg-white border-r border-slate-200">
        <div>
          <span className="font-display text-2xl font-bold tracking-tight text-slate-900">
            MarkLedger
          </span>
        </div>

        <div className="max-w-xl my-12">
          <p className="text-xs font-medium text-slate-500 mb-3">
            Institutional Assessment Workspace · Faculty, Exam Team & Admin
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.08]">
            Transparent grading for handwritten exam scripts.
          </h1>
          <p className="text-base text-slate-600 mt-5 leading-relaxed max-w-lg">
            Upload scanned answer booklets alongside your question paper and faculty answer key.
            Extract handwritten text with OCR, score every question with explicit mark
            justifications, review analytics, and export Excel reports.
          </p>

          <div className="mt-7 max-w-md space-y-5">
            <form
              onSubmit={handleUsernameSubmit}
              className="bg-[#F7F8FA] border border-slate-200 rounded-xl p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  {authMode === 'signin'
                    ? 'Sign in with Username & Password'
                    : 'Register Staff Account'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode((m) => (m === 'signin' ? 'register' : 'signin'));
                    setError('');
                  }}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  {authMode === 'signin' ? 'Need an account?' : 'Back to Sign In'}
                </button>
              </div>

              {authMode === 'register' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="e.g. Dr. Anita Sharma"
                    maxLength={120}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Username or Email
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. admin or prof.sharma"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={authMode === 'register' ? 'Minimum 6 characters' : 'Enter password'}
                    className="w-full pl-3 pr-9 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && <p className="text-xs text-red-700 leading-relaxed">{error}</p>}

              <button
                type="submit"
                disabled={pwLoading || signingIn}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>
                  {pwLoading
                    ? authMode === 'signin'
                      ? 'Signing in...'
                      : 'Creating account...'
                    : authMode === 'signin'
                    ? 'Sign In'
                    : 'Request Staff Account'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn || pwLoading}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                onClick={onOpenStudentPortal}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/80 transition-colors cursor-pointer"
              >
                Student Result Lookup
              </button>
            </div>
          </div>

          <div className="mt-12 pt-8 border-t border-slate-200 grid sm:grid-cols-3 gap-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Faculty</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload answer keys, inspect mark justifications, override grades, and approve results.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Exam Team</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Run batch PDF processing queues, verify script intake, and export Excel mark sheets.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Admin</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Manage staff role approvals, reopen finalized exams, and oversee institutional records.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
          <span>Students do not need accounts. All exam copies are scanned and evaluated by staff.</span>
        </div>
      </div>

      <div className="hidden lg:block lg:col-span-5 relative overflow-hidden bg-slate-900">
        {!imgFailed ? (
          <img
            src={HERO_IMG_PATH}
            alt="University examination booklets and grading rubric on a faculty desk"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-slate-800 via-slate-900 to-blue-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent" />
        <div className="absolute bottom-10 left-10 right-10 text-white">
          <p className="text-xs font-medium text-slate-200/90 mb-2">
            Question-Wise Evaluation · Batch OCR · Excel Export
          </p>
          <p className="font-display text-2xl font-semibold leading-snug">
            Every mark tied directly to the handwritten line and the faculty rubric.
          </p>
        </div>
      </div>
    </div>
  );
};
