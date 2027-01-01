// Utilities for tokenized, no-login student result lookup.
// Lookup keys are SHA-256 hashes of normalized courseCode + enrollmentNo + PIN
// so public clients can only fetch an exact result they hold the PIN for (never list).

const SAFE_PIN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeEnrollmentNo(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeCourseCode(value: string): string {
  return value.trim().toUpperCase();
}

export function normalizePortalPin(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function generatePortalPin(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += SAFE_PIN_ALPHABET[bytes[i] % SAFE_PIN_ALPHABET.length];
  }
  return out;
}

export async function computePortalLookupKey(
  courseCode: string,
  enrollmentNo: string,
  pin: string
): Promise<string> {
  const normalized = `${normalizeCourseCode(courseCode)}:${normalizeEnrollmentNo(enrollmentNo)}:${normalizePortalPin(pin)}`;
  const data = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildPortalShareUrl(courseCode: string, enrollmentNo: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('portal', '1');
  if (courseCode.trim()) url.searchParams.set('code', normalizeCourseCode(courseCode));
  if (enrollmentNo.trim()) url.searchParams.set('enr', normalizeEnrollmentNo(enrollmentNo));
  return url.toString();
}
