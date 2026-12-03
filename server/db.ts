import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { RUNG_CONFIG, SEED_PROMPTS } from './prompts.ts';
import { reconcileStreakFromHistory } from './streak.ts';
import type {
  CoachFixItem,
  CoachingStatus,
  DailyTrendPoint,
  DashboardState,
  FillerOccurrence,
  FrameworkCheck,
  FrameworkId,
  IdeaItem,
  LadderRungInfo,
  PromptItem,
  RepEvent,
  RepPipelineStatus,
  RepRecord,
  ScriptItem,
  ScriptRecallResult,
  TranscriptSource,
  UserProfile,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'recordings');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'riff.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    onboarding_answers TEXT NOT NULL DEFAULT '[]',
    current_rung INTEGER NOT NULL DEFAULT 3,
    wean_stage INTEGER NOT NULL DEFAULT 1,
    wean_clean_reps INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0,
    longest_streak INTEGER NOT NULL DEFAULT 0,
    last_rep_date TEXT,
    reminder_time TEXT NOT NULL DEFAULT '09:00',
    camera_default INTEGER NOT NULL DEFAULT 0,
    plan TEXT NOT NULL DEFAULT 'free',
    onboarded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prompts (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    category TEXT NOT NULL,
    difficulty INTEGER NOT NULL DEFAULT 2
  );

  CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    raw_text TEXT NOT NULL,
    generated_prompt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reps (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    prompt_id TEXT,
    idea_id TEXT,
    prompt_text TEXT NOT NULL,
    audio_path TEXT,
    audio_mime TEXT,
    waveform_peaks TEXT NOT NULL DEFAULT '[]',
    transcript TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    target_duration_sec INTEGER NOT NULL DEFAULT 60,
    word_count INTEGER NOT NULL DEFAULT 0,
    wpm INTEGER NOT NULL DEFAULT 0,
    filler_count INTEGER NOT NULL DEFAULT 0,
    filler_list TEXT NOT NULL DEFAULT '[]',
    longest_pause_sec REAL NOT NULL DEFAULT 0,
    framework_used TEXT NOT NULL DEFAULT 'prep',
    framework_beats_hit TEXT NOT NULL DEFAULT '{"beats_hit":[],"beats_missed":[]}',
    coach_fix TEXT NOT NULL DEFAULT '',
    analysis_status TEXT NOT NULL DEFAULT 'ok',
    wean_stage_used INTEGER NOT NULL DEFAULT 3,
    completed INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ladder_state (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rung INTEGER NOT NULL,
    clean_reps_at_rung INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, rung)
  );

  CREATE TABLE IF NOT EXISTS streak_milestones (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    milestone_days INTEGER NOT NULL,
    unlocked_at TEXT NOT NULL,
    celebrated INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, milestone_days)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    word_count INTEGER NOT NULL DEFAULT 0,
    estimated_duration_sec INTEGER NOT NULL DEFAULT 60,
    cue_bullets TEXT NOT NULL DEFAULT '[]',
    best_recall_pct INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS coach_fixes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_rep_id TEXT REFERENCES reps(id) ON DELETE SET NULL,
    prompt_text TEXT NOT NULL,
    coach_fix TEXT NOT NULL,
    coach_example TEXT NOT NULL DEFAULT '',
    framework_used TEXT NOT NULL DEFAULT 'prep',
    practice_count INTEGER NOT NULL DEFAULT 0,
    applied_count INTEGER NOT NULL DEFAULT 0,
    last_practiced_at TEXT,
    last_drill_duration_sec INTEGER,
    last_drill_applied INTEGER,
    last_drill_feedback TEXT NOT NULL DEFAULT '',
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rep_events (
    id TEXT PRIMARY KEY,
    rep_id TEXT NOT NULL REFERENCES reps(id) ON DELETE CASCADE,
    timestamp TEXT NOT NULL,
    stage TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}'
  );

  CREATE INDEX IF NOT EXISTS idx_rep_events_rep_ts ON rep_events(rep_id, timestamp);

  CREATE TABLE IF NOT EXISTS rep_stage_locks (
    idempotency_key TEXT PRIMARY KEY,
    rep_id TEXT NOT NULL REFERENCES reps(id) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'running',
    started_at TEXT NOT NULL,
    completed_at TEXT,
    error_message TEXT
  );
