# Riff Security Specification

## Core Security Philosophy
All Firestore collections under `/users/{userId}` store strictly private user progression, transcripts, coaching feedback, ideas, and scripts. Every single read and write requires an authenticated user with a verified email (`request.auth != null && request.auth.token.email_verified == true`) whose `request.auth.uid` matches `{userId}`.

## PII Separation
- `/users/{userId}` holds only non-PII progression fields (`currentRung`, `ladderCounts`, `streak`, `displayName`, etc.).
- `/users/{userId}/private/{docId}` (`docId == 'account'`) holds `email`.

## State & Data Invariants
1. **Strict Ownership & Immutability**:
   - Document IDs are validated (`^[a-zA-Z0-9_-]{1,128}$`).
   - Ownership fields (`uid` on `UserProfileDoc` and `AccountPrivateDoc`; `userId` on subcollections) must match `userId` on create and cannot change on update.
   - `id` inside subcollection docs must match `{repId}`, `{fixId}`, `{ideaId}`, `{scriptId}` respectively and is immutable.
   - `createdAt` must equal `request.time` on create and is immutable on update.
   - `updatedAt` on `UserProfileDoc` and `AccountPrivateDoc` must equal `request.time` on create and update.
2. **Progression Bounds**:
   - `currentRung`: integer in `[1, 9]` covering 15s through 20min levels.
   - `weanStage`: integer in `[1, 3]`.
   - `ladderCounts`: list of max 9 items.
   - `durationSec`: integer in `[1, 1800]`, `targetDurationSec`: integer in `[10, 1500]`.
   - `fluencyScore`: integer in `[-1, 100]`.
   - `frameworkUsed`: one of `'prep'`, `'what_so_what'`, `'story_arc'`, `'pas'`.
   - `analysisStatus`: one of `'ok'`, `'failed'`.
3. **Update Keys Allow-listing**:
   - Every update rule validates `request.resource.data.diff(resource.data).affectedKeys().hasOnly(...)` and runs full entity validation.

## Dirty Dozen Verification Cases
1. Unauthenticated read/write to `/users/{uid}` -> DENIED.
2. Authenticated user with `email_verified == false` -> DENIED.
3. User B (`uid_b`) reading, listing, or writing `/users/{uid_a}/reps` -> DENIED.
4. Creating `UserProfileDoc` with `currentRung: 99` or missing `updatedAt` -> DENIED.
5. Updating `UserProfileDoc` with `createdAt` modified or `uid` spoofed -> DENIED.
6. Creating `RepDoc` with `durationSec: 5000` or `fluencyScore: 150` -> DENIED.
7. Creating `RepDoc` with extra injected field `isAdmin: true` -> DENIED.
8. Creating `CoachFixDoc` with `practiceCount: -1` -> DENIED.
9. Path ID mismatch (`doc.id != repId`) -> DENIED.
10. Invalid document ID containing `..` or oversized ID -> DENIED.
11. Reading/writing arbitrary unknown collection `/admin/secrets` -> DENIED by catch-all.
12. Valid owner with verified email creating and updating own profile, rep, coach fix, idea, and script -> ALLOWED.
