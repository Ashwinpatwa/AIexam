# MarkLedger Firestore Security Specification

## 1. Data Invariants
- Students never authenticate; only verified Google staff accounts (`admin`, `exam_team`, `faculty`) may access exams, question papers, answer keys, scripts, or batch records.
- Newly registered accounts start with `role: "pending"` unless their verified email equals the bootstrapped administrator email (`ashwinpatwa@gmail.com`).
- User PII (`email`) is strictly isolated: only the account owner or an `admin` may `get` a `/users/{userId}` document, and only an `admin` may `list` `/users`.
- All parent references (`examId` inside questions, scripts, and batches) must match the path wildcard `{examId}` and the parent exam document must exist on creation.
- Immutable ownership and timestamp fields (`uid`, `createdBy`, `uploadedBy`, `examId`, `createdAt`) cannot change on update.
- Server timestamps (`request.time`) are strictly enforced on `createdAt` (create) and `updatedAt` (create & update).
- Once an exam reaches `status: "finalized"`, non-admin updates to the exam or its scripts are blocked.
- All strings and arrays have strict upper-bound size limits; document IDs must match `^[a-zA-Z0-9_\-]+$` and length `<= 128`.

## 2. The "Dirty Dozen" Payloads (All Must Return `PERMISSION_DENIED`)
1. Unverified email spoofing bootstrapped admin (`email: "ashwinpatwa@gmail.com", email_verified: false`) creating `/users/attacker` with `role: "admin"`.
2. New user self-assigning `role: "faculty"` or `role: "admin"` during `/users/{uid}` creation.
3. Non-admin `faculty` user updating their own `/users/{uid}` document to change `role` to `"admin"`.
4. Shadow/ghost field injection (`isSuperAdmin: true`) on `/users/{uid}` or `/exams/{examId}` create/update.
5. Non-admin `faculty` user attempting to `list` `/users` to scrape staff emails.
6. Pending user (`role: "pending"`) attempting to `list` `/exams` or read student scripts.
7. Creating `/exams/bad..id!` with invalid characters or a 200-char ID (ID poisoning).
8. Creating an exam with a spoofed `createdBy` UID not matching `request.auth.uid` or client-supplied `createdAt` != `request.time`.
9. Creating a script in `/exams/{examId}/scripts/{scriptId}` with `examId` mismatched against parent path or non-existent parent exam.
10. Exam team user attempting to override `questionAssessments` or change a `finalized` exam back to `in_review`.
11. Faculty user mutating `rawOcrText` or `totalAwarded` with a string value (value poisoning) or array exceeding max size.
12. Any user updating a script after its parent exam has `status == "finalized"` (unless `isAdmin()`).