`);

// Safe migrations for existing DBs
try {
  db.exec(`ALTER TABLE reps ADD COLUMN script_id TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN script_recall TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN analysis_error TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN coach_example TEXT NOT NULL DEFAULT ''`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN target_fix_id TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN target_fix_text TEXT NOT NULL DEFAULT ''`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN fix_applied INTEGER`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN fix_eval_note TEXT NOT NULL DEFAULT ''`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN fix_dismissed INTEGER NOT NULL DEFAULT 0`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN firebase_uid TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''`);
} catch {
  // column already exists
}
try {
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL`);
} catch {
  // index already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN status TEXT NOT NULL DEFAULT 'DONE'`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN coaching_status TEXT NOT NULL DEFAULT 'ok'`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN coaching_error TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN transcript_source TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN original_audio_mime TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN raw_audio_path TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN wav_audio_path TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN client_request_id TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN transcribe_generation INTEGER NOT NULL DEFAULT 1`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN coach_generation INTEGER NOT NULL DEFAULT 1`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE reps ADD COLUMN ladder_credited INTEGER NOT NULL DEFAULT 0`);
} catch {
  // column already exists
}
try {
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_reps_user_client_req ON reps(user_id, client_request_id) WHERE client_request_id IS NOT NULL`);
} catch {
  // index already exists
}

// Seed prompts deterministically
const upsertPrompt = db.prepare(`
  INSERT INTO prompts (id, text, category, difficulty)
  VALUES (@id, @text, @category, @difficulty)
  ON CONFLICT(id) DO UPDATE SET
    text = excluded.text,
    category = excluded.category,
    difficulty = excluded.difficulty
`);

const seedTx = db.transaction(() => {
  for (const p of SEED_PROMPTS) {
    upsertPrompt.run(p);
  }
});
seedTx();

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getTodayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getYesterdayDateStr(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function ensureLadderRows(userId: string) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO ladder_state (user_id, rung, clean_reps_at_rung)
    VALUES (?, ?, 0)
  `);
  for (const cfg of RUNG_CONFIG) {
    insert.run(userId, cfg.rung);
  }
}

export function mapUserRow(row: Record<string, unknown>): UserProfile {
  const firebaseUid = row.firebase_uid ? String(row.firebase_uid) : null;
  const rawEmail = row.email ? String(row.email) : null;
  return {
    id: String(row.id),
    onboarding_answers: safeJsonParse<string[]>(String(row.onboarding_answers || '[]'), []),
    current_rung: Number(row.current_rung) || 3,
    wean_stage: (Number(row.wean_stage) as 1 | 2 | 3) || 1,
    wean_clean_reps: Number(row.wean_clean_reps) || 0,
    streak: Number(row.streak) || 0,
    longest_streak: Number(row.longest_streak) || 0,
    last_rep_date: row.last_rep_date ? String(row.last_rep_date) : null,
    reminder_time: String(row.reminder_time || '09:00'),
    camera_default: Boolean(row.camera_default),
    plan: row.plan === 'premium' ? 'premium' : 'free',
    onboarded: Boolean(row.onboarded),
    firebase_uid: firebaseUid,
    email: firebaseUid ? rawEmail : null,
    display_name: row.display_name ? String(row.display_name) : '',
    avatar_url: row.avatar_url ? String(row.avatar_url) : '',
    created_at: String(row.created_at),
  };
}

export function computeRepFluencyScore(rep: Pick<RepRecord, 'analysis_status' | 'word_count' | 'duration_sec' | 'filler_count' | 'longest_pause_sec' | 'script_recall' | 'framework_beats_hit'>): number | null {
  if (rep.analysis_status !== 'ok' || rep.word_count <= 0 || rep.duration_sec <= 0) {
    return null;
  }

  // 1. Smooth flow / minimal filler clutter (0-40 pts)
  const fillersPerMin = rep.filler_count / Math.max(rep.duration_sec / 60, 1 / 60);
  const flowPts = Math.max(0, 40 - fillersPerMin * 5);

  // 2. Continuity / pause steadiness (0-30 pts)
  const pausePts = Math.max(0, 30 - Math.max(0, rep.longest_pause_sec - 1.2) * 6);

  // 3. Idea structure & coherence coverage (0-30 pts)
  let structurePts = 18;
  if (rep.script_recall) {
    structurePts = Math.round((rep.script_recall.recall_pct / 100) * 30);
  } else {
    const hits = rep.framework_beats_hit.beats_hit.length;
    const missed = rep.framework_beats_hit.beats_missed.length;
    const total = hits + missed;
    if (total > 0) {
      structurePts = Math.round((hits / total) * 30);
    }
  }

  const lengthScale = rep.word_count < 20 ? 0.65 + 0.35 * Math.min(1, rep.word_count / 20) : 1;
  const rawScore = (flowPts + pausePts + structurePts) * lengthScale;
  return Math.max(0, Math.min(100, Math.round(rawScore)));
}

