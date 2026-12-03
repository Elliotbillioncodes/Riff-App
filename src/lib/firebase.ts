import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { DashboardState } from '../types';

export const firebaseEnabled =
  Boolean(firebaseConfig?.projectId) && !firebaseConfig.projectId.includes('PLACEHOLDER');

export const app = firebaseEnabled ? initializeApp(firebaseConfig) : null;
export const db =
  app && firebaseConfig.firestoreDatabaseId
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : app
    ? getFirestore(app)
    : null;
export const auth = app ? getAuth(app) : null;
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection() {
  if (!db || connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore is unreachable offline.');
    }
  }
}

export function subscribeToAuth(callback: (user: FirebaseUser | null) => void) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogleAccount(): Promise<{ user: FirebaseUser; idToken: string }> {
  if (!auth) {
    throw new Error('Firebase authentication is not initialized.');
  }
  const result = await signInWithPopup(auth, googleProvider);
  const idToken = await result.user.getIdToken();
  return { user: result.user, idToken };
}

export async function signOutFirebaseAccount(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

function clampStr(val: string | null | undefined, maxLen: number): string {
  return (val || '').slice(0, maxLen);
}

export async function fetchCloudSnapshot(uid: string): Promise<{
  profile: Record<string, unknown> | null;
  reps: Record<string, unknown>[];
  coachFixes: Record<string, unknown>[];
  ideas: Record<string, unknown>[];
  scripts: Record<string, unknown>[];
} | null> {
  if (!db || !auth?.currentUser || auth.currentUser.uid !== uid || !auth.currentUser.emailVerified) {
    return null;
  }

  const profilePath = `users/${uid}`;
  let profile: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    profile = snap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath);
    return null;
  }

  let reps: Record<string, unknown>[] = [];
  try {
    const repSnap = await getDocs(collection(db, 'users', uid, 'reps'));
    reps = repSnap.docs.map((d) => d.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/reps`);
  }

  let coachFixes: Record<string, unknown>[] = [];
  try {
    const fixSnap = await getDocs(collection(db, 'users', uid, 'coachFixes'));
    coachFixes = fixSnap.docs.map((d) => d.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/coachFixes`);
  }

  let ideas: Record<string, unknown>[] = [];
  try {
    const ideaSnap = await getDocs(collection(db, 'users', uid, 'ideas'));
    ideas = ideaSnap.docs.map((d) => d.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/ideas`);
  }

  let scripts: Record<string, unknown>[] = [];
  try {
    const scriptSnap = await getDocs(collection(db, 'users', uid, 'scripts'));
    scripts = scriptSnap.docs.map((d) => d.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/scripts`);
  }

  return { profile, reps, coachFixes, ideas, scripts };
}

