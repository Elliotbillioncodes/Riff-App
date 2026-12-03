import fs from 'fs';
import path from 'path';
import {
  UPLOADS_DIR,
  acquireStageLock,
  completeStageLock,
  computeRepFluencyScore,
  db,
  ensureLadderRows,
  getTodayDateStr,
  logRepEvent,
  mapRepRow,
  mapUserRow,
  prunePreviousRepAudioForUser,
  upsertCoachFixFromRep,
} from './db.ts';
import { TRANSCODED_AUDIO_FORMAT, TRANSCODED_AUDIO_MIME, transcodeToWav16kMono } from './audio.ts';
import {
  COACH_MODEL_ID,
  evaluateFixDrill,
  evaluateScriptRecall,
  extractGeminiErrorMeta,
  extractTranscriptMetrics,
  generateCoachFeedback,
  transcribeAudioFromFile,
} from './gemini.ts';
import { RUNG_CONFIG } from './prompts.ts';
import { reconcileStreakFromHistory } from './streak.ts';
import type { FrameworkCheck, FrameworkId, ScriptRecallResult } from '../src/types.ts';

const activeRepJobs = new Set<string>();

function safeAudioPath(filename: string): string {
  const safeName = path.basename(filename);
  const resolved = path.resolve(UPLOADS_DIR, safeName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid audio storage path');
  }
  return resolved;
}

function toFriendlyTranscriptionError(rawMsg: string): string {
  if (rawMsg.includes('No speech detected') || rawMsg.includes('Empty audio')) {
    return 'No speech was detected in this recording. Check your microphone input and speak close to the mic.';
  }
  if (rawMsg.includes('GEMINI_API_KEY')) {
    return 'Speech analysis service is not configured on the server.';
  }
  if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
    return 'Speech analysis rate limit reached. Wait a moment and try again.';
  }
  return 'Speech transcription could not complete right now. Audio playback and duration were saved.';
}