export function mapRepRow(row: Record<string, unknown>): RepRecord {
  const rawStatus = String(row.status || 'DONE');
  const validStatuses: RepPipelineStatus[] = [
    'RECORDED',
    'UPLOADED',
    'TRANSCRIBED',
    'COACHED',
    'DONE',
    'FAILED',
  ];
  const status: RepPipelineStatus = validStatuses.includes(rawStatus as RepPipelineStatus)
    ? (rawStatus as RepPipelineStatus)
    : row.analysis_status === 'failed'
    ? 'FAILED'
    : 'DONE';

  const rawCoachingStatus = String(row.coaching_status || 'ok');
  const coaching_status: CoachingStatus =
    rawCoachingStatus === 'failed' || rawCoachingStatus === 'pending' ? rawCoachingStatus : 'ok';

  const rawSource = row.transcript_source ? String(row.transcript_source) : null;
  const transcript_source: TranscriptSource | null =
    rawSource === 'primary' || rawSource === 'fallback' ? rawSource : null;

  const hasAudio = Boolean(row.wav_audio_path || row.raw_audio_path || row.audio_path);

  const mapped: RepRecord = {
    id: String(row.id),
    user_id: String(row.user_id),
    prompt_id: row.prompt_id ? String(row.prompt_id) : null,
    idea_id: row.idea_id ? String(row.idea_id) : null,
    script_id: row.script_id ? String(row.script_id) : null,
    prompt_text: String(row.prompt_text),
    audio_url: hasAudio ? `/api/reps/${String(row.id)}/audio` : null,
    waveform_peaks: safeJsonParse<number[]>(String(row.waveform_peaks || '[]'), []),
    transcript: String(row.transcript || ''),
    transcript_source,
    original_audio_mime: row.original_audio_mime ? String(row.original_audio_mime) : null,
    duration_sec: Number(row.duration_sec) || 0,
    target_duration_sec: Number(row.target_duration_sec) || 60,
    word_count: Number(row.word_count) || 0,
    wpm: Number(row.wpm) || 0,
    filler_count: Number(row.filler_count) || 0,
    filler_list: safeJsonParse<FillerOccurrence[]>(String(row.filler_list || '[]'), []),
    longest_pause_sec: Number(row.longest_pause_sec) || 0,
    framework_used: (String(row.framework_used || 'prep') as FrameworkId),
    framework_beats_hit: safeJsonParse<FrameworkCheck>(
      String(row.framework_beats_hit || '{"beats_hit":[],"beats_missed":[]}'),
      { beats_hit: [], beats_missed: [] }
    ),
    script_recall: row.script_recall
      ? safeJsonParse<ScriptRecallResult | null>(String(row.script_recall), null)
      : null,
    coach_fix: String(row.coach_fix || ''),
    coach_example: String(row.coach_example || ''),
    target_fix_id: row.target_fix_id ? String(row.target_fix_id) : null,
    target_fix_text: row.target_fix_text ? String(row.target_fix_text) : null,
    fix_applied:
      row.fix_applied === null || row.fix_applied === undefined
        ? null
        : Boolean(row.fix_applied),
    fix_eval_note: row.fix_eval_note ? String(row.fix_eval_note) : null,
    status,
    analysis_status: row.analysis_status === 'failed' ? 'failed' : 'ok',
    analysis_error: row.analysis_error ? String(row.analysis_error) : null,
    coaching_status,
    coaching_error: row.coaching_error ? String(row.coaching_error) : null,
    wean_stage_used: ((Number(row.wean_stage_used) || 3) as 1 | 2 | 3),
    completed: Boolean(row.completed),
    created_at: String(row.created_at),
  };
  mapped.fluency_score = computeRepFluencyScore(mapped);
  return mapped;
}

