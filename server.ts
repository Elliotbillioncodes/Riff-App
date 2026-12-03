import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { getApp, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuthClient } from 'firebase-admin/auth';
import {
  UPLOADS_DIR,
  acquireStageLock,
  buildDashboardState,
  completeStageLock,
  createFirebaseUser,
  createGuestUser,
  db,
  ensureLadderRows,
  getRepEvents,
  hashToken,
  logRepEvent,
  mapRepRow,
  mapUserRow,
  prunePreviousRepAudioForUser,
} from './server/db.ts';
import { acknowledgeStreakMilestone } from './server/streak.ts';
import {
  condenseScriptToBullets,
  convertIdeaToPrompt,
  synthesizeCoachExampleSpeech,
  transcribeAudio,
} from './server/gemini.ts';
import { RUNG_CONFIG } from './server/prompts.ts';
import { enqueueRepJob, isRepJobActive, resumeUnfinishedReps } from './server/worker.ts';
import type { FrameworkId, UserProfile } from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_AUDIO_MIMES = new Map<string, string>([
  ['audio/webm', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/aac', 'aac'],
  ['audio/ogg', 'ogg'],
  ['audio/wav', 'wav'],
  ['audio/mpeg', 'mp3'],
]);

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, _file, cb) => cb(null, `tmp-${crypto.randomUUID()}.upload`),
  }),
  limits: {
    fileSize: 45 * 1024 * 1024,
  },
});

interface AuthedRequest extends Request {
  user?: UserProfile;
  sessionTokenHash?: string;
}

function getFirebaseAdminAuth() {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('Firebase is not configured on this server.');
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
  const projectId = raw?.projectId;
  if (!projectId || projectId.includes('PLACEHOLDER')) {
    throw new Error('Firebase project ID is invalid.');
  }
  const adminApp = getApps().length > 0 ? getApp() : initializeAdminApp({ projectId });
  return getAdminAuthClient(adminApp);
}

function createSessionForUser(res: Response, userId: string): string {
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const sessionHash = hashToken(sessionToken);
  const nowIso = new Date().toISOString();
  const sessionExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, sessionHash, sessionExpires, nowIso);

  setSessionCookie(res, sessionToken);
  return sessionToken;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function extractSessionToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies.riff_session || null;
}

function verifyMutationOriginOrHeader(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;

  if (hasBearer || hasCustomHeader) {
    return next();
  }
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return next();
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'Invalid request origin.' });
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const rawToken = extractSessionToken(req);
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare(
      `SELECT s.user_id, s.expires_at, u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }

  if (String(session.expires_at) < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired.' });
    return;
  }

  req.user = mapUserRow(session);
  req.sessionTokenHash = tokenHash;
  next();
}

const rateLimitBuckets = new Map<string, number[]>();

function createRateLimiter(opts: { windowMs: number; maxRequests: number; keyPrefix: string }) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const actor = req.user?.id || req.ip || 'anon';
    const key = `${opts.keyPrefix}:${actor}`;
    const now = Date.now();
    const cutoff = now - opts.windowMs;
    const prev = (rateLimitBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= opts.maxRequests) {
      const oldest = prev[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests right now. Please wait ${retryAfterSec}s and try again.`,
      });
      return;
    }
    prev.push(now);
    rateLimitBuckets.set(key, prev);
    next();
  };
}

const uploadRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 25, keyPrefix: 'rep_upload' });
const aiRetryRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30, keyPrefix: 'ai_retry' });
const aiPromptRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 40, keyPrefix: 'ai_prompt' });
const ttsRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 50, keyPrefix: 'tts_audio' });