async function runTranscriptionStage(repId: string) {
  let row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
  if (!row) return false;

  const transcribeGen = Number(row.transcribe_generation) || 1;
  const lock = acquireStageLock(repId, 'transcribe', transcribeGen);

  if (!lock.acquired) {
    if (lock.existingState === 'completed') {
      if (String(row.status) === 'UPLOADED') {
        db.prepare(`UPDATE reps SET status = 'TRANSCRIBED' WHERE id = ?`).run(repId);
      }
      return true;
    }
    return false;
  }

  try {
    let wavFilename = row.wav_audio_path ? String(row.wav_audio_path) : '';
    let wavFullPath = wavFilename ? safeAudioPath(wavFilename) : '';

    if (!wavFullPath || !fs.existsSync(wavFullPath)) {
      const rawFilename = row.raw_audio_path
        ? String(row.raw_audio_path)
        : row.audio_path
        ? String(row.audio_path)
        : '';
      if (!rawFilename) {
        throw new Error('Empty audio recording');
      }
      const rawPath = safeAudioPath(rawFilename);
      if (!fs.existsSync(rawPath)) {
        throw new Error('Empty audio recording');
      }

      wavFilename = `${repId}-16k.wav`;
      wavFullPath = safeAudioPath(wavFilename);

      try {
        const transcodeRes = await transcodeToWav16kMono(rawPath, wavFullPath);
        const origMime = String(row.original_audio_mime || row.audio_mime || 'audio/webm');
        logRepEvent(repId, 'transcode_done', {
          latency_ms: transcodeRes.latencyMs,
          original_mime_type: origMime,
          transcoded_format: TRANSCODED_AUDIO_FORMAT,
          transcoded_size_bytes: transcodeRes.sizeBytes,
        });
        db.prepare(
          `UPDATE reps SET wav_audio_path = ?, audio_path = ?, audio_mime = ? WHERE id = ?`
        ).run(wavFilename, wavFilename, TRANSCODED_AUDIO_MIME, repId);
      } catch (ffmpegErr) {
        const msg = ffmpegErr instanceof Error ? ffmpegErr.message : String(ffmpegErr);
        logRepEvent(repId, 'transcode_failed', {
          failed_stage: 'transcode',
          http_status: null,
          error_code: 'FFMPEG_ERROR',
          retry_count: 0,
          error_message: msg,
        });
        throw ffmpegErr;
      }
    }

    const transcribeStartMs = Date.now();
    const result = await transcribeAudioFromFile({
      filePath: wavFullPath,
      mimeType: TRANSCODED_AUDIO_MIME,
      onEvent: (stage, meta) => {
        logRepEvent(repId, stage, meta);
      },
    });

    const transcript = result.transcript;
    if (!transcript) {
      throw new Error('No speech detected in recording');
    }

    const durationSec = Number(row.duration_sec) || 1;
    const metrics = extractTranscriptMetrics(transcript, durationSec);

    logRepEvent(repId, 'transcribe_done', {
      latency_ms: Date.now() - transcribeStartMs,
      transcript_length: transcript.length,
      transcript_source: result.transcriptSource,
      model_id: result.modelId,
      delivery: result.delivery,
    });

    const rawFilename = row.raw_audio_path ? String(row.raw_audio_path) : '';
    const origMime = row.original_audio_mime ? String(row.original_audio_mime).split(';')[0].trim() : 'audio/webm';
    const hasCompactRaw = Boolean(rawFilename && fs.existsSync(safeAudioPath(rawFilename)));

    if (hasCompactRaw && wavFullPath && wavFullPath !== safeAudioPath(rawFilename)) {
      fs.unlink(wavFullPath, () => {});
    }

    db.prepare(
      `UPDATE reps SET
        status = 'TRANSCRIBED',
        transcript = ?,
        transcript_source = ?,
        word_count = ?,
        wpm = ?,
        filler_count = ?,
        filler_list = ?,
        wav_audio_path = ?,
        audio_path = ?,
        audio_mime = ?,
        analysis_status = 'ok',
        analysis_error = NULL
       WHERE id = ?`
    ).run(
      transcript,
      result.transcriptSource,
      metrics.wordCount,
      metrics.wpm,
      metrics.fillerCount,
      JSON.stringify(metrics.fillerList),
      hasCompactRaw ? null : wavFilename || null,
      hasCompactRaw ? rawFilename : wavFilename || row.audio_path || null,
      hasCompactRaw ? origMime : TRANSCODED_AUDIO_MIME,
      repId
    );

    completeStageLock(lock.idempotencyKey, 'completed');
    return true;
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    logRepEvent(repId, 'transcribe_failed', {
      failed_stage: 'transcribe',
      http_status: meta.httpStatus,
      error_code: meta.errorCode,
      retry_count: meta.retryCount,
      error_message: meta.message,
    });
    completeStageLock(lock.idempotencyKey, 'failed', meta.message);

    db.prepare(
      `UPDATE reps SET
        status = 'FAILED',
        analysis_status = 'failed',
        analysis_error = ?,
        coaching_status = 'pending',
        coaching_error = NULL,
        coach_fix = '',
        coach_example = '',
        fix_applied = NULL,
        fix_eval_note = ''
       WHERE id = ?`
    ).run(toFriendlyTranscriptionError(meta.message), repId);

    const latestRow = db
      .prepare(`SELECT id FROM reps WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(String(row.user_id)) as { id: string } | undefined;
    if (latestRow) {
      prunePreviousRepAudioForUser(String(row.user_id), latestRow.id);
    }
    return false;
  }
}

async function runCoachingStage(repId: string) {
  const row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
  if (!row) return;

  const coachGen = Number(row.coach_generation) || 1;
  const lock = acquireStageLock(repId, 'coach', coachGen);

  if (!lock.acquired) {
    if (lock.existingState === 'completed') {
      if (String(row.status) === 'TRANSCRIBED') {
        db.prepare(`UPDATE reps SET status = 'COACHED' WHERE id = ?`).run(repId);
      }
    }
    return;
  }

  const userId = String(row.user_id);
  const transcript = String(row.transcript || '');
  const promptText = String(row.prompt_text || 'Speak clearly for one minute without notes.');
  const durationSec = Number(row.duration_sec) || 1;
  const targetDurationSec = Number(row.target_duration_sec) || 60;
  const wordCount = Number(row.word_count) || 0;
  const wpm = Number(row.wpm) || 0;
  const fillerCount = Number(row.filler_count) || 0;
  const longestPauseSec = Number(row.longest_pause_sec) || 0;
  const frameworkInput = String(row.framework_used || 'prep');
  const frameworkUsed: FrameworkId = ['prep', 'what_so_what', 'story_arc', 'pas'].includes(frameworkInput)
    ? (frameworkInput as FrameworkId)
    : 'prep';

  let fillerList: ReturnType<typeof extractTranscriptMetrics>['fillerList'] = [];
  try {
    fillerList = JSON.parse(String(row.filler_list || '[]'));
  } catch {
    fillerList = [];
  }

  const rawScriptId = row.script_id ? String(row.script_id) : null;
  let targetScript: { id: string; title: string; content: string; best_recall_pct: number | null } | null = null;
  if (rawScriptId) {
    const foundScript = db
      .prepare('SELECT id, title, content, best_recall_pct FROM scripts WHERE id = ? AND user_id = ?')
      .get(rawScriptId, userId) as { id: string; title: string; content: string; best_recall_pct: number | null } | undefined;
    if (foundScript) targetScript = foundScript;
  }

  const rawTargetFixId = row.target_fix_id ? String(row.target_fix_id) : null;
  const rawTargetFixText = row.target_fix_text ? String(row.target_fix_text) : '';
  let targetFix: { id: string; coach_fix: string; prompt_text: string } | null = null;
  if (rawTargetFixId) {
    const foundFix = db
      .prepare('SELECT id, coach_fix, prompt_text FROM coach_fixes WHERE id = ? AND user_id = ?')
      .get(rawTargetFixId, userId) as { id: string; coach_fix: string; prompt_text: string } | undefined;
    if (foundFix) {
      targetFix = foundFix;
    } else if (rawTargetFixText) {
      targetFix = {
        id: rawTargetFixId,
        coach_fix: rawTargetFixText,
        prompt_text: promptText,
      };
    }
  }

  logRepEvent(repId, 'coach_start', { model_id: COACH_MODEL_ID });
  const coachStartMs = Date.now();

  try {
    let coachFix = '';
    let coachExample = '';
    let fixApplied: boolean | null = null;
    let fixEvalNote = '';
    let frameworkBeatsHit: FrameworkCheck = { beats_hit: [], beats_missed: [] };
    let scriptRecall: ScriptRecallResult | null = null;

    if (targetFix) {
      const drillResult = await evaluateFixDrill({
        targetFixText: targetFix.coach_fix,
        promptText,
        transcript,
        durationSec,
        targetDurationSec,
        wordCount,
        fillerCount,
        fillerList,
        longestPauseSec,
        frameworkId: frameworkUsed,
      });
      fixApplied = drillResult.fix_applied;
      fixEvalNote = drillResult.fix_eval_note;
      coachFix = drillResult.coach_fix;
      coachExample = drillResult.coach_example;
      frameworkBeatsHit = drillResult.framework_beats_hit;
    } else if (targetScript) {
      const recallResult = await evaluateScriptRecall({
        targetScript: targetScript.content,
        scriptTitle: targetScript.title,
        transcript,
        durationSec,
        wpm,
        fillerCount,
        longestPauseSec,
      });
      coachFix = recallResult.coach_fix;
      coachExample = recallResult.coach_example;
      scriptRecall = {
        recall_pct: recallResult.recall_pct,
        missed_lines: recallResult.missed_lines,
      };
    } else {
      const aiResult = await generateCoachFeedback({
        transcript,
        promptText,
        durationSec,
        wordCount,
        wpm,
        fillerCount,
        fillerList,
        longestPauseSec,
        frameworkId: frameworkUsed,
      });
      coachFix = aiResult.coach_fix;
      coachExample = aiResult.coach_example;
      frameworkBeatsHit = aiResult.framework_beats_hit;
    }

    logRepEvent(repId, 'coach_done', {
      latency_ms: Date.now() - coachStartMs,
      model_id: COACH_MODEL_ID,
    });

    db.prepare(
      `UPDATE reps SET
        status = 'COACHED',
        coaching_status = 'ok',
        coaching_error = NULL,
        coach_fix = ?,
        coach_example = ?,
        framework_beats_hit = ?,
        script_recall = ?,
        fix_applied = ?,
        fix_eval_note = ?
       WHERE id = ?`
    ).run(
      coachFix,
      coachExample,
      JSON.stringify(frameworkBeatsHit),
      scriptRecall ? JSON.stringify(scriptRecall) : null,
      fixApplied === null ? null : fixApplied ? 1 : 0,
      fixEvalNote,
      repId
    );

    completeStageLock(lock.idempotencyKey, 'completed');
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    logRepEvent(repId, 'coach_failed', {
      failed_stage: 'coach',
      model_id: COACH_MODEL_ID,
      http_status: meta.httpStatus,
      error_code: meta.errorCode,
      retry_count: meta.retryCount,
      error_message: meta.message,
    });
    completeStageLock(lock.idempotencyKey, 'failed', meta.message);

    // Do NOT mark the whole rep as failed when only coaching fails
    db.prepare(
      `UPDATE reps SET
        status = 'COACHED',
        coaching_status = 'failed',
        coaching_error = 'Feedback unavailable — your transcript was saved.',
        analysis_status = 'ok'
       WHERE id = ?`
    ).run(repId);
  }
}

function runFinalizeStage(repId: string) {
  const row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
  if (!row) return;

  const userId = String(row.user_id);
  const coachGen = Number(row.coach_generation) || 1;
  const rep = mapRepRow(row);

  const tx = db.transaction(() => {
    // 1. Coach fixes vault update (idempotent per rep + coach generation)
    if (rep.analysis_status === 'ok' && rep.coaching_status === 'ok') {
      const vaultLock = acquireStageLock(repId, 'finalize_vault', coachGen);
      if (vaultLock.acquired) {
        if (rep.target_fix_id) {
          const appliedInt = rep.fix_applied ? 1 : 0;
          db.prepare(
            `UPDATE coach_fixes SET
              practice_count = practice_count + 1,
              applied_count = applied_count + ?,
              last_practiced_at = ?,
              last_drill_duration_sec = ?,
              last_drill_applied = ?,
              last_drill_feedback = ?,
              resolved = CASE WHEN resolved = 1 OR ? = 1 THEN 1 ELSE 0 END
             WHERE id = ? AND user_id = ?`
          ).run(
            appliedInt,
            new Date().toISOString(),
            rep.target_duration_sec,
            appliedInt,
            rep.fix_eval_note || '',
            appliedInt,
            rep.target_fix_id,
            userId
          );
        } else if (rep.coach_fix.trim()) {
          db.prepare('UPDATE reps SET fix_dismissed = 0 WHERE id = ? AND user_id = ?').run(repId, userId);
          upsertCoachFixFromRep({
            userId,
            repId,
            promptText: rep.prompt_text,
            coachFix: rep.coach_fix,
            coachExample: rep.coach_example || '',
            frameworkUsed: rep.framework_used,
            createdAt: rep.created_at,
          });
        }
        completeStageLock(vaultLock.idempotencyKey, 'completed');
      }
    }

    // 2. Script recall stats + Ladder/Streak crediting (strictly once per rep)
    if (rep.script_id) {
      const scriptLock = acquireStageLock(repId, 'finalize_script_attempt', 1);
      if (scriptLock.acquired) {
        db.prepare(`UPDATE scripts SET attempts = attempts + 1 WHERE id = ? AND user_id = ?`).run(
          rep.script_id,
          userId
        );
        completeStageLock(scriptLock.idempotencyKey, 'completed');
      }
      if (rep.script_recall) {
        const scriptRow = db
          .prepare('SELECT id, best_recall_pct FROM scripts WHERE id = ? AND user_id = ?')
          .get(rep.script_id, userId) as { id: string; best_recall_pct: number | null } | undefined;
        if (scriptRow) {
          const nextBest = Math.max(scriptRow.best_recall_pct ?? 0, rep.script_recall.recall_pct);
          db.prepare(`UPDATE scripts SET best_recall_pct = ? WHERE id = ? AND user_id = ?`).run(
            nextBest,
            scriptRow.id,
            userId
          );
        }
      }
    }

    reconcileStreakFromHistory(db, userId, getTodayDateStr());

    if (rep.analysis_status === 'ok' && !Number(row.ladder_credited)) {
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
      if (userRow) {
        const freshUser = mapUserRow(userRow);
        const currentCfg = RUNG_CONFIG.find((r) => r.rung === freshUser.current_rung) ?? RUNG_CONFIG[2];
        const repFluency = computeRepFluencyScore(rep) ?? 0;
        const isCleanRep =
          rep.completed &&
          rep.target_duration_sec >= Math.floor(currentCfg.durationSec * 0.9) &&
          rep.duration_sec >= Math.floor(rep.target_duration_sec * 0.85) &&
          rep.filler_count <= currentCfg.maxFillers &&
          (currentCfg.minFluency === 0 || repFluency >= currentCfg.minFluency);

        if (isCleanRep) {
          ensureLadderRows(userId);
          const ladderRow = db
            .prepare('SELECT clean_reps_at_rung FROM ladder_state WHERE user_id = ? AND rung = ?')
            .get(userId, freshUser.current_rung) as { clean_reps_at_rung: number } | undefined;
          const updatedClean = (ladderRow?.clean_reps_at_rung ?? 0) + 1;
          db.prepare('UPDATE ladder_state SET clean_reps_at_rung = ? WHERE user_id = ? AND rung = ?').run(
            updatedClean,
            userId,
            freshUser.current_rung
          );

          let nextRung = freshUser.current_rung;
          let nextWeanClean = freshUser.wean_clean_reps;
          if (updatedClean >= currentCfg.requiredCleanReps && freshUser.current_rung < RUNG_CONFIG.length) {
            nextRung = freshUser.current_rung + 1;
          }
          if (rep.wean_stage_used === freshUser.wean_stage) {
            nextWeanClean += 1;
          }
          db.prepare(`UPDATE users SET current_rung = ?, wean_clean_reps = ? WHERE id = ?`).run(
            nextRung,
            nextWeanClean,
            userId
          );
          db.prepare('UPDATE reps SET ladder_credited = 1 WHERE id = ?').run(repId);
        }
      }
    }

    db.prepare(`UPDATE reps SET status = 'DONE' WHERE id = ?`).run(repId);
  });

  tx();

  const latestRow = db
    .prepare(`SELECT id FROM reps WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(userId) as { id: string } | undefined;
  if (latestRow) {
    prunePreviousRepAudioForUser(userId, latestRow.id);
  }
}

export async function processRepJob(repId: string): Promise<void> {
  if (activeRepJobs.has(repId)) return;
  activeRepJobs.add(repId);

  try {
    let row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
    if (!row) return;

    let status = String(row.status || 'DONE');
    if (status === 'DONE' || status === 'FAILED') return;

    if (status === 'RECORDED') {
      const hasRaw = Boolean(row.raw_audio_path || row.audio_path || row.wav_audio_path);
      if (!hasRaw) {
        db.prepare(
          `UPDATE reps SET status = 'FAILED', analysis_status = 'failed', analysis_error = 'No saved audio recording was found.' WHERE id = ?`
        ).run(repId);
        return;
      }
      db.prepare(`UPDATE reps SET status = 'UPLOADED' WHERE id = ?`).run(repId);
      status = 'UPLOADED';
    }

    if (status === 'UPLOADED') {
      const ok = await runTranscriptionStage(repId);
      if (!ok) return;
      row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
      if (!row) return;
      status = String(row.status || '');
    }

    if (status === 'TRANSCRIBED') {
      await runCoachingStage(repId);
      row = db.prepare('SELECT * FROM reps WHERE id = ?').get(repId) as Record<string, unknown> | undefined;
      if (!row) return;
      status = String(row.status || '');
    }

    if (status === 'COACHED') {
      runFinalizeStage(repId);
    }
  } catch (err) {
    console.error(`Background rep job failed unexpectedly for ${repId}:`, err);
  } finally {
    activeRepJobs.delete(repId);
  }
}

export function enqueueRepJob(repId: string) {
  setImmediate(() => {
    void processRepJob(repId);
  });
}

export function isRepJobActive(repId: string): boolean {
  return activeRepJobs.has(repId);
}

export function resumeUnfinishedReps() {
  // Reset any stale 'running' stage locks left behind by a prior server shutdown
  db.prepare(
    `UPDATE rep_stage_locks SET state = 'failed', error_message = 'Server restarted before stage completed' WHERE state = 'running'`
  ).run();

  const pendingRows = db
    .prepare(
      `SELECT id FROM reps WHERE status IN ('RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED') ORDER BY created_at ASC`
    )
    .all() as { id: string }[];

  for (const row of pendingRows) {
    enqueueRepJob(row.id);
  }
}