export function logRepEvent(
  repId: string,
  stage: string,
  metadata: Record<string, unknown> = {}
): RepEvent {
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  db.prepare(
    `INSERT INTO rep_events (id, rep_id, timestamp, stage, metadata)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, repId, timestamp, stage, JSON.stringify(metadata));
  return { id, rep_id: repId, timestamp, stage, metadata };
}

export function getRepEvents(repId: string): RepEvent[] {
  const rows = db
    .prepare(
      `SELECT id, rep_id, timestamp, stage, metadata
       FROM rep_events
       WHERE rep_id = ?
       ORDER BY timestamp ASC, rowid ASC`
    )
    .all(repId) as {
    id: string;
    rep_id: string;
    timestamp: string;
    stage: string;
    metadata: string;
  }[];

  return rows.map((r) => ({
    id: r.id,
    rep_id: r.rep_id,
    timestamp: r.timestamp,
    stage: r.stage,
    metadata: safeJsonParse<Record<string, unknown>>(r.metadata, {}),
  }));
}

export function acquireStageLock(
  repId: string,
  stage: string,
  generation: number
): { acquired: boolean; idempotencyKey: string; existingState?: string } {
  const idempotencyKey = `${repId}:${stage}:v${generation}`;
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT state FROM rep_stage_locks WHERE idempotency_key = ?')
      .get(idempotencyKey) as { state: string } | undefined;

    if (existing) {
      if (existing.state === 'running' || existing.state === 'completed') {
        return { acquired: false, idempotencyKey, existingState: existing.state };
      }
      // Recoverable prior failure for same generation (e.g., server restart recovery)
      db.prepare(
        `UPDATE rep_stage_locks
         SET state = 'running', started_at = ?, completed_at = NULL, error_message = NULL
         WHERE idempotency_key = ?`
      ).run(nowIso, idempotencyKey);
      return { acquired: true, idempotencyKey };
    }

    db.prepare(
      `INSERT INTO rep_stage_locks (idempotency_key, rep_id, stage, state, started_at)
       VALUES (?, ?, ?, 'running', ?)`
    ).run(idempotencyKey, repId, stage, nowIso);
    return { acquired: true, idempotencyKey };
  });

  return tx();
}

export function completeStageLock(
  idempotencyKey: string,
  state: 'completed' | 'failed',
  errorMessage?: string
) {
  db.prepare(
    `UPDATE rep_stage_locks
     SET state = ?, completed_at = ?, error_message = ?
     WHERE idempotency_key = ?`
  ).run(state, new Date().toISOString(), errorMessage ?? null, idempotencyKey);
}

export function mapCoachFixRow(row: Record<string, unknown>): CoachFixItem {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    source_rep_id: row.source_rep_id ? String(row.source_rep_id) : null,
    prompt_text: String(row.prompt_text || ''),
    coach_fix: String(row.coach_fix || ''),
    coach_example: String(row.coach_example || ''),
    framework_used: (String(row.framework_used || 'prep') as FrameworkId),
    practice_count: Number(row.practice_count) || 0,
    applied_count: Number(row.applied_count) || 0,
    last_practiced_at: row.last_practiced_at ? String(row.last_practiced_at) : null,
    last_drill_duration_sec:
      row.last_drill_duration_sec === null || row.last_drill_duration_sec === undefined
        ? null
        : Number(row.last_drill_duration_sec),
    last_drill_applied:
      row.last_drill_applied === null || row.last_drill_applied === undefined
        ? null
        : Boolean(row.last_drill_applied),
    last_drill_feedback: String(row.last_drill_feedback || ''),
    resolved: Boolean(row.resolved),
    created_at: String(row.created_at),
  };
}

export function upsertCoachFixFromRep(params: {
  userId: string;
  repId: string;
  promptText: string;
  coachFix: string;
  coachExample: string;
  frameworkUsed: FrameworkId;
  createdAt: string;
}) {
  const cleanedFix = params.coachFix.trim();
  if (!cleanedFix) return null;

  const existing = db
    .prepare('SELECT id FROM coach_fixes WHERE user_id = ? AND source_rep_id = ?')
    .get(params.userId, params.repId) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE coach_fixes SET prompt_text = ?, coach_fix = ?, coach_example = ?, framework_used = ? WHERE id = ? AND user_id = ?`
    ).run(
      params.promptText,
      cleanedFix,
      params.coachExample.trim(),
      params.frameworkUsed,
      existing.id,
      params.userId
    );
    return existing.id;
  }

  const fixId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO coach_fixes (
      id, user_id, source_rep_id, prompt_text, coach_fix, coach_example, framework_used, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    fixId,
    params.userId,
    params.repId,
    params.promptText,
    cleanedFix,
    params.coachExample.trim(),
    params.frameworkUsed,
    params.createdAt
  );
  return fixId;
}