function setSessionCookie(res: Response, rawToken: string) {
  res.cookie('riff_session', rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function safeAudioPath(filename: string): string {
  const safeName = path.basename(filename);
  const resolved = path.resolve(UPLOADS_DIR, safeName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid audio storage path');
  }
  return resolved;
}

function parseJsonStringArray<T>(raw: unknown, fallback: T): T {
  if (Array.isArray(raw)) return raw as unknown as T;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '60mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Resume existing session or automatically create a workspace profile
  app.post('/api/session', verifyMutationOriginOrHeader, (req, res) => {
    const rawToken = extractSessionToken(req);
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      const session = db
        .prepare(
          `SELECT s.user_id, s.expires_at FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ?`
        )
        .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

      if (session && session.expires_at >= new Date().toISOString()) {
        setSessionCookie(res, rawToken);
        const dashboard = buildDashboardState(session.user_id);
        res.json({ token: rawToken, dashboard });
        return;
      }
      if (session) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      }
    }

    const user = createGuestUser();
    const sessionToken = createSessionForUser(res, user.id);
    const dashboard = buildDashboardState(user.id);
    res.json({ token: sessionToken, dashboard });
  });

  // Authenticate or link with verified Firebase Google ID token
  app.post('/api/session/firebase', verifyMutationOriginOrHeader, async (req, res) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Missing Firebase ID token.' });
      return;
    }

    let decoded;
    try {
      const adminAuth = getFirebaseAdminAuth();
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (err) {
      console.error('Firebase token verification failed:', err);
      res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
      return;
    }

    if (!decoded.email_verified) {
      res.status(403).json({ error: 'A verified email account is required.' });
      return;
    }

    const firebaseUid = decoded.uid;
    const email = typeof decoded.email === 'string' ? decoded.email : '';
    const displayName = typeof decoded.name === 'string' ? decoded.name.slice(0, 100) : '';
    const avatarUrl = typeof decoded.picture === 'string' ? decoded.picture.slice(0, 500) : '';

    // Check if requester already holds an active unlinked guest session
    let currentGuestId: string | null = null;
    const existingRawToken = extractSessionToken(req);
    if (existingRawToken) {
      const tokenHash = hashToken(existingRawToken);
      const sessRow = db
        .prepare(
          `SELECT s.user_id, s.expires_at, u.firebase_uid FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ?`
        )
        .get(tokenHash) as { user_id: string; expires_at: string; firebase_uid: string | null } | undefined;
      if (sessRow && sessRow.expires_at >= new Date().toISOString() && !sessRow.firebase_uid) {
        currentGuestId = sessRow.user_id;
      }
    }

    const existingUserRow = db
      .prepare('SELECT * FROM users WHERE firebase_uid = ?')
      .get(firebaseUid) as Record<string, unknown> | undefined;

    let targetUserId: string;

    if (existingUserRow) {
      targetUserId = String(existingUserRow.id);
      if (email || displayName || avatarUrl) {
        db.prepare(
          `UPDATE users SET
            email = CASE WHEN ? != '' THEN ? ELSE email END,
            display_name = CASE WHEN ? != '' THEN ? ELSE display_name END,
            avatar_url = CASE WHEN ? != '' THEN ? ELSE avatar_url END
           WHERE id = ?`
        ).run(email, email, displayName, displayName, avatarUrl, avatarUrl, targetUserId);
      }
    } else if (currentGuestId) {
      targetUserId = currentGuestId;
      db.prepare(
        `UPDATE users SET
          firebase_uid = ?,
          email = CASE WHEN ? != '' THEN ? ELSE email END,
          display_name = ?,
          avatar_url = ?
         WHERE id = ?`
      ).run(firebaseUid, email, email, displayName, avatarUrl, targetUserId);
    } else {
      const created = createFirebaseUser({
        firebaseUid,
        email,
        displayName,
        avatarUrl,
      });
      targetUserId = created.id;
    }

    const newToken = createSessionForUser(res, targetUserId);
    const dashboard = buildDashboardState(targetUserId);
    res.json({ token: newToken, dashboard });
  });

  // Restore SQLite workspace from Firestore cloud snapshot when account has no local history yet
  app.post('/api/session/restore', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.firebase_uid) {
      res.status(403).json({ error: 'Sign in with Google before restoring cloud progress.' });
      return;
    }

    const existingReps = (
      db.prepare('SELECT COUNT(*) AS cnt FROM reps WHERE user_id = ?').get(user.id) as { cnt: number }
    ).cnt;
    if (existingReps > 0 || user.onboarded) {
      const dashboard = buildDashboardState(user.id);
      res.json({ restored: false, dashboard });
      return;
    }

    const profile = req.body?.profile as Record<string, unknown> | undefined;
    const reps = Array.isArray(req.body?.reps) ? (req.body.reps as Record<string, unknown>[]) : [];
    const coachFixes = Array.isArray(req.body?.coachFixes) ? (req.body.coachFixes as Record<string, unknown>[]) : [];
    const ideas = Array.isArray(req.body?.ideas) ? (req.body.ideas as Record<string, unknown>[]) : [];
    const scripts = Array.isArray(req.body?.scripts) ? (req.body.scripts as Record<string, unknown>[]) : [];

    if (!profile) {
      const dashboard = buildDashboardState(user.id);
      res.json({ restored: false, dashboard });
      return;
    }

    const restoreTx = db.transaction(() => {
      const currentRung = Math.max(1, Math.min(RUNG_CONFIG.length, Number(profile.currentRung) || 3));
      const weanStage = [1, 2, 3].includes(Number(profile.weanStage)) ? Number(profile.weanStage) : 1;
      const weanCleanReps = Math.max(0, Number(profile.weanCleanReps) || 0);
      const streak = Math.max(0, Number(profile.streak) || 0);
      const longestStreak = Math.max(0, Number(profile.longestStreak) || 0);
      const lastRepDate = typeof profile.lastRepDate === 'string' && profile.lastRepDate ? profile.lastRepDate.slice(0, 20) : null;
      const reminderTime = typeof profile.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(profile.reminderTime)
        ? profile.reminderTime
        : '09:00';
      const cameraDefault = Boolean(profile.cameraDefault) ? 1 : 0;
      const onboarded = Boolean(profile.onboarded) ? 1 : 0;
      const onboardingAnswers = Array.isArray(profile.onboardingAnswers)
        ? profile.onboardingAnswers.filter((a): a is string => typeof a === 'string').slice(0, 10)
        : [];

      db.prepare(
        `UPDATE users SET
          onboarding_answers = ?,
          current_rung = ?,
          wean_stage = ?,
          wean_clean_reps = ?,
          streak = ?,
          longest_streak = ?,
          last_rep_date = ?,
          reminder_time = ?,
          camera_default = ?,
          onboarded = ?
         WHERE id = ?`
      ).run(
        JSON.stringify(onboardingAnswers),
        currentRung,
        weanStage,
        weanCleanReps,
        streak,
        longestStreak,
        lastRepDate,
        reminderTime,
        cameraDefault,
        onboarded,
        user.id
      );

      ensureLadderRows(user.id);
      const ladderCounts = Array.isArray(profile.ladderCounts) ? profile.ladderCounts : [];
      for (let i = 0; i < RUNG_CONFIG.length; i++) {
        const cnt = Math.max(0, Number(ladderCounts[i]) || 0);
        db.prepare('UPDATE ladder_state SET clean_reps_at_rung = ? WHERE user_id = ? AND rung = ?').run(
          cnt,
          user.id,
          i + 1
        );
      }

      const unlockedMilestones = Array.isArray(profile.unlockedMilestones) ? profile.unlockedMilestones : [];
      const celebratedSet = new Set(
        (Array.isArray(profile.celebratedMilestones) ? profile.celebratedMilestones : []).map((n) => Number(n))
      );
      for (const m of unlockedMilestones) {
        const days = Math.round(Number(m) || 0);
        if (days > 0) {
          db.prepare(
            `INSERT OR IGNORE INTO streak_milestones (user_id, milestone_days, unlocked_at, celebrated)
             VALUES (?, ?, ?, ?)`
          ).run(user.id, days, new Date().toISOString(), celebratedSet.has(days) ? 1 : 0);
        }
      }

      for (const r of reps.slice(0, 500)) {
        const repId = typeof r.id === 'string' && r.id ? r.id.slice(0, 128) : crypto.randomUUID();
        const promptText = typeof r.promptText === 'string' ? r.promptText.slice(0, 500) : 'Speaking rep';
        const transcript = typeof r.transcript === 'string' ? r.transcript.slice(0, 30000) : '';
        const durationSec = Math.max(1, Math.min(1800, Number(r.durationSec) || 60));
        const targetDurationSec = Math.max(10, Math.min(1500, Number(r.targetDurationSec) || 60));
        const wordCount = Math.max(0, Number(r.wordCount) || 0);
        const wpm = Math.max(0, Number(r.wpm) || 0);
        const fillerCount = Math.max(0, Number(r.fillerCount) || 0);
        const longestPauseSec = Math.max(0, Number(r.longestPauseSec) || 0);
        const fw = typeof r.frameworkUsed === 'string' && ['prep', 'what_so_what', 'story_arc', 'pas'].includes(r.frameworkUsed)
          ? r.frameworkUsed
          : 'prep';
        const beatsHit = Array.isArray(r.beatsHit) ? r.beatsHit : [];
        const beatsMissed = Array.isArray(r.beatsMissed) ? r.beatsMissed : [];
        const coachFix = typeof r.coachFix === 'string' ? r.coachFix : '';
        const coachExample = typeof r.coachExample === 'string' ? r.coachExample : '';
        const targetFixId = typeof r.targetFixId === 'string' && r.targetFixId ? r.targetFixId : null;
        const fixAppliedNum = Number(r.fixApplied);
        const fixApplied = fixAppliedNum === 1 ? 1 : fixAppliedNum === 0 ? 0 : null;
        const fixEvalNote = typeof r.fixEvalNote === 'string' ? r.fixEvalNote : '';
        const analysisStatus = r.analysisStatus === 'failed' ? 'failed' : 'ok';
        const analysisError = typeof r.analysisError === 'string' && r.analysisError ? r.analysisError : null;
        const coachingStatus =
          analysisStatus === 'failed'
            ? 'pending'
            : transcript && !coachFix
            ? 'failed'
            : 'ok';
        const coachingError =
          coachingStatus === 'failed' ? 'Feedback unavailable — your transcript was saved.' : null;
        const repStatus = analysisStatus === 'failed' ? 'FAILED' : 'DONE';
        const weanStageUsed = [1, 2, 3].includes(Number(r.weanStageUsed)) ? Number(r.weanStageUsed) : 3;
        const completed = Boolean(r.completed) ? 1 : 0;
        const createdAtIso = typeof r.createdAtIso === 'string' && r.createdAtIso ? r.createdAtIso : new Date().toISOString();

        db.prepare(
          `INSERT OR IGNORE INTO reps (
            id, user_id, prompt_id, idea_id, script_id, prompt_text, audio_path, audio_mime,
            waveform_peaks, transcript, duration_sec, target_duration_sec, word_count,
            wpm, filler_count, filler_list, longest_pause_sec, framework_used,
            framework_beats_hit, script_recall, coach_fix, coach_example,
            target_fix_id, target_fix_text, fix_applied, fix_eval_note,
            status, analysis_status, analysis_error, coaching_status, coaching_error,
            wean_stage_used, completed, created_at
          ) VALUES (?, ?, NULL, NULL, NULL, ?, NULL, NULL, '[]', ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, NULL, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          repId,
          user.id,
          promptText,
          transcript,
          durationSec,
          targetDurationSec,
          wordCount,
          wpm,
          fillerCount,
          longestPauseSec,
          fw,
          JSON.stringify({ beats_hit: beatsHit, beats_missed: beatsMissed }),
          coachFix,
          coachExample,
          targetFixId,
          fixApplied,
          fixEvalNote,
          repStatus,
          analysisStatus,
          analysisError,
          coachingStatus,
          coachingError,
          weanStageUsed,
          completed,
          createdAtIso
        );
      }

      for (const f of coachFixes.slice(0, 500)) {
        const fixId = typeof f.id === 'string' && f.id ? f.id.slice(0, 128) : crypto.randomUUID();
        const sourceRepId = typeof f.sourceRepId === 'string' && f.sourceRepId ? f.sourceRepId : null;
        const promptText = typeof f.promptText === 'string' ? f.promptText : '';
        const coachFix = typeof f.coachFix === 'string' ? f.coachFix : '';
        if (!coachFix) continue;
        const coachExample = typeof f.coachExample === 'string' ? f.coachExample : '';
        const fw = typeof f.frameworkUsed === 'string' && ['prep', 'what_so_what', 'story_arc', 'pas'].includes(f.frameworkUsed)
          ? f.frameworkUsed
          : 'prep';
        const practiceCount = Math.max(0, Number(f.practiceCount) || 0);
        const appliedCount = Math.max(0, Number(f.appliedCount) || 0);
        const lastPracticedAt = typeof f.lastPracticedAtIso === 'string' && f.lastPracticedAtIso ? f.lastPracticedAtIso : null;
        const lastDrillDurationSec = Number(f.lastDrillDurationSec) > 0 ? Number(f.lastDrillDurationSec) : null;
        const lastAppliedNum = Number(f.lastDrillApplied);
        const lastDrillApplied = lastAppliedNum === 1 ? 1 : lastAppliedNum === 0 ? 0 : null;
        const lastDrillFeedback = typeof f.lastDrillFeedback === 'string' ? f.lastDrillFeedback : '';
        const resolved = Boolean(f.resolved) ? 1 : 0;
        const createdAtIso = typeof f.createdAtIso === 'string' && f.createdAtIso ? f.createdAtIso : new Date().toISOString();

        db.prepare(
          `INSERT OR IGNORE INTO coach_fixes (
            id, user_id, source_rep_id, prompt_text, coach_fix, coach_example, framework_used,
            practice_count, applied_count, last_practiced_at, last_drill_duration_sec,
            last_drill_applied, last_drill_feedback, resolved, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          fixId,
          user.id,
          sourceRepId,
          promptText,
          coachFix,
          coachExample,
          fw,
          practiceCount,
          appliedCount,
          lastPracticedAt,
          lastDrillDurationSec,
          lastDrillApplied,
          lastDrillFeedback,
          resolved,
          createdAtIso
        );
      }

      for (const idea of ideas.slice(0, 300)) {
        const ideaId = typeof idea.id === 'string' && idea.id ? idea.id.slice(0, 128) : crypto.randomUUID();
        const rawText = typeof idea.rawText === 'string' ? idea.rawText : '';
        const generatedPrompt = typeof idea.generatedPrompt === 'string' ? idea.generatedPrompt : '';
        if (!rawText || !generatedPrompt) continue;
        const createdAtIso = typeof idea.createdAtIso === 'string' && idea.createdAtIso ? idea.createdAtIso : new Date().toISOString();
        db.prepare(
          `INSERT OR IGNORE INTO ideas (id, user_id, raw_text, generated_prompt, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(ideaId, user.id, rawText, generatedPrompt, createdAtIso);
      }

      for (const s of scripts.slice(0, 200)) {
        const scriptId = typeof s.id === 'string' && s.id ? s.id.slice(0, 128) : crypto.randomUUID();
        const title = typeof s.title === 'string' ? s.title : 'Untitled script';
        const content = typeof s.content === 'string' ? s.content : '';
        if (!content) continue;
        const wordCount = Math.max(0, Number(s.wordCount) || 0);
        const estSec = Math.max(10, Number(s.estimatedDurationSec) || 60);
        const cueBullets = Array.isArray(s.cueBullets) ? s.cueBullets : [];
        const bestRecallRaw = Number(s.bestRecallPct);
        const bestRecallPct = bestRecallRaw >= 0 ? bestRecallRaw : null;
        const attempts = Math.max(0, Number(s.attempts) || 0);
        const createdAtIso = typeof s.createdAtIso === 'string' && s.createdAtIso ? s.createdAtIso : new Date().toISOString();
        db.prepare(
          `INSERT OR IGNORE INTO scripts (
            id, user_id, title, content, word_count, estimated_duration_sec, cue_bullets, best_recall_pct, attempts, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(scriptId, user.id, title, content, wordCount, estSec, JSON.stringify(cueBullets), bestRecallPct, attempts, createdAtIso);
      }
    });

    restoreTx();
    const dashboard = buildDashboardState(user.id);
    res.json({ restored: true, dashboard });
  });

  app.post('/api/session/logout', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    res.clearCookie('riff_session', { path: '/', sameSite: 'none', secure: true });
    res.json({ ok: true });
  });

  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const dashboard = buildDashboardState(req.user!.id);
    res.json(dashboard);
  });

  app.post('/api/onboarding', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const answers = Array.isArray(req.body?.answers)
      ? req.body.answers.filter((a: unknown) => typeof a === 'string').slice(0, 10)
      : [];
    const requestedRung = Number(req.body?.startingRung);
    const startingRung =
      Number.isInteger(requestedRung) && requestedRung >= 1 && requestedRung <= 3 ? requestedRung : 3;

    db.prepare(
      `UPDATE users SET onboarding_answers = ?, current_rung = ?, onboarded = 1 WHERE id = ?`
    ).run(JSON.stringify(answers), startingRung, req.user!.id);

    ensureLadderRows(req.user!.id);
    const dashboard = buildDashboardState(req.user!.id);
    res.json(dashboard);
  });

  // Submit a speaking rep via multipart/form-data (returns <2s; async worker handles transcode + transcribe + coach)
  const handleSubmitRep = (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const uploadStartMs = Date.now();
    const uploadedFile = req.file;

    const cleanupTempUpload = () => {
      if (uploadedFile?.path && fs.existsSync(uploadedFile.path)) {
        fs.unlink(uploadedFile.path, () => {});
      }
    };

    const clientRequestId =
      typeof req.body?.clientRequestId === 'string' && req.body.clientRequestId.trim()
        ? req.body.clientRequestId.trim().slice(0, 128)
        : null;

    if (clientRequestId) {
      const existingRow = db
        .prepare('SELECT * FROM reps WHERE user_id = ? AND client_request_id = ?')
        .get(user.id, clientRequestId) as Record<string, unknown> | undefined;
      if (existingRow) {
        cleanupTempUpload();
        const rep = mapRepRow(existingRow);
        enqueueRepJob(rep.id);
        const dashboard = buildDashboardState(user.id);
        res.status(202).json({ rep_id: rep.id, status: rep.status, rep, dashboard });
        return;
      }
    }

    if (!uploadedFile || !uploadedFile.size) {
      cleanupTempUpload();
      res.status(400).json({ error: 'Audio recording file is required.' });
      return;
    }

    const promptId = typeof req.body?.promptId === 'string' && req.body.promptId ? req.body.promptId : null;
    const ideaId = typeof req.body?.ideaId === 'string' && req.body.ideaId ? req.body.ideaId : null;
    const rawScriptId = typeof req.body?.scriptId === 'string' && req.body.scriptId ? req.body.scriptId : null;
    const rawTargetFixId = typeof req.body?.targetFixId === 'string' && req.body.targetFixId ? req.body.targetFixId : null;
    const promptText =
      typeof req.body?.promptText === 'string' && req.body.promptText.trim()
        ? req.body.promptText.trim().slice(0, 400)
        : 'Speak clearly for one minute without notes.';

    const rawMimeInput =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType
        : uploadedFile.mimetype || 'audio/webm';
    const rawMime = rawMimeInput.split(';')[0].trim().toLowerCase();
    const ext = ALLOWED_AUDIO_MIMES.get(rawMime) ?? 'webm';
    const safeMime = ALLOWED_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
    const bitrate = Math.max(0, Math.round(Number(req.body?.bitrate) || 40000));

    const durationSec = Math.max(1, Math.min(1800, Math.round(Number(req.body?.durationSec) || 0)));
    const targetDurationSec = Math.max(10, Math.min(1500, Math.round(Number(req.body?.targetDurationSec) || 60)));
    const longestPauseSec = Math.max(0, Math.min(targetDurationSec, Number(req.body?.longestPauseSec) || 0));
    const completedRaw = req.body?.completed;
    const completed = completedRaw === true || completedRaw === 'true' || completedRaw === '1';
    const weanStageUsed = ([1, 2, 3].includes(Number(req.body?.weanStageUsed))
      ? Number(req.body.weanStageUsed)
      : 3) as 1 | 2 | 3;

    const frameworkInput = typeof req.body?.frameworkId === 'string' ? req.body.frameworkId : 'prep';
    const frameworkUsed: FrameworkId = ['prep', 'what_so_what', 'story_arc', 'pas'].includes(frameworkInput)
      ? (frameworkInput as FrameworkId)
      : 'prep';

    const rawPeaksInput = parseJsonStringArray<unknown[]>(req.body?.waveformPeaks, []);
    const rawPeaks = Array.isArray(rawPeaksInput)
      ? rawPeaksInput.slice(0, 120).map((n) => Math.max(0.04, Math.min(1, Number(n) || 0.08)))
      : [];

    let targetScriptId: string | null = null;
    if (rawScriptId) {
      const foundScript = db
        .prepare('SELECT id FROM scripts WHERE id = ? AND user_id = ?')
        .get(rawScriptId, user.id) as { id: string } | undefined;
      if (foundScript) targetScriptId = foundScript.id;
    }

    let targetFix: { id: string; coach_fix: string } | null = null;
    if (rawTargetFixId) {
      const foundFix = db
        .prepare('SELECT id, coach_fix FROM coach_fixes WHERE id = ? AND user_id = ?')
        .get(rawTargetFixId, user.id) as { id: string; coach_fix: string } | undefined;
      if (foundFix) targetFix = foundFix;
    }

    const repId = crypto.randomUUID();
    const rawFilename = `${repId}-raw.${ext}`;
    const destPath = safeAudioPath(rawFilename);
    const nowIso = new Date().toISOString();

    const saveUploadTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO reps (
          id, user_id, prompt_id, idea_id, script_id, prompt_text,
          audio_path, raw_audio_path, audio_mime, original_audio_mime,
          waveform_peaks, transcript, duration_sec, target_duration_sec,
          word_count, wpm, filler_count, filler_list, longest_pause_sec,
          framework_used, framework_beats_hit, coach_fix, coach_example,
          target_fix_id, target_fix_text, status, analysis_status,
          coaching_status, client_request_id, wean_stage_used, completed, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, '', ?, ?, 0, 0, 0, '[]', ?, ?, '{"beats_hit":[],"beats_missed":[]}', '', '', ?, ?, 'RECORDED', 'ok', 'pending', ?, ?, ?, ?)`
      ).run(
        repId,
        user.id,
        promptId,
        ideaId,
        targetScriptId,
        promptText,
        safeMime,
        rawMimeInput,
        JSON.stringify(rawPeaks),
        durationSec,
        targetDurationSec,
        Math.round(longestPauseSec * 10) / 10,
        frameworkUsed,
        targetFix ? targetFix.id : null,
        targetFix ? targetFix.coach_fix : '',
        clientRequestId,
        weanStageUsed,
        completed ? 1 : 0,
        nowIso
      );

      logRepEvent(repId, 'upload_start', {
        audio_size_bytes: uploadedFile.size,
        mime_type: rawMimeInput,
        bitrate,
      });

      const uploadLock = acquireStageLock(repId, 'upload', 1);
      try {
        fs.renameSync(uploadedFile.path, destPath);
      } catch {
        fs.copyFileSync(uploadedFile.path, destPath);
        cleanupTempUpload();
      }

      db.prepare(
        `UPDATE reps SET status = 'UPLOADED', audio_path = ?, raw_audio_path = ? WHERE id = ?`
      ).run(rawFilename, rawFilename, repId);

      if (uploadLock.acquired) {
        completeStageLock(uploadLock.idempotencyKey, 'completed');
      }

      logRepEvent(repId, 'upload_done', {
        latency_ms: Date.now() - uploadStartMs,
        original_mime_type: rawMimeInput,
        transcoded_format: 'queued:audio/wav (16kHz mono pcm_s16le)',
      });
    });

    try {
      saveUploadTx();
    } catch (err) {
      cleanupTempUpload();
      console.error('Failed to persist uploaded rep:', err);
      res.status(500).json({ error: 'Could not save uploaded recording.' });
      return;
    }

    prunePreviousRepAudioForUser(user.id, repId);
    enqueueRepJob(repId);

    const savedRepRow = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown>;
    const rep = mapRepRow(savedRepRow);
    const dashboard = buildDashboardState(user.id);

    res.status(202).json({ rep_id: repId, status: rep.status, rep, dashboard });
  };

  app.post('/api/reps', verifyMutationOriginOrHeader, requireAuth, uploadRateLimit, audioUpload.single('audio'), handleSubmitRep);
  app.post('/reps', verifyMutationOriginOrHeader, requireAuth, uploadRateLimit, audioUpload.single('audio'), handleSubmitRep);

  // Poll a rep's current async pipeline status & saved outputs
  const handleGetRep = (req: AuthedRequest, res: Response) => {
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT * FROM reps WHERE id = ? AND user_id = ?')
      .get(repId, req.user!.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Rep not found.' });
      return;
    }
    const rep = mapRepRow(row);
    res.json({ rep_id: rep.id, status: rep.status, rep });
  };

  app.get('/api/reps/:id', requireAuth, handleGetRep);
  app.get('/reps/:id', requireAuth, handleGetRep);

  // Inspect structured rep pipeline events for debugging
  const handleGetRepEvents = (req: AuthedRequest, res: Response) => {
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT id, user_id, status FROM reps WHERE id = ? AND user_id = ?')
      .get(repId, req.user!.id) as { id: string; user_id: string; status: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Rep not found.' });
      return;
    }
    const events = getRepEvents(repId);
    res.json({ rep_id: repId, status: row.status, events });
  };

  app.get('/api/reps/:id/events', requireAuth, handleGetRepEvents);
  app.get('/reps/:id/events', requireAuth, handleGetRepEvents);

  // Stream stored audio securely
  const handleGetRepAudio = (req: AuthedRequest, res: Response) => {
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT user_id, audio_path, wav_audio_path, raw_audio_path, audio_mime FROM reps WHERE id = ?')
      .get(repId) as {
      user_id: string;
      audio_path: string | null;
      wav_audio_path: string | null;
      raw_audio_path: string | null;
      audio_mime: string | null;
    } | undefined;

    if (!row || row.user_id !== req.user!.id) {
      res.status(404).json({ error: 'Recording not found.' });
      return;
    }

    const candidates = [row.wav_audio_path, row.audio_path, row.raw_audio_path].filter(
      (v): v is string => Boolean(v)
    );
    if (candidates.length === 0) {
      res.status(404).json({ error: 'Audio file unavailable.' });
      return;
    }

    for (const candidate of candidates) {
      try {
        const filePath = safeAudioPath(candidate);
        if (fs.existsSync(filePath)) {
          const isWav = candidate.toLowerCase().endsWith('.wav');
          res.type(isWav ? 'audio/wav' : row.audio_mime || 'audio/webm');
          res.sendFile(filePath);
          return;
        }
      } catch {
        // try next candidate
      }
    }
    res.status(404).json({ error: 'Audio file missing.' });
  };

  app.get('/api/reps/:id/audio', requireAuth, handleGetRepAudio);
  app.get('/reps/:id/audio', requireAuth, handleGetRepAudio);

  // Synthesize or serve cached spoken audio for a rep's coach example
  app.get('/api/reps/:id/coach-audio', requireAuth, ttsRateLimit, async (req: AuthedRequest, res) => {
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT id, user_id, coach_example FROM reps WHERE id = ? AND user_id = ?')
      .get(repId, req.user!.id) as { id: string; user_id: string; coach_example: string | null } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Rep not found.' });
      return;
    }
    const text = String(row.coach_example || '').trim();
    if (!text) {
      res.status(404).json({ error: 'No coach example available for this rep.' });
      return;
    }

    const textHash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
    const cachePath = safeAudioPath(`tts-rep-${repId}-${textHash}.wav`);
    if (fs.existsSync(cachePath)) {
      res.type('audio/wav');
      res.sendFile(cachePath);
      return;
    }

    try {
      const wavBuffer = await synthesizeCoachExampleSpeech(text);
      fs.writeFileSync(cachePath, wavBuffer);
      res.type('audio/wav');
      res.send(wavBuffer);
    } catch (err) {
      console.error('Coach example TTS failed:', err);
      res.status(503).json({ error: 'Spoken example audio is temporarily unavailable.' });
    }
  });

  // Synthesize or serve cached spoken audio for a saved coach fix's example
  app.get('/api/fixes/:id/example-audio', requireAuth, ttsRateLimit, async (req: AuthedRequest, res) => {
    const fixId = String(req.params.id || '');
    const row = db
      .prepare('SELECT id, user_id, coach_example FROM coach_fixes WHERE id = ? AND user_id = ?')
      .get(fixId, req.user!.id) as { id: string; user_id: string; coach_example: string | null } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Coach fix not found.' });
      return;
    }
    const text = String(row.coach_example || '').trim();
    if (!text) {
      res.status(404).json({ error: 'No example answer available for this fix.' });
      return;
    }

    const textHash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
    const cachePath = safeAudioPath(`tts-fix-${fixId}-${textHash}.wav`);
    if (fs.existsSync(cachePath)) {
      res.type('audio/wav');
      res.sendFile(cachePath);
      return;
    }

    try {
      const wavBuffer = await synthesizeCoachExampleSpeech(text);
      fs.writeFileSync(cachePath, wavBuffer);
      res.type('audio/wav');
      res.send(wavBuffer);
    } catch (err) {
      console.error('Fix example TTS failed:', err);
      res.status(503).json({ error: 'Spoken example audio is temporarily unavailable.' });
    }
  });

  // Update a rep's topic header manually
  app.patch('/api/reps/:id', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const repId = String(req.params.id || '');
    const rawTitle = typeof req.body?.promptText === 'string' ? req.body.promptText.trim() : '';
    if (!rawTitle || rawTitle.length < 2) {
      res.status(400).json({ error: 'Enter a topic title (at least 2 characters).' });
      return;
    }
    const promptText = rawTitle.slice(0, 400);
    const existing = db
      .prepare('SELECT id, user_id FROM reps WHERE id = ?')
      .get(repId) as { id: string; user_id: string } | undefined;

    if (!existing || existing.user_id !== req.user!.id) {
      res.status(404).json({ error: 'Rep not found.' });
      return;
    }

    db.prepare('UPDATE reps SET prompt_text = ? WHERE id = ? AND user_id = ?').run(
      promptText,
      repId,
      req.user!.id
    );

    const updatedRow = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown>;
    const rep = mapRepRow(updatedRow);
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ rep, dashboard });
  });

  // Retry ONLY the coaching step using the already-saved transcript & metrics (never re-runs upload or transcription)
  const handleRetryFeedback = (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT * FROM reps WHERE id = ? AND user_id = ?')
      .get(repId, user.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Recording not found.' });
      return;
    }

    const transcript = String(row.transcript || '').trim();
    if (!transcript) {
      res.status(400).json({ error: 'No saved transcript is available. Retry analysis from transcription instead.' });
      return;
    }

    const currentStatus = String(row.status || 'DONE');
    if (isRepJobActive(repId) || ['RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED'].includes(currentStatus)) {
      const rep = mapRepRow(row);
      const dashboard = buildDashboardState(user.id);
      res.status(202).json({ rep_id: repId, status: rep.status, rep, dashboard });
      return;
    }

    db.prepare(
      `UPDATE reps SET
        coach_generation = coach_generation + 1,
        status = 'TRANSCRIBED',
        coaching_status = 'pending',
        coaching_error = NULL
       WHERE id = ? AND user_id = ?`
    ).run(repId, user.id);

    enqueueRepJob(repId);

    const updatedRow = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown>;
    const rep = mapRepRow(updatedRow);
    const dashboard = buildDashboardState(user.id);
    res.status(202).json({ rep_id: repId, status: rep.status, rep, dashboard });
  };

  app.post('/api/reps/:id/retry-feedback', verifyMutationOriginOrHeader, requireAuth, aiRetryRateLimit, handleRetryFeedback);
  app.post('/reps/:id/retry-feedback', verifyMutationOriginOrHeader, requireAuth, aiRetryRateLimit, handleRetryFeedback);

  // Retry from transcription step using saved audio (non-blocking async job)
  const handleRetryAnalyze = (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const repId = String(req.params.id || '');
    const row = db
      .prepare('SELECT * FROM reps WHERE id = ? AND user_id = ?')
      .get(repId, user.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Recording not found.' });
      return;
    }

    const candidates = [row.wav_audio_path, row.raw_audio_path, row.audio_path].filter(
      (v): v is string => Boolean(v)
    );
    const hasAudio = candidates.some((c) => {
      try {
        return fs.existsSync(safeAudioPath(c));
      } catch {
        return false;
      }
    });

    if (!hasAudio) {
      res.status(400).json({ error: 'No saved audio file is available to re-analyze.' });
      return;
    }

    const currentStatus = String(row.status || 'DONE');
    if (isRepJobActive(repId) || ['RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED'].includes(currentStatus)) {
      const rep = mapRepRow(row);
      const dashboard = buildDashboardState(user.id);
      res.status(202).json({ rep_id: repId, status: rep.status, rep, dashboard });
      return;
    }

    db.prepare(
      `UPDATE reps SET
        transcribe_generation = transcribe_generation + 1,
        coach_generation = coach_generation + 1,
        status = 'UPLOADED',
        analysis_status = 'ok',
        analysis_error = NULL,
        coaching_status = 'pending',
        coaching_error = NULL,
        transcript_source = NULL
       WHERE id = ? AND user_id = ?`
    ).run(repId, user.id);

    enqueueRepJob(repId);

    const updatedRow = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown>;
    const rep = mapRepRow(updatedRow);
    const dashboard = buildDashboardState(user.id);
    res.status(202).json({ rep_id: repId, status: rep.status, rep, dashboard });
  };

  app.post('/api/reps/:id/analyze', verifyMutationOriginOrHeader, requireAuth, aiRetryRateLimit, handleRetryAnalyze);
  app.post('/reps/:id/analyze', verifyMutationOriginOrHeader, requireAuth, aiRetryRateLimit, handleRetryAnalyze);

  // Delete all recordings for user
  app.delete('/api/reps', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const rows = db
      .prepare('SELECT id, audio_path, raw_audio_path, wav_audio_path FROM reps WHERE user_id = ?')
      .all(userId) as { id: string; audio_path: string | null; raw_audio_path: string | null; wav_audio_path: string | null }[];

    const diskFiles = fs.existsSync(UPLOADS_DIR) ? fs.readdirSync(UPLOADS_DIR) : [];
    for (const r of rows) {
      for (const p of [r.audio_path, r.raw_audio_path, r.wav_audio_path]) {
        if (p) {
          try {
            const fp = safeAudioPath(p);
            if (fs.existsSync(fp)) fs.unlinkSync(fp);
          } catch {
            // ignore cleanup failures
          }
        }
      }
      for (const f of diskFiles) {
        if (f.startsWith(`tts-rep-${r.id}-`)) {
          try {
            fs.unlinkSync(safeAudioPath(f));
          } catch {
            // ignore
          }
        }
      }
    }

    db.prepare('DELETE FROM reps WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM streak_milestones WHERE user_id = ?').run(userId);
    db.prepare('UPDATE ladder_state SET clean_reps_at_rung = 0 WHERE user_id = ?').run(userId);
    db.prepare('UPDATE users SET streak = 0, last_rep_date = NULL, wean_clean_reps = 0 WHERE id = ?').run(userId);

    const dashboard = buildDashboardState(userId);
    res.json({ ok: true, dashboard });
  });

  // Coach Fixes Vault: toggle mastered status or delete a saved coach fix
  app.patch('/api/fixes/:id', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const fixId = String(req.params.id || '');
    const resolved = Boolean(req.body?.resolved);
    const existing = db
      .prepare('SELECT id FROM coach_fixes WHERE id = ? AND user_id = ?')
      .get(fixId, req.user!.id) as { id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Coach fix not found.' });
      return;
    }

    db.prepare('UPDATE coach_fixes SET resolved = ? WHERE id = ? AND user_id = ?').run(
      resolved ? 1 : 0,
      fixId,
      req.user!.id
    );
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ ok: true, dashboard });
  });

  app.delete('/api/fixes/:id', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const fixId = String(req.params.id || '');
    const fixRow = db
      .prepare('SELECT source_rep_id FROM coach_fixes WHERE id = ? AND user_id = ?')
      .get(fixId, req.user!.id) as { source_rep_id: string | null } | undefined;

    if (fixRow?.source_rep_id) {
      db.prepare('UPDATE reps SET fix_dismissed = 1 WHERE id = ? AND user_id = ?').run(
        fixRow.source_rep_id,
        req.user!.id
      );
    }

    db.prepare('DELETE FROM coach_fixes WHERE id = ? AND user_id = ?').run(fixId, req.user!.id);

    if (fs.existsSync(UPLOADS_DIR)) {
      for (const f of fs.readdirSync(UPLOADS_DIR)) {
        if (f.startsWith(`tts-fix-${fixId}-`)) {
          try {
            fs.unlinkSync(safeAudioPath(f));
          } catch {
            // ignore
          }
        }
      }
    }

    const dashboard = buildDashboardState(req.user!.id);
    res.json({ ok: true, dashboard });
  });

  // Acknowledge celebrated streak milestone
  app.post('/api/streak/acknowledge', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const milestoneDays = Math.max(1, Math.round(Number(req.body?.milestoneDays) || 0));
    if (!milestoneDays) {
      res.status(400).json({ error: 'Invalid milestone.' });
      return;
    }
    acknowledgeStreakMilestone(db, req.user!.id, milestoneDays);
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ ok: true, dashboard });
  });

  // Idea Inbox: create idea from text or voice note
  app.post('/api/ideas', verifyMutationOriginOrHeader, requireAuth, aiPromptRateLimit, async (req: AuthedRequest, res) => {
    const user = req.user!;

    let rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.split(';')[0].trim() : 'audio/webm';

    if (!rawText && audioBase64) {
      try {
        rawText = await transcribeAudio(audioBase64, mimeType);
      } catch (err) {
        console.error('Voice idea transcription failed:', err);
        res.status(422).json({ error: 'Could not transcribe voice note. Try typing it instead.' });
        return;
      }
    }

    if (!rawText || rawText.length < 2) {
      res.status(400).json({ error: 'Enter an idea or topic first.' });
      return;
    }

    const rungCfg = RUNG_CONFIG.find((r) => r.rung === user.current_rung) ?? RUNG_CONFIG[2];
    let generatedPrompt = '';
    try {
      generatedPrompt = await convertIdeaToPrompt(rawText.slice(0, 500), rungCfg.durationSec);
    } catch {
      generatedPrompt = `Explain ${rawText.slice(0, 100)} out loud, no notes, ${rungCfg.durationSec} seconds.`;
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO ideas (id, user_id, raw_text, generated_prompt, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, user.id, rawText.slice(0, 500), generatedPrompt, nowIso);

    const dashboard = buildDashboardState(user.id);
    res.status(201).json({ ideaId: id, generatedPrompt, dashboard });
  });

  app.delete('/api/ideas/:id', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const ideaId = String(req.params.id || '');
    db.prepare('DELETE FROM ideas WHERE id = ? AND user_id = ?').run(ideaId, req.user!.id);
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ ok: true, dashboard });
  });

  // Scripts Library: upload or paste scripts to memorize without looking
  app.post('/api/scripts', verifyMutationOriginOrHeader, requireAuth, aiPromptRateLimit, async (req: AuthedRequest, res) => {
    const titleRaw = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const contentRaw = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!contentRaw || contentRaw.length < 10) {
      res.status(400).json({ error: 'Paste or upload a script with at least a couple of sentences.' });
      return;
    }

    const content = contentRaw.slice(0, 15000);
    const title = (titleRaw || content.split(/[.!?\n]/)[0] || 'Untitled script').trim().slice(0, 120);
    const words = content.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    const estSec = Math.max(30, Math.min(180, Math.round(((wordCount / 135) * 60) / 15) * 15));

    let cueBullets: string[] = [];
    try {
      cueBullets = await condenseScriptToBullets(content.slice(0, 4000));
    } catch {
      cueBullets = [];
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO scripts (
        id, user_id, title, content, word_count, estimated_duration_sec, cue_bullets, best_recall_pct, attempts, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`
    ).run(id, req.user!.id, title, content, wordCount, estSec, JSON.stringify(cueBullets), nowIso);

    const dashboard = buildDashboardState(req.user!.id);
    res.status(201).json({ scriptId: id, dashboard });
  });

  app.delete('/api/scripts/:id', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const scriptId = String(req.params.id || '');
    db.prepare('DELETE FROM scripts WHERE id = ? AND user_id = ?').run(scriptId, req.user!.id);
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ ok: true, dashboard });
  });

  // Script Wean Mode: condense script into bullets + stage graduation
  app.post('/api/wean/bullets', verifyMutationOriginOrHeader, requireAuth, aiPromptRateLimit, async (req: AuthedRequest, res) => {
    const scriptText = typeof req.body?.scriptText === 'string' ? req.body.scriptText.trim() : '';
    if (!scriptText) {
      res.status(400).json({ error: 'Paste a script to condense into bullet cues.' });
      return;
    }
    const bullets = await condenseScriptToBullets(scriptText.slice(0, 4000));
    res.json({ bullets });
  });

  app.post('/api/wean/stage', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const stage = Number(req.body?.stage);
    if (![1, 2, 3].includes(stage)) {
      res.status(400).json({ error: 'Stage must be 1, 2, or 3.' });
      return;
    }
    db.prepare('UPDATE users SET wean_stage = ?, wean_clean_reps = 0 WHERE id = ?').run(stage, req.user!.id);
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ dashboard });
  });

  // Settings
  app.patch('/api/settings', verifyMutationOriginOrHeader, requireAuth, (req: AuthedRequest, res) => {
    const reminderTime =
      typeof req.body?.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(req.body.reminderTime)
        ? req.body.reminderTime
        : req.user!.reminder_time;
    const cameraDefault =
      typeof req.body?.cameraDefault === 'boolean' ? (req.body.cameraDefault ? 1 : 0) : req.user!.camera_default ? 1 : 0;

    db.prepare('UPDATE users SET reminder_time = ?, camera_default = ? WHERE id = ?').run(
      reminderTime,
      cameraDefault,
      req.user!.id
    );
    const dashboard = buildDashboardState(req.user!.id);
    res.json({ dashboard });
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'code' in err) {
      const code = String((err as { code?: unknown }).code || '');
      if (code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Audio recording exceeds the 45 MB limit.' });
        return;
      }
      if (code.startsWith('LIMIT_')) {
        res.status(400).json({ error: 'Invalid audio upload payload.' });
        return;
      }
    }
    if (err instanceof Error) {
      console.error('Unhandled server error:', err);
      res.status(500).json({ error: 'Server request failed.' });
      return;
    }
    next();
  });

  // Vite dev middleware or static dist serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  resumeUnfinishedReps();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Riff server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Riff server:', err);
  process.exit(1);
});