export async function syncDashboardToFirestore(
  firebaseUser: FirebaseUser,
  dashboard: DashboardState
): Promise<void> {
  if (!db || !firebaseUser.emailVerified) return;
  const uid = firebaseUser.uid;
  const userRef = doc(db, 'users', uid);

  const ladderCounts = dashboard.ladder.slice(0, 9).map((r) => Math.max(0, Math.round(r.cleanRepsAtRung)));
  const profileFields = {
    displayName: clampStr(firebaseUser.displayName || dashboard.user.display_name || 'Speaker', 100),
    currentRung: Math.max(1, Math.min(9, Math.round(dashboard.user.current_rung))),
    weanStage: Math.max(1, Math.min(3, Math.round(dashboard.user.wean_stage))),
    weanCleanReps: Math.max(0, Math.round(dashboard.user.wean_clean_reps)),
    streak: Math.max(0, Math.round(dashboard.user.streak)),
    longestStreak: Math.max(0, Math.round(dashboard.user.longest_streak)),
    lastRepDate: clampStr(dashboard.user.last_rep_date, 20),
    reminderTime: clampStr(dashboard.user.reminder_time || '09:00', 10),
    cameraDefault: Boolean(dashboard.user.camera_default),
    onboarded: Boolean(dashboard.user.onboarded),
    onboardingAnswers: (dashboard.user.onboarding_answers || []).slice(0, 10),
    ladderCounts,
    unlockedMilestones: (dashboard.streakInfo.unlockedMilestones || []).slice(0, 12),
    celebratedMilestones: (dashboard.streakInfo.unlockedMilestones || [])
      .filter((m) => m !== dashboard.streakInfo.pendingMilestone)
      .slice(0, 12),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      await setDoc(userRef, {
        uid,
        ...profileFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, profileFields);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Owner-only private email document (PII split)
  const privateRef = doc(db, 'users', uid, 'private', 'account');
  try {
    const existingPriv = await getDoc(privateRef);
    if (!existingPriv.exists()) {
      await setDoc(privateRef, {
        uid,
        email: clampStr(firebaseUser.email || '', 254),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: clampStr(firebaseUser.email || '', 254),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/account`);
  }

  // Sync Reps
  try {
    const existingRepsSnap = await getDocs(collection(db, 'users', uid, 'reps'));
    const existingRepsMap = new Map(existingRepsSnap.docs.map((d) => [d.id, d.data()]));
    const terminalReps = dashboard.reps.filter((r) => r.status === 'DONE' || r.status === 'FAILED');
    const serverRepIds = new Set(terminalReps.map((r) => r.id));

    for (const r of terminalReps) {
      const repRef = doc(db, 'users', uid, 'reps', r.id);
      const fixAppliedInt = r.fix_applied === true ? 1 : r.fix_applied === false ? 0 : -1;
      const fluencyInt =
        typeof r.fluency_score === 'number' && Number.isFinite(r.fluency_score)
          ? Math.max(-1, Math.min(100, Math.round(r.fluency_score)))
          : -1;
      const beatsHit = (r.framework_beats_hit?.beats_hit || []).slice(0, 10);
      const beatsMissed = (r.framework_beats_hit?.beats_missed || []).slice(0, 10);

      const prev = existingRepsMap.get(r.id);
      if (!prev) {
        await setDoc(repRef, {
          id: r.id,
          userId: uid,
          promptText: clampStr(r.prompt_text || 'Speaking rep', 500),
          transcript: clampStr(r.transcript, 30000),
          durationSec: Math.max(1, Math.min(1800, Math.round(r.duration_sec || 1))),
          targetDurationSec: Math.max(10, Math.min(1500, Math.round(r.target_duration_sec || 60))),
          wordCount: Math.max(0, Math.min(20000, Math.round(r.word_count || 0))),
          wpm: Math.max(0, Math.min(600, Math.round(r.wpm || 0))),
          fillerCount: Math.max(0, Math.min(5000, Math.round(r.filler_count || 0))),
          longestPauseSec: Math.max(0, Math.min(1800, Number(r.longest_pause_sec) || 0)),
          frameworkUsed: r.framework_used || 'prep',
          beatsHit,
          beatsMissed,
          coachFix: clampStr(r.coach_fix, 1000),
          coachExample: clampStr(r.coach_example, 1500),
          fluencyScore: fluencyInt,
          targetFixId: clampStr(r.target_fix_id, 128),
          fixApplied: fixAppliedInt,
          fixEvalNote: clampStr(r.fix_eval_note, 1000),
          analysisStatus: r.analysis_status === 'failed' ? 'failed' : 'ok',
          analysisError: clampStr(r.analysis_error, 500),
          weanStageUsed: Math.max(1, Math.min(3, Math.round(r.wean_stage_used || 3))),
          completed: Boolean(r.completed),
          createdAtIso: clampStr(r.created_at, 40),
          createdAt: serverTimestamp(),
        });
      } else if (
        prev.promptText !== clampStr(r.prompt_text, 500) ||
        prev.analysisStatus !== r.analysis_status ||
        prev.coachFix !== clampStr(r.coach_fix, 1000)
      ) {
        await updateDoc(repRef, {
          promptText: clampStr(r.prompt_text || 'Speaking rep', 500),
          transcript: clampStr(r.transcript, 30000),
          wordCount: Math.max(0, Math.min(20000, Math.round(r.word_count || 0))),
          wpm: Math.max(0, Math.min(600, Math.round(r.wpm || 0))),
          fillerCount: Math.max(0, Math.min(5000, Math.round(r.filler_count || 0))),
          beatsHit,
          beatsMissed,
          coachFix: clampStr(r.coach_fix, 1000),
          coachExample: clampStr(r.coach_example, 1500),
          fluencyScore: fluencyInt,
          fixApplied: fixAppliedInt,
          fixEvalNote: clampStr(r.fix_eval_note, 1000),
          analysisStatus: r.analysis_status === 'failed' ? 'failed' : 'ok',
          analysisError: clampStr(r.analysis_error, 500),
        });
      }
    }

    for (const oldDoc of existingRepsSnap.docs) {
      if (!serverRepIds.has(oldDoc.id)) {
        await deleteDoc(oldDoc.ref);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/reps`);
  }

  // Sync Coach Fixes
  try {
    const existingFixesSnap = await getDocs(collection(db, 'users', uid, 'coachFixes'));
    const existingFixesMap = new Map(existingFixesSnap.docs.map((d) => [d.id, d.data()]));
    const serverFixIds = new Set(dashboard.coachFixes.map((f) => f.id));

    for (const f of dashboard.coachFixes) {
      const fixRef = doc(db, 'users', uid, 'coachFixes', f.id);
      const lastAppliedInt =
        f.last_drill_applied === true ? 1 : f.last_drill_applied === false ? 0 : -1;
      const prev = existingFixesMap.get(f.id);
      if (!prev) {
        await setDoc(fixRef, {
          id: f.id,
          userId: uid,
          sourceRepId: clampStr(f.source_rep_id, 128),
          promptText: clampStr(f.prompt_text || 'Speaking rep', 500),
          coachFix: clampStr(f.coach_fix, 1000),
          coachExample: clampStr(f.coach_example, 1500),
          frameworkUsed: f.framework_used || 'prep',
          practiceCount: Math.max(0, Math.round(f.practice_count || 0)),
          appliedCount: Math.max(0, Math.round(f.applied_count || 0)),
          lastPracticedAtIso: clampStr(f.last_practiced_at, 40),
          lastDrillDurationSec: Math.max(0, Math.min(1500, Math.round(f.last_drill_duration_sec || 0))),
          lastDrillApplied: lastAppliedInt,
          lastDrillFeedback: clampStr(f.last_drill_feedback, 1000),
          resolved: Boolean(f.resolved),
          createdAtIso: clampStr(f.created_at, 40),
          createdAt: serverTimestamp(),
        });
      } else if (
        prev.practiceCount !== f.practice_count ||
        prev.resolved !== Boolean(f.resolved) ||
        prev.lastPracticedAtIso !== clampStr(f.last_practiced_at, 40)
      ) {
        await updateDoc(fixRef, {
          practiceCount: Math.max(0, Math.round(f.practice_count || 0)),
          appliedCount: Math.max(0, Math.round(f.applied_count || 0)),
          lastPracticedAtIso: clampStr(f.last_practiced_at, 40),
          lastDrillDurationSec: Math.max(0, Math.min(1500, Math.round(f.last_drill_duration_sec || 0))),
          lastDrillApplied: lastAppliedInt,
          lastDrillFeedback: clampStr(f.last_drill_feedback, 1000),
          resolved: Boolean(f.resolved),
        });
      }
    }

    for (const oldDoc of existingFixesSnap.docs) {
      if (!serverFixIds.has(oldDoc.id)) {
        await deleteDoc(oldDoc.ref);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/coachFixes`);
  }

  // Sync Ideas
  try {
    const existingIdeasSnap = await getDocs(collection(db, 'users', uid, 'ideas'));
    const existingIdeaIds = new Set(existingIdeasSnap.docs.map((d) => d.id));
    const serverIdeaIds = new Set(dashboard.ideas.map((i) => i.id));

    for (const idea of dashboard.ideas) {
      if (!existingIdeaIds.has(idea.id)) {
        await setDoc(doc(db, 'users', uid, 'ideas', idea.id), {
          id: idea.id,
          userId: uid,
          rawText: clampStr(idea.raw_text, 1000),
          generatedPrompt: clampStr(idea.generated_prompt, 500),
          createdAtIso: clampStr(idea.created_at, 40),
          createdAt: serverTimestamp(),
        });
      }
    }

    for (const oldDoc of existingIdeasSnap.docs) {
      if (!serverIdeaIds.has(oldDoc.id)) {
        await deleteDoc(oldDoc.ref);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/ideas`);
  }

  // Sync Scripts
  try {
    const existingScriptsSnap = await getDocs(collection(db, 'users', uid, 'scripts'));
    const existingScriptsMap = new Map(existingScriptsSnap.docs.map((d) => [d.id, d.data()]));
    const serverScriptIds = new Set(dashboard.scripts.map((s) => s.id));

    for (const s of dashboard.scripts) {
      const scriptRef = doc(db, 'users', uid, 'scripts', s.id);
      const bestRecallInt =
        typeof s.best_recall_pct === 'number' && Number.isFinite(s.best_recall_pct)
          ? Math.max(-1, Math.min(100, Math.round(s.best_recall_pct)))
          : -1;
      const prev = existingScriptsMap.get(s.id);
      if (!prev) {
        await setDoc(scriptRef, {
          id: s.id,
          userId: uid,
          title: clampStr(s.title, 200),
          content: clampStr(s.content, 20000),
          wordCount: Math.max(0, Math.min(10000, Math.round(s.word_count || 0))),
          estimatedDurationSec: Math.max(10, Math.min(1500, Math.round(s.estimated_duration_sec || 60))),
          cueBullets: (s.cue_bullets || []).slice(0, 20),
          bestRecallPct: bestRecallInt,
          attempts: Math.max(0, Math.round(s.attempts || 0)),
          createdAtIso: clampStr(s.created_at, 40),
          createdAt: serverTimestamp(),
        });
      } else if (prev.attempts !== s.attempts || prev.bestRecallPct !== bestRecallInt) {
        await updateDoc(scriptRef, {
          bestRecallPct: bestRecallInt,
          attempts: Math.max(0, Math.round(s.attempts || 0)),
        });
      }
    }

    for (const oldDoc of existingScriptsSnap.docs) {
      if (!serverScriptIds.has(oldDoc.id)) {
        await deleteDoc(oldDoc.ref);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/scripts`);
  }
}
