// Firebase Storage helper for raw scanned exam booklets with graceful IndexedDB fallback.
// Raw PDFs/images are stored at scans/{examId}/{scriptId}/{safeFileName} so staff on any device
// can view scans and Magic Ink marks immediately. If Cloud Storage is not yet activated in the
// Firebase Console, uploads transparently fall back to local IndexedDB cache without breaking grading.

import { deleteObject, getBlob, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../firebase';
import { cacheScanFile, getCachedScanFile } from './pdfCache';

export interface UploadScanResult {
  storagePath: string;
  storageMimeType: string;
  syncedToCloud: boolean;
  warning?: string;
}

function sanitizeStorageFileName(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return cleaned || 'script.pdf';
}

export async function uploadScanToStorage(
  examId: string,
  scriptId: string,
  file: File
): Promise<UploadScanResult> {
  // Always keep a fast local copy in IndexedDB for instant side-by-side preview.
  await cacheScanFile(scriptId, file);

  const safeName = sanitizeStorageFileName(file.name);
  const path = `scans/${examId}/${scriptId}/${safeName}`;
  const mimeType = file.type || (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

  try {
    const storageRef = ref(storage, path);
    await uploadBytes(storageRef, file, {
      contentType: mimeType,
      customMetadata: {
        examId,
        scriptId,
        originalName: file.name.slice(0, 120),
      },
    });
    return {
      storagePath: path,
      storageMimeType: mimeType,
      syncedToCloud: true,
    };
  } catch (err) {
    console.warn('Cloud Storage upload unavailable, kept local IndexedDB copy:', err);
    return {
      storagePath: '',
      storageMimeType: mimeType,
      syncedToCloud: false,
      warning:
        'Saved locally on this device. Enable Firebase Storage and apply storage.rules in Console for cross-device PDF sync.',
    };
  }
}

export interface FetchScanResult {
  blob: Blob;
  mimeType: string;
  fileName: string;
  source: 'cache' | 'cloud';
}

export async function fetchScanBlob(
  scriptId: string,
  storagePath?: string,
  fallbackMimeType?: string,
  fallbackFileName?: string
): Promise<FetchScanResult | null> {
  // 1. Check fast local IndexedDB cache first.
  const cached = await getCachedScanFile(scriptId);
  if (cached?.blob) {
    return {
      blob: cached.blob,
      mimeType: cached.mimeType || fallbackMimeType || 'application/pdf',
      fileName: cached.fileName || fallbackFileName || 'script.pdf',
      source: 'cache',
    };
  }

  // 2. Otherwise fetch from Firebase Cloud Storage and cache locally for next time.
  if (!storagePath) return null;

  try {
    const storageRef = ref(storage, storagePath);
    const blob = await getBlob(storageRef);
    const mimeType = blob.type || fallbackMimeType || (storagePath.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    const fileName = fallbackFileName || storagePath.split('/').pop() || 'script.pdf';
    try {
      const file = new File([blob], fileName, { type: mimeType });
      await cacheScanFile(scriptId, file);
    } catch {
      // Cache write is optional
    }
    return { blob, mimeType, fileName, source: 'cloud' };
  } catch (err) {
    console.warn('Failed fetching scan from Cloud Storage:', err);
    return null;
  }
}

export async function deleteScanFromStorage(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Non-fatal if Storage object was already removed or Storage is not enabled
  }
}
