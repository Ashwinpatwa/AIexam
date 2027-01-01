import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { roleLabel, StaffUser, UserRole } from '../types';
import { listAllStaffUsers, updateStaffUserRole } from '../lib/firestoreApi';
import {
  createStaffUsernameAccount,
  formatAuthError,
  formatLoginIdentifier,
  USERNAME_EMAIL_DOMAIN,
} from '../lib/usernameAuth';

interface AdminRolesViewProps {
  currentUser: StaffUser;
}

export const AdminRolesView: React.FC<AdminRolesViewProps> = ({ currentUser }) => {
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Create username/password account state
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newShowPw, setNewShowPw] = useState(false);
  const [newRole, setNewRole] = useState<Exclude<UserRole, 'pending'>>('faculty');
  const [newDept, setNewDept] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);

  const loadUsers = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listAllStaffUsers();
      setUsers(
        list.sort((a, b) => {
          if (a.role === 'pending' && b.role !== 'pending') return -1;
          if (b.role === 'pending' && a.role !== 'pending') return 1;
          return a.displayName.localeCompare(b.displayName);
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleRoleChange = async (target: StaffUser, newRole: UserRole) => {
    setSavingUid(target.uid);
    setNotice('');
    setError('');
    try {
      await updateStaffUserRole(target.uid, newRole, target.department);
      setUsers((prev) =>
        prev.map((u) => (u.uid === target.uid ? { ...u, role: newRole } : u))
      );
      setNotice(`Updated ${target.displayName} to ${roleLabel(newRole)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setSavingUid(null);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    setCreatingAccount(true);
    try {
      const created = await createStaffUsernameAccount({
        usernameOrEmail: newUsername,
        password: newPassword,
        displayName: newDisplayName,
        role: newRole,
        department: newDept,
      });
      setUsers((prev) =>
        [created, ...prev.filter((u) => u.uid !== created.uid)].sort((a, b) => {
          if (a.role === 'pending' && b.role !== 'pending') return -1;
          if (b.role === 'pending' && a.role !== 'pending') return 1;
          return a.displayName.localeCompare(b.displayName);
        })
      );
      setNotice(
        `Created ${roleLabel(created.role)} account "${formatLoginIdentifier(created.email)}".`
      );
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewDept('');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setCreatingAccount(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Team & Role Access
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Approve staff accounts and assign permissions for Faculty, Exam Team, and Administrators.
          </p>
        </div>
        <button
          onClick={() => void loadUsers()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Directory
        </button>
      </div>

      {/* Role Permission Reference */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">Faculty</h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Upload question papers and answer keys, review OCR grading justifications, override
            marks, approve scripts, finalize exams, and export Excel reports.
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">Exam Team</h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Create exams, run multi-file batch PDF OCR grading queues, monitor batch status, view
            analytics, and export Excel mark sheets. Cannot approve or finalize marks.
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">Admin</h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Full system authority including approving staff roles, reopening finalized exams,
            correcting locked records, and deleting obsolete exams.
          </p>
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

      {/* Provision Username & Password Account */}
      <form
        onSubmit={handleCreateAccount}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-blue-700" />
              Create Username & Password Account
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Plain usernames map to <span className="font-mono">@{USERNAME_EMAIL_DOMAIN}</span>{' '}
              inside Firebase Auth and are assigned their role immediately.
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Username / Email
            </label>
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="e.g. admin"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Full Name</label>
            <input
              type="text"
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="e.g. System Admin"
              maxLength={120}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Password</label>
            <div className="relative">
              <input
                type={newShowPw ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full pl-3 pr-8 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              />
              <button
                type="button"
                onClick={() => setNewShowPw((v) => !v)}
                aria-label={newShowPw ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {newShowPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Role</label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as Exclude<UserRole, 'pending'>)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-blue-700"
            >
              <option value="faculty">Faculty</option>
              <option value="exam_team">Exam Team</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div className="flex gap-2 items-end">
            <div className="flex-1 min-w-0">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Department
              </label>
              <input
                type="text"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                placeholder="Optional"
                maxLength={120}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
              />
            </div>
            <button
              type="submit"
              disabled={creatingAccount}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {creatingAccount ? 'Creating...' : 'Create'}
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-3 px-5">Staff Member</th>
              <th className="py-3 px-4">Login ID / Email</th>
              <th className="py-3 px-4">Department</th>
              <th className="py-3 px-4">Current Status</th>
              <th className="py-3 px-5 text-right">Assigned Role</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                  Loading staff directory...
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isSelf = u.uid === currentUser.uid;
                return (
                  <tr key={u.uid}>
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900">
                        {u.displayName} {isSelf && <span className="text-xs font-normal text-slate-400">(You)</span>}
                      </div>
                      {u.role === 'pending' && u.requestedRole !== 'none' && (
                        <div className="text-xs text-amber-700 mt-0.5">
                          Requested: {roleLabel(u.requestedRole)}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                      {formatLoginIdentifier(u.email)}
                      {u.email.toLowerCase().endsWith(`@${USERNAME_EMAIL_DOMAIN}`) && (
                        <span className="ml-1.5 text-[10px] font-sans text-slate-400">
                          (username login)
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600">{u.department || '—'}</td>
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span
                        className={
                          u.role === 'pending'
                            ? 'text-amber-700'
                            : u.role === 'admin'
                            ? 'text-blue-700'
                            : 'text-emerald-700'
                        }
                      >
                        {roleLabel(u.role)}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-2">
                        {u.role === 'pending' && !isSelf && (
                          <>
                            <button
                              type="button"
                              disabled={savingUid === u.uid}
                              onClick={() => void handleRoleChange(u, 'faculty')}
                              className="px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              Approve Faculty
                            </button>
                            <button
                              type="button"
                              disabled={savingUid === u.uid}
                              onClick={() => void handleRoleChange(u, 'exam_team')}
                              className="px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              Approve Exam Team
                            </button>
                          </>
                        )}
                        <select
                          disabled={isSelf || savingUid === u.uid}
                          value={u.role}
                          onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                          className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:border-blue-700"
                        >
                          <option value="pending">Pending Approval</option>
                          <option value="faculty">Faculty</option>
                          <option value="exam_team">Exam Team</option>
                          <option value="admin">Admin</option>
                        </select>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 text-xs text-slate-500">
        <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
        <span>
          Security note: New Google sign-ins start as Pending Approval until assigned a staff role
          here. Faculty access is scoped to exams they created or are assigned to. Finalized exams
          are locked except for Admin override. Students never authenticate.
        </span>
      </div>
    </div>
  );
};
