import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getFirestore, serverTimestamp, setDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth as primaryAuth } from '../firebase';
import { StaffUser, UserRole } from '../types';
import { updateStaffUserRole } from './firestoreApi';

export const USERNAME_EMAIL_DOMAIN = 'markledger.local';

/**
 * Maps a plain username (e.g. "admin", "prof.sharma") to a Firebase Auth email
 * under `@markledger.local`, or preserves a full email address if `@` is present.
 */
export function normalizeUsernameToEmail(rawInput: string): string {
  const cleaned = rawInput.trim().toLowerCase();
  if (!cleaned) {
    throw new Error('Enter a username or email address.');
  }
  if (cleaned.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      throw new Error('Enter a valid email address or plain username.');
    }
    return cleaned;
  }
  if (!/^[a-z0-9._-]{3,40}$/.test(cleaned)) {
    throw new Error(
      'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.'
    );
  }
  return `${cleaned}@${USERNAME_EMAIL_DOMAIN}`;
}

export function formatLoginIdentifier(email: string): string {
  const suffix = `@${USERNAME_EMAIL_DOMAIN}`;
  if (email && email.toLowerCase().endsWith(suffix)) {
    return email.slice(0, -suffix.length);
  }
  return email;
}

export function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (code === 'auth/operation-not-allowed') {
    return 'Username/Password sign-in is not enabled yet. Enable Email/Password in Firebase Console → Authentication → Sign-in method.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid username/email or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'That username or email already exists. Sign in or update its role in Team & Role Access.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid username (3–40 chars) or email address.';
  }
  return msg || 'Authentication failed. Please try again.';
}

export async function signInWithUsernamePassword(
  usernameOrEmail: string,
  password: string
): Promise<void> {
  const email = normalizeUsernameToEmail(usernameOrEmail);
  await signInWithEmailAndPassword(primaryAuth, email, password);
}

export async function registerWithUsernamePassword(params: {
  usernameOrEmail: string;
  password: string;
  displayName: string;
}): Promise<void> {
  const email = normalizeUsernameToEmail(params.usernameOrEmail);
  if (params.password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const cred = await createUserWithEmailAndPassword(primaryAuth, email, params.password);
  const name = params.displayName.trim() || formatLoginIdentifier(email);
  if (name) {
    try {
      await updateProfile(cred.user, { displayName: name.slice(0, 120) });
    } catch {
      // Non-fatal profile name update
    }
  }
}

/**
 * Allows an authenticated Admin to create a username/password staff account
 * and immediately assign its role without signing out of the Admin session.
 */
export async function createStaffUsernameAccount(params: {
  usernameOrEmail: string;
  password: string;
  displayName: string;
  role: Exclude<UserRole, 'pending'>;
  department: string;
}): Promise<StaffUser> {
  const email = normalizeUsernameToEmail(params.usernameOrEmail);
  if (params.password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const cleanName = (params.displayName.trim() || formatLoginIdentifier(email)).slice(0, 120);
  const cleanDept = params.department.trim().slice(0, 120);

  const secondaryName = `staff_provision_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  const secondaryDb = getFirestore(secondaryApp, firebaseConfig.firestoreDatabaseId);

  let createdUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, params.password);
    createdUid = cred.user.uid;

    try {
      await updateProfile(cred.user, { displayName: cleanName });
    } catch {
      // Non-fatal
    }

    await setDoc(doc(secondaryDb, 'users', createdUid), {
      uid: createdUid,
      displayName: cleanName,
      email,
      photoURL: '',
      role: 'pending',
      requestedRole: 'none',
      department: cleanDept,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // Ignore sign-out errors
    }
    try {
      await deleteApp(secondaryApp);
    } catch {
      // Ignore cleanup errors
    }
  }

  // Promote from pending -> requested role using the primary Admin session
  await updateStaffUserRole(createdUid, params.role, cleanDept);

  return {
    uid: createdUid,
    displayName: cleanName,
    email,
    photoURL: '',
    role: params.role,
    requestedRole: 'none',
    department: cleanDept,
  };
}