export function mapScriptRow(row: Record<string, unknown>): ScriptItem {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title),
    content: String(row.content),
    word_count: Number(row.word_count) || 0,
    estimated_duration_sec: Number(row.estimated_duration_sec) || 60,
    cue_bullets: safeJsonParse<string[]>(String(row.cue_bullets || '[]'), []),
    best_recall_pct: row.best_recall_pct === null || row.best_recall_pct === undefined ? null : Number(row.best_recall_pct),
    attempts: Number(row.attempts) || 0,
    created_at: String(row.created_at),
  };
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getDeterministicDailyPrompt(dateStr: string): PromptItem {
  const prompts = db.prepare('SELECT id, text, category, difficulty FROM prompts ORDER BY id ASC').all() as PromptItem[];
  if (prompts.length === 0) {
    return {
      id: 'p-01',
      text: 'Explain compound interest to a smart friend who hates math.',
      category: 'explain a concept',
      difficulty: 2,
    };
  }
  const hash = crypto.createHash('sha256').update(`riff-daily-${dateStr}`).digest();
  const idx = hash.readUInt32BE(0) % prompts.length;
  return prompts[idx];
}

export function createGuestUser(): UserProfile {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const internalKey = `local-${id}@riff.internal`;
  db.prepare(`
    INSERT INTO users (id, email, onboarding_answers, current_rung, wean_stage, wean_clean_reps, streak, longest_streak, reminder_time, camera_default, plan, onboarded, created_at)
    VALUES (?, ?, '[]', 3, 1, 0, 0, 0, '09:00', 0, 'free', 0, ?)
  `).run(id, internalKey, now);
  ensureLadderRows(id);
  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
  return mapUserRow(created);
}

export function createFirebaseUser(params: {
  firebaseUid: string;
  email: string;
  displayName: string;
  avatarUrl: string;
}): UserProfile {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const safeEmail = params.email || `fb-${params.firebaseUid}@riff.internal`;
  db.prepare(`
    INSERT INTO users (
      id, email, firebase_uid, display_name, avatar_url,
      onboarding_answers, current_rung, wean_stage, wean_clean_reps,
      streak, longest_streak, reminder_time, camera_default, plan, onboarded, created_at
    ) VALUES (?, ?, ?, ?, ?, '[]', 3, 1, 0, 0, 0, '09:00', 0, 'free', 0, ?)
  `).run(id, safeEmail, params.firebaseUid, params.displayName, params.avatarUrl, now);
  ensureLadderRows(id);
  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
  return mapUserRow(created);
}

export function buildDashboardState(userId: string): DashboardState {
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const user = mapUserRow(userRow);
  ensureLadderRows(user.id);

  const today = getTodayDateStr();
  const streakInfo = reconcileStreakFromHistory(db, user.id, today);
  user.streak = streakInfo.currentStreak;
  user.longest_streak = streakInfo.longestStreak;
  user.last_rep_date = streakInfo.lastRepDate;

  const todayPrompt = getDeterministicDailyPrompt(today);

  const allRepRows = db
    .prepare('SELECT * FROM reps WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id) as Record<string, unknown>[];
  const allReps = allRepRows.map(mapRepRow);

  const todayRep = allReps.find((r) => r.created_at.slice(0, 10) === today) || null;
  const todayRepDone = Boolean(todayRep);

  // Find previous rep coach fix as reminder
  const previousAnalyzed = allReps.find(
    (r) => r.created_at.slice(0, 10) < today && r.coach_fix.trim().length > 0
  ) || allReps.find((r) => r.coach_fix.trim().length > 0) || null;

  // Ladder state
  const ladderRows = db
    .prepare('SELECT rung, clean_reps_at_rung FROM ladder_state WHERE user_id = ? ORDER BY rung ASC')
    .all(user.id) as { rung: number; clean_reps_at_rung: number }[];
  const ladderMap = new Map(ladderRows.map((r) => [r.rung, r.clean_reps_at_rung]));

  const ladder: LadderRungInfo[] = RUNG_CONFIG.map((cfg) => {
    const cleanReps = ladderMap.get(cfg.rung) ?? 0;
    const isCurrent = user.current_rung === cfg.rung;
    const unlocked = cfg.rung <= user.current_rung;
    const mastered =
      cfg.rung < user.current_rung ||
      (cfg.rung === RUNG_CONFIG.length && cleanReps >= cfg.requiredCleanReps);
    const baseCriteria =
      cfg.minFluency > 0
        ? `${cfg.requiredCleanReps} clean ${cfg.label} reps · ${cfg.minFluency}+ fluency · ≤${cfg.maxFillers} fillers`
        : `${cfg.requiredCleanReps} clean ${cfg.label} reps · ≤${cfg.maxFillers} fillers`;
    const criteriaText =
      cfg.rung === RUNG_CONFIG.length ? `${baseCriteria} · Top level` : baseCriteria;
    return {
      rung: cfg.rung,
      label: cfg.label,
      durationSec: cfg.durationSec,
      maxFillers: cfg.maxFillers,
      minFluency: cfg.minFluency,
      requiredCleanReps: cfg.requiredCleanReps,
      criteriaText,
      cleanRepsAtRung: cleanReps,
      unlocked,
      current: isCurrent,
      mastered,
    };
  });

  // Stats
  const totalReps = allReps.length;
  const totalSeconds = allReps.reduce((sum, r) => sum + r.duration_sec, 0);
  const totalMinutesSpoken = Math.round((totalSeconds / 60) * 10) / 10;

  const analyzedReps = allReps.filter(
    (r) => r.analysis_status === 'ok' && r.duration_sec > 0 && r.word_count > 0 && r.fluency_score !== null && r.fluency_score !== undefined
  );
  const avgFluency =
    analyzedReps.length > 0
      ? Math.round(analyzedReps.reduce((sum, r) => sum + (r.fluency_score ?? 0), 0) / analyzedReps.length)
      : 0;
  const analyzedMinsTotal = analyzedReps.reduce((sum, r) => sum + Math.max(r.duration_sec, 1) / 60, 0);
  const analyzedFillersTotal = analyzedReps.reduce((sum, r) => sum + r.filler_count, 0);
  const avgFillerRate =
    analyzedMinsTotal > 0 ? Math.round((analyzedFillersTotal / analyzedMinsTotal) * 10) / 10 : 0;

  const latestAnalyzed = analyzedReps.length >= 1 ? analyzedReps[0] : null;
  const firstAnalyzed = analyzedReps.length >= 2 ? analyzedReps[analyzedReps.length - 1] : null;

  const latestFluency = latestAnalyzed ? (latestAnalyzed.fluency_score ?? null) : null;
  const fluencyDelta =
    firstAnalyzed && latestAnalyzed && latestAnalyzed.fluency_score != null && firstAnalyzed.fluency_score != null
      ? latestAnalyzed.fluency_score - firstAnalyzed.fluency_score
      : null;

  const firstRate = firstAnalyzed
    ? firstAnalyzed.filler_count / Math.max(firstAnalyzed.duration_sec / 60, 1 / 60)
    : null;
  const latestRate = latestAnalyzed
    ? latestAnalyzed.filler_count / Math.max(latestAnalyzed.duration_sec / 60, 1 / 60)
    : null;
  const fillerRateDelta =
    firstRate !== null && latestRate !== null ? Math.round((latestRate - firstRate) * 10) / 10 : null;

  // 14-day trend
  const trend14Days: DailyTrendPoint[] = [];
  for (let offset = 13; offset >= 0; offset--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - offset);
    const dateKey = d.toISOString().slice(0, 10);
    const dayReps = allReps.filter((r) => r.created_at.slice(0, 10) === dateKey && r.duration_sec > 0);
    const dayAnalyzed = dayReps.filter(
      (r) => r.analysis_status === 'ok' && r.word_count > 0 && r.fluency_score !== null && r.fluency_score !== undefined
    );
    let dayAvgFillerRate: number | null = null;
    let dayAvgFluency: number | null = null;
    if (dayAnalyzed.length > 0) {
      const totalFillers = dayAnalyzed.reduce((s, r) => s + r.filler_count, 0);
      const totalMins = dayAnalyzed.reduce((s, r) => s + Math.max(r.duration_sec, 1) / 60, 0);
      dayAvgFillerRate = Math.round((totalFillers / totalMins) * 10) / 10;
      dayAvgFluency = Math.round(dayAnalyzed.reduce((s, r) => s + (r.fluency_score ?? 0), 0) / dayAnalyzed.length);
    }
    trend14Days.push({
      date: dateKey,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      repCount: dayReps.length,
      avgFillerRate: dayAvgFillerRate,
      avgFluency: dayAvgFluency,
    });
  }

  const visibleReps = allReps;

  const firstRep = allReps.length >= 2 ? allReps[allReps.length - 1] : null;
  const latestRep = allReps.length >= 1 ? allReps[0] : null;

  const ideas = db
    .prepare('SELECT id, user_id, raw_text, generated_prompt, created_at FROM ideas WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id) as IdeaItem[];

  const scriptRows = db
    .prepare('SELECT * FROM scripts WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id) as Record<string, unknown>[];
  const scripts = scriptRows.map(mapScriptRow);

  // Ensure any past analyzed non-drill reps have a saved coach_fixes record (unless dismissed)
  const dismissedFixRepIds = new Set(
    allRepRows.filter((r) => Boolean(r.fix_dismissed)).map((r) => String(r.id))
  );
  const existingFixRows = db
    .prepare('SELECT source_rep_id FROM coach_fixes WHERE user_id = ? AND source_rep_id IS NOT NULL')
    .all(user.id) as { source_rep_id: string }[];
  const existingSourceIds = new Set(existingFixRows.map((r) => r.source_rep_id));
  for (const rep of allReps) {
    if (
      rep.analysis_status === 'ok' &&
      rep.coaching_status === 'ok' &&
      rep.coach_fix.trim() &&
      !rep.target_fix_id &&
      !dismissedFixRepIds.has(rep.id) &&
      !existingSourceIds.has(rep.id)
    ) {
      upsertCoachFixFromRep({
        userId: user.id,
        repId: rep.id,
        promptText: rep.prompt_text,
        coachFix: rep.coach_fix,
        coachExample: rep.coach_example || '',
        frameworkUsed: rep.framework_used,
        createdAt: rep.created_at,
      });
      existingSourceIds.add(rep.id);
    }
  }

  const coachFixRows = db
    .prepare('SELECT * FROM coach_fixes WHERE user_id = ? ORDER BY resolved ASC, created_at DESC')
    .all(user.id) as Record<string, unknown>[];
  const coachFixes = coachFixRows.map(mapCoachFixRow);

  return {
    user,
    todayPrompt,
    todayRepDone,
    todayRep,
    yesterdayCoachFix: previousAnalyzed ? previousAnalyzed.coach_fix : null,
    streakInfo,
    ladder,
    stats: {
      totalReps,
      totalMinutesSpoken,
      longestStreak: user.longest_streak,
      avgFluency,
      latestFluency,
      fluencyDelta,
      avgFillerRate,
      fillerRateDelta,
      trend14Days,
    },
    firstRep,
    latestRep,
    ideas,
    scripts,
    coachFixes,
    reps: visibleReps,
  };
}

export function prunePreviousRepAudioForUser(userId: string, keepRepId: string) {
  const rows = db
    .prepare(
      `SELECT id, audio_path, raw_audio_path, wav_audio_path
       FROM reps
       WHERE user_id = ?
         AND id != ?
         AND status IN ('DONE', 'FAILED')
         AND (audio_path IS NOT NULL OR raw_audio_path IS NOT NULL OR wav_audio_path IS NOT NULL)`
    )
    .all(userId, keepRepId) as {
    id: string;
    audio_path: string | null;
    raw_audio_path: string | null;
    wav_audio_path: string | null;
  }[];

  for (const row of rows) {
    for (const candidate of [row.audio_path, row.raw_audio_path, row.wav_audio_path]) {
      if (!candidate) continue;
      try {
        const safeName = path.basename(candidate);
        const resolved = path.resolve(UPLOADS_DIR, safeName);
        if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
          fs.unlinkSync(resolved);
        }
      } catch {
        // ignore cleanup errors
      }
    }

    db.prepare(
      `UPDATE reps SET audio_path = NULL, raw_audio_path = NULL, wav_audio_path = NULL WHERE id = ? AND user_id = ?`
    ).run(row.id, userId);
  }
}

