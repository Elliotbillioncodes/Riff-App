import fs from 'fs';
import { GoogleGenAI, Type } from '@google/genai';
import { FRAMEWORKS } from './prompts.ts';
import type { FillerOccurrence, FrameworkBeatNote, FrameworkCheck, FrameworkId, TranscriptSource } from '../src/types.ts';

export const PRIMARY_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const FALLBACK_TRANSCRIBE_MODEL = 'gemini-4-hydrogen';
export const COACH_MODEL_ID = 'gemini-4-hydrogen';

export const FALLBACK_TRANSCRIPTION_SYSTEM_PROMPT =
  'Transcribe verbatim. Preserve every filler word (um, uh, like, you know, sort of, basically, literally, right) exactly as spoken. Do not clean up, summarize, or normalize speech. Include false starts and repeated words. Return only the plain transcript text, or an empty string if there is only silence or no recognizable speech.';

export interface PipelineStageErrorMeta {
  httpStatus: number | null;
  errorCode: string;
  retryCount: number;
  message: string;
}

export function extractGeminiErrorMeta(err: unknown): PipelineStageErrorMeta {
  const msg = err instanceof Error ? err.message : String(err);
  const obj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const rawStatus =
    typeof obj.httpStatus === 'number'
      ? obj.httpStatus
      : typeof obj.status === 'number'
      ? obj.status
      : null;
  const retryCount = typeof obj.retryCount === 'number' ? obj.retryCount : 0;

  let httpStatus = rawStatus;
  if (!httpStatus) {
    const codeMatch = msg.match(/\b(400|401|403|404|408|413|429|500|502|503|504)\b/);
    if (codeMatch) httpStatus = Number(codeMatch[1]);
  }

  let errorCode =
    typeof obj.errorCode === 'string' && obj.errorCode
      ? obj.errorCode
      : typeof obj.code === 'string' && obj.code
      ? obj.code
      : '';
  if (!errorCode) {
    if (msg.includes('RESOURCE_EXHAUSTED') || httpStatus === 429) errorCode = 'RESOURCE_EXHAUSTED';
    else if (msg.includes('NOT_FOUND') || httpStatus === 404) errorCode = 'NOT_FOUND';
    else if (msg.includes('PERMISSION_DENIED') || httpStatus === 403) errorCode = 'PERMISSION_DENIED';
    else if (msg.includes('API_KEY_INVALID') || msg.includes('GEMINI_API_KEY')) errorCode = 'API_KEY_INVALID';
    else if (msg.includes('UNAVAILABLE') || httpStatus === 503) errorCode = 'UNAVAILABLE';
    else if (msg.includes('ETIMEDOUT') || httpStatus === 408 || httpStatus === 504) errorCode = 'TIMEOUT';
    else if (msg.includes('No speech detected') || msg.includes('Empty audio')) errorCode = 'EMPTY_SPEECH';
    else errorCode = 'UPSTREAM_ERROR';
  }

  return {
    httpStatus,
    errorCode,
    retryCount,
    message: msg,
  };
}

function getClient(apiVersion?: string): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ttsAi = getClient('v1beta');

export async function synthesizeCoachExampleSpeech(text: string): Promise<Buffer> {
  const client = ttsAi ?? getClient('v1beta');
  if (!client) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const cleanText = text.trim().slice(0, 1500);
  if (!cleanText) {
    throw new Error('No coach example text available for speech synthesis.');
  }

  const response = await withRetry(() =>
    client.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style: 'Natural, warm, clear, confident everyday speaker at a steady conversational pace',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    })
  );

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Speech synthesis returned empty audio.');
  }
  return Buffer.from(base64Audio, 'base64');
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = typeof err === 'object' && err !== null && 'status' in err ? (err as { status?: unknown }).status : undefined;
  return status === 404 || msg.includes('"code":404') || msg.includes('NOT_FOUND') || msg.includes('is not found for API version');
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
  return (
    status === 429 ||
    status >= 500 ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  const { result } = await withRetryDetailed(fn, maxRetries);
  return result;
}

async function withRetryDetailed<T>(
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<{ result: T; retryCount: number }> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await fn();
      return { result, retryCount: attempt };
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries || !isTransientError(err)) {
        if (err && typeof err === 'object') {
          (err as Record<string, unknown>).retryCount = attempt;
        }
        throw err;
      }
      const delayMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

const FILLER_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: 'you know', regex: /\byou know\b/gi },
  { label: 'sort of', regex: /\bsort of\b/gi },
  { label: 'basically', regex: /\bbasically\b/gi },
  { label: 'literally', regex: /\bliterally\b/gi },
  { label: 'um', regex: /\bu+m+\b/gi },
  { label: 'uh', regex: /\bu+h+\b/gi },
  { label: 'like', regex: /\blike\b/gi },
  { label: 'right', regex: /\bright\b/gi },
];

export function extractTranscriptMetrics(transcript: string, durationSec: number) {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return {
      wordCount: 0,
      wpm: 0,
      fillerCount: 0,
      fillerList: [] as FillerOccurrence[],
    };
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const effectiveDuration = Math.max(durationSec, 1);
  const wpm = Math.round((wordCount / effectiveDuration) * 60);

  const fillerList: FillerOccurrence[] = [];
  let fillerCount = 0;

  for (const pattern of FILLER_PATTERNS) {
    const positions: number[] = [];
    let match: RegExpExecArray | null;
    const rx = new RegExp(pattern.regex.source, pattern.regex.flags);
    while ((match = rx.exec(cleaned)) !== null) {
      const pos = Math.min(0.98, Math.max(0.02, match.index / Math.max(cleaned.length, 1)));
      positions.push(Math.round(pos * 1000) / 1000);
    }
    if (positions.length > 0) {
      fillerCount += positions.length;
      fillerList.push({
        word: pattern.label,
        count: positions.length,
        positions,
      });
    }
  }

  fillerList.sort((a, b) => b.count - a.count);

  return {
    wordCount,
    wpm,
    fillerCount,
    fillerList,
  };
}

function normalizeTranscriptText(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '';
  if (/^[\[(]?(silence|no speech|no audio|inaudible|background noise|music)[\])]?\.?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

async function transcribeAudioBuffer(params: {
  audioBuffer: Buffer;
  mimeType: string;
  onEvent?: (stage: string, metadata: Record<string, unknown>) => void;
}): Promise<{
  transcript: string;
  transcriptSource: TranscriptSource;
  modelId: string;
  delivery: 'files_api' | 'inline';
  retryCount: number;
}> {
  const ai = getClient();
  const betaAi = getClient('v1beta');
  if (!ai || !betaAi) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const safeMime = params.mimeType.split(';')[0].trim() || 'audio/wav';
  const promptInstruction =
    'Transcribe this spoken audio verbatim. Keep all filler words (such as um, uh, like, you know, sort of, basically, literally, right), false starts, and repetitions exactly as spoken. Return only the plain transcript text. If there is only silence or no recognizable speech, return an empty string.';

  const useFilesApi = params.audioBuffer.length > 4 * 1024 * 1024;
  const delivery: 'files_api' | 'inline' = useFilesApi ? 'files_api' : 'inline';
  let uploadedFileName: string | null = null;
  let audioPart:
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } };

  try {
    if (useFilesApi) {
      const uploaded = await withRetry(() =>
        ai.files.upload({
          file: new Blob([new Uint8Array(params.audioBuffer)], { type: safeMime }),
          config: { mimeType: safeMime },
        })
      );
      if (uploaded?.name) uploadedFileName = uploaded.name;
      if (uploaded?.uri) {
        audioPart = {
          fileData: {
            fileUri: uploaded.uri,
            mimeType: uploaded.mimeType || safeMime,
          },
        };
      } else {
        audioPart = {
          inlineData: {
            mimeType: safeMime,
            data: params.audioBuffer.toString('base64'),
          },
        };
      }
    } else {
      audioPart = {
        inlineData: {
          mimeType: safeMime,
          data: params.audioBuffer.toString('base64'),
        },
      };
    }

    const contents = {
      parts: [audioPart, { text: promptInstruction }],
    };

    params.onEvent?.('transcribe_start', {
      model_id: PRIMARY_TRANSCRIBE_MODEL,
      delivery,
      audio_format: safeMime,
      audio_size_bytes: params.audioBuffer.length,
    });

    try {
      const { result: response, retryCount } = await withRetryDetailed(() =>
        betaAi.models.generateContent({
          model: PRIMARY_TRANSCRIBE_MODEL,
          contents,
        })
      );
      const firstPass = normalizeTranscriptText(response.text);
      if (firstPass) {
        return {
          transcript: firstPass,
          transcriptSource: 'primary',
          modelId: PRIMARY_TRANSCRIBE_MODEL,
          delivery,
          retryCount,
        };
      }
      params.onEvent?.('transcribe_failed', {
        failed_stage: 'transcribe',
        model_id: PRIMARY_TRANSCRIBE_MODEL,
        http_status: 200,
        error_code: 'EMPTY_TRANSCRIPT',
        retry_count: retryCount,
        fallback_planned: true,
      });
    } catch (err) {
      const meta = extractGeminiErrorMeta(err);
      params.onEvent?.('transcribe_failed', {
        failed_stage: 'transcribe',
        model_id: PRIMARY_TRANSCRIBE_MODEL,
        http_status: meta.httpStatus,
        error_code: meta.errorCode,
        retry_count: meta.retryCount,
        fallback_planned: true,
        error_message: meta.message,
      });
      if (!isModelNotFoundError(err) && !isTransientError(err)) {
        console.warn('Primary transcribe call failed, attempting fallback model:', err);
      }
    }

    params.onEvent?.('transcribe_start', {
      model_id: FALLBACK_TRANSCRIBE_MODEL,
      delivery,
      audio_format: safeMime,
      audio_size_bytes: params.audioBuffer.length,
      is_fallback: true,
    });

    try {
      const { result: response, retryCount } = await withRetryDetailed(() =>
        ai.models.generateContent({
          model: FALLBACK_TRANSCRIBE_MODEL,
          contents,
          config: {
            systemInstruction: FALLBACK_TRANSCRIPTION_SYSTEM_PROMPT,
          },
        })
      );
      return {
        transcript: normalizeTranscriptText(response.text),
        transcriptSource: 'fallback',
        modelId: FALLBACK_TRANSCRIBE_MODEL,
        delivery,
        retryCount,
      };
    } catch (innerErr) {
      if (!isModelNotFoundError(innerErr)) {
        throw innerErr;
      }
      const { result: betaResponse, retryCount } = await withRetryDetailed(() =>
        betaAi.models.generateContent({
          model: FALLBACK_TRANSCRIBE_MODEL,
          contents,
          config: {
            systemInstruction: FALLBACK_TRANSCRIPTION_SYSTEM_PROMPT,
          },
        })
      );
      return {
        transcript: normalizeTranscriptText(betaResponse.text),
        transcriptSource: 'fallback',
        modelId: FALLBACK_TRANSCRIBE_MODEL,
        delivery,
        retryCount,
      };
    }
  } finally {
    if (uploadedFileName) {
      await ai.files.delete({ name: uploadedFileName }).catch(() => {});
    }
  }
}

export async function transcribeAudioFromFile(params: {
  filePath: string;
  mimeType: string;
  onEvent?: (stage: string, metadata: Record<string, unknown>) => void;
}) {
  const audioBuffer = fs.readFileSync(params.filePath);
  if (!audioBuffer.length) {
    throw new Error('Empty audio recording');
  }
  return transcribeAudioBuffer({
    audioBuffer,
    mimeType: params.mimeType,
    onEvent: params.onEvent,
  });
}

export async function transcribeAudio(
  audioBase64: string,
  mimeType: string
): Promise<string> {
  const audioBuffer = Buffer.from(audioBase64, 'base64');
  if (!audioBuffer.length) {
    throw new Error('Empty audio recording');
  }
  const result = await transcribeAudioBuffer({
    audioBuffer,
    mimeType,
  });
  return result.transcript;
}

function normalizeFrameworkCheck(
  frameworkId: FrameworkId,
  raw: {
    beats_hit?: string[];
    beats_missed?: string[];
    beat_notes?: { label?: string; landed?: boolean; note?: string }[];
  }
): FrameworkCheck {
  const framework = FRAMEWORKS.find((f) => f.id === frameworkId) ?? FRAMEWORKS[0];
  const rawHit = Array.isArray(raw.beats_hit) ? raw.beats_hit.map((s) => String(s).trim()) : [];
  const rawMissed = Array.isArray(raw.beats_missed) ? raw.beats_missed.map((s) => String(s).trim()) : [];
  const rawNotes = Array.isArray(raw.beat_notes) ? raw.beat_notes : [];

  const hitQueue = [...rawHit];
  const missedQueue = [...rawMissed];
  const usedNoteIndices = new Set<number>();

  const beat_notes: FrameworkBeatNote[] = framework.beats.map((beat, idx) => {
    const labelLower = beat.label.toLowerCase();
    const noteIdx = rawNotes.findIndex(
      (n, i) => !usedNoteIndices.has(i) && String(n?.label || '').trim().toLowerCase() === labelLower
    );
    const matchedNote = noteIdx >= 0 ? rawNotes[noteIdx] : rawNotes[idx];
    if (noteIdx >= 0) usedNoteIndices.add(noteIdx);

    let landed: boolean;
    if (matchedNote && typeof matchedNote.landed === 'boolean') {
      landed = matchedNote.landed;
    } else {
      const hIdx = hitQueue.findIndex((h) => h.toLowerCase() === labelLower);
      const mIdx = missedQueue.findIndex((m) => m.toLowerCase() === labelLower);
      if (hIdx >= 0) {
        hitQueue.splice(hIdx, 1);
        landed = true;
      } else if (mIdx >= 0) {
        missedQueue.splice(mIdx, 1);
        landed = false;
      } else {
        landed = false;
      }
    }

    const cleanNote = String(matchedNote?.note || '').trim();
    return {
      label: beat.label,
      landed,
      note: cleanNote || (landed ? `Included: ${beat.cue}` : `Missing: ${beat.cue}`),
    };
  });

  return {
    beats_hit: beat_notes.filter((b) => b.landed).map((b) => b.label),
    beats_missed: beat_notes.filter((b) => !b.landed).map((b) => b.label),
    beat_notes,
  };
}

export async function generateCoachFeedback(params: {
  transcript: string;
  promptText: string;
  durationSec: number;
  wordCount: number;
  wpm: number;
  fillerCount: number;
  fillerList: FillerOccurrence[];
  longestPauseSec: number;
  frameworkId: FrameworkId;
}): Promise<{ coach_fix: string; coach_example: string; framework_beats_hit: FrameworkCheck }> {
  const ai = getClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const framework = FRAMEWORKS.find((f) => f.id === params.frameworkId) ?? FRAMEWORKS[0];
  const beatLabels = framework.beats.map((b, i) => `${i + 1}. ${b.label}: ${b.cue}`).join('\n');

  const fillerSummary =
    params.fillerList.length > 0
      ? params.fillerList.map((f) => `'${f.word}' (${f.count}x)`).join(', ')
      : 'none';

  const userPayload = `
Prompt given to speaker: "${params.promptText}"
Framework chosen: ${framework.name}
Framework beats:
${beatLabels}

Metrics:
- Duration: ${params.durationSec}s
- Words: ${params.wordCount} (${params.wpm} WPM)
- Filler words: ${params.fillerCount} total (${fillerSummary})
- Longest pause: ${params.longestPauseSec.toFixed(1)}s

Verbatim transcript:
"""
${params.transcript}
"""
`.trim();

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userPayload,
      config: {
      systemInstruction:
        'You are a speaking coach. Return JSON with: (1) coach_fix: exactly one actionable fix, max 25 words, no praise, no lists, specific to the transcript or metrics; (2) coach_example: one concrete, natural 2-4 sentence spoken example (about 45-70 words, written as exact words the speaker could say out loud) demonstrating how to apply coach_fix cleanly on this prompt using the selected framework with zero filler words; (3) beats_hit and beats_missed partitioning EVERY beat of the chosen framework; (4) beat_notes: an ordered array matching each beat of the framework, each with { label, landed (boolean), note (a super concise 5-12 word explanation of what in the speech landed it or what was missing) }.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          coach_fix: {
            type: Type.STRING,
            description: 'Exactly one actionable coaching fix, max 25 words, no praise, no lists.',
          },
          coach_example: {
            type: Type.STRING,
            description: 'A short, natural 2-4 sentence spoken example showing how to deliver this answer applying the coaching fix.',
          },
          beats_hit: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Framework beat labels that clearly landed in the speech.',
          },
          beats_missed: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Framework beat labels that were weak or missing.',
          },
          beat_notes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                landed: { type: Type.BOOLEAN },
                note: { type: Type.STRING },
              },
              required: ['label', 'landed', 'note'],
            },
            description: 'One concise entry per framework beat explaining what landed or what was missing.',
          },
        },
        required: ['coach_fix', 'coach_example', 'beats_hit', 'beats_missed', 'beat_notes'],
      },
    },
  }));

  const raw = (response.text ?? '{}').trim();
  const parsed = JSON.parse(raw) as {
    coach_fix?: string;
    coach_example?: string;
    beats_hit?: string[];
    beats_missed?: string[];
    beat_notes?: { label?: string; landed?: boolean; note?: string }[];
  };

  return {
    coach_fix: (parsed.coach_fix ?? '').trim(),
    coach_example: (parsed.coach_example ?? '').trim(),
    framework_beats_hit: normalizeFrameworkCheck(params.frameworkId, parsed),
  };
}

export async function convertIdeaToPrompt(rawText: string, durationSec = 60): Promise<string> {
  const ai = getClient();
  if (!ai) {
    // Clean deterministic fallback if key isn't set
    const topic = rawText.trim().replace(/[.?!]+$/, '');
    return `Explain ${topic} out loud, no notes, ${durationSec} seconds.`;
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Raw note: "${rawText.trim()}"\nTarget duration: ${durationSec} seconds`,
    config: {
      systemInstruction:
        'Convert the user note into one sharp, direct unscripted speaking prompt (under 18 words) in the style of: "Explain compound interest out loud, no notes, 60 seconds." or "Make the case for why we lost that deal in 60 seconds, no notes." Return only the single prompt sentence.',
    },
  });

  const text = (response.text ?? '').trim().replace(/^["']|["']$/g, '');
  if (!text) {
    const topic = rawText.trim().replace(/[.?!]+$/, '');
    return `Explain ${topic} out loud, no notes, ${durationSec} seconds.`;
  }
  return text;
}

export async function condenseScriptToBullets(scriptText: string): Promise<string[]> {
  const ai = getClient();
  if (!ai) {
    return scriptText
      .split(/[.!?\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 4)
      .slice(0, 5);
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: scriptText.trim(),
    config: {
      systemInstruction:
        'Convert this speaking script into 3 to 5 ultra-short cue bullet points (max 6 words each) so the speaker cannot read full sentences. Return JSON array of strings.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
  });

  try {
    const parsed = JSON.parse((response.text ?? '[]').trim());
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(String).slice(0, 6);
    }
  } catch {
    // ignore parse failure
  }
  return scriptText
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 4)
    .slice(0, 5);
}

export async function evaluateScriptRecall(params: {
  targetScript: string;
  scriptTitle: string;
  transcript: string;
  durationSec: number;
  wpm: number;
  fillerCount: number;
  longestPauseSec: number;
}): Promise<{ coach_fix: string; coach_example: string; recall_pct: number; missed_lines: string[] }> {
  const ai = getClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const userPayload = `
Script title: "${params.scriptTitle}"
Target script to memorize:
"""
${params.targetScript}
"""

Speaker metrics:
- Duration: ${params.durationSec}s
- Speed: ${params.wpm} WPM
- Fillers: ${params.fillerCount}
- Longest pause: ${params.longestPauseSec.toFixed(1)}s

Speaker's unassisted spoken delivery (verbatim transcript):
"""
${params.transcript}
"""
`.trim();

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userPayload,
      config: {
      systemInstruction:
        'You are a speaking coach evaluating how accurately a speaker delivered a memorized script without looking at it. Return JSON with: (1) coach_fix: exactly one actionable coaching fix, max 25 words, no praise, no lists; (2) coach_example: a short 1-3 sentence spoken example showing a smooth transition into the missed or drifted section; (3) recall_pct: integer 0-100; (4) missed_lines: up to 4 short key phrases skipped or drifted.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          coach_fix: {
            type: Type.STRING,
            description: 'Exactly one actionable fix, max 25 words, no praise, no lists.',
          },
          coach_example: {
            type: Type.STRING,
            description: 'A short spoken example demonstrating how to bridge smoothly into the missed lines.',
          },
          recall_pct: {
            type: Type.INTEGER,
            description: 'Accuracy percentage 0-100 of recalled lines and sequence.',
          },
          missed_lines: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Up to 4 short phrases or ideas from the script that were missed.',
          },
        },
        required: ['coach_fix', 'coach_example', 'recall_pct', 'missed_lines'],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    coach_fix?: string;
    coach_example?: string;
    recall_pct?: number;
    missed_lines?: string[];
  };

  const recallPct = Math.max(0, Math.min(100, Math.round(Number(parsed.recall_pct) || 0)));

  return {
    coach_fix: (parsed.coach_fix ?? '').trim(),
    coach_example: (parsed.coach_example ?? '').trim(),
    recall_pct: recallPct,
    missed_lines: Array.isArray(parsed.missed_lines)
      ? parsed.missed_lines.map(String).slice(0, 4)
      : [],
  };
}

export async function evaluateFixDrill(params: {
  targetFixText: string;
  promptText: string;
  transcript: string;
  durationSec: number;
  targetDurationSec: number;
  wordCount: number;
  fillerCount: number;
  fillerList: FillerOccurrence[];
  longestPauseSec: number;
  frameworkId: FrameworkId;
}): Promise<{
  fix_applied: boolean;
  fix_eval_note: string;
  coach_fix: string;
  coach_example: string;
  framework_beats_hit: FrameworkCheck;
}> {
  const ai = getClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const framework = FRAMEWORKS.find((f) => f.id === params.frameworkId) ?? FRAMEWORKS[0];
  const beatLabels = framework.beats.map((b, i) => `${i + 1}. ${b.label}: ${b.cue}`).join('\n');
  const fillerSummary =
    params.fillerList.length > 0
      ? params.fillerList.map((f) => `'${f.word}' (${f.count}x)`).join(', ')
      : 'none';

  const userPayload = `
Target Coach Fix the speaker deliberately practiced fixing:
"${params.targetFixText}"

Topic / prompt spoken on: "${params.promptText}"
Drill timer: ${params.targetDurationSec}s (actual duration: ${params.durationSec}s)
Framework context (${framework.name}):
${beatLabels}

Metrics:
- Words: ${params.wordCount}
- Filler words: ${params.fillerCount} total (${fillerSummary})
- Longest pause: ${params.longestPauseSec.toFixed(1)}s

Verbatim transcript from the ${params.targetDurationSec}s drill:
"""
${params.transcript}
"""
`.trim();

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userPayload,
      config: {
      systemInstruction: `You are a deliberate-practice speaking coach. The speaker just completed a short ${params.targetDurationSec}-second drill specifically to apply ONE target coach fix. Evaluate strictly from the transcript and metrics whether they successfully corrected that mistake in this take. Return JSON with: (1) fix_applied: true only if the transcript/metrics clearly show they applied the target fix; (2) fix_eval_note: one crisp, direct sentence (max 25 words) stating what they changed cleanly or where the same habit slipped; (3) coach_fix: one concise next actionable step (max 25 words) — either a micro-refinement to lock the win in or the exact adjustment needed next try; (4) coach_example: a tight, natural 1-3 sentence spoken example calibrated for a ${params.targetDurationSec}-second drill showing how to execute the fix cleanly on this topic; (5) beats_hit and beats_missed partitioning EVERY framework beat; (6) beat_notes: an ordered array matching each beat of the framework, each with { label, landed (boolean), note (5-12 words stating what landed or was missed) }.`,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          fix_applied: {
            type: Type.BOOLEAN,
            description: 'Whether the speaker deliberately and visibly applied the target coach fix.',
          },
          fix_eval_note: {
            type: Type.STRING,
            description: 'One direct sentence explaining how the fix landed or what slipped.',
          },
          coach_fix: {
            type: Type.STRING,
            description: 'Next concise actionable coaching adjustment (max 25 words).',
          },
          coach_example: {
            type: Type.STRING,
            description: 'A tight spoken example sized for a 15s or 30s drill applying the target fix cleanly.',
          },
          beats_hit: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          beats_missed: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          beat_notes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                landed: { type: Type.BOOLEAN },
                note: { type: Type.STRING },
              },
              required: ['label', 'landed', 'note'],
            },
          },
        },
        required: ['fix_applied', 'fix_eval_note', 'coach_fix', 'coach_example', 'beats_hit', 'beats_missed', 'beat_notes'],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    fix_applied?: boolean;
    fix_eval_note?: string;
    coach_fix?: string;
    coach_example?: string;
    beats_hit?: string[];
    beats_missed?: string[];
    beat_notes?: { label?: string; landed?: boolean; note?: string }[];
  };

  return {
    fix_applied: Boolean(parsed.fix_applied),
    fix_eval_note: (parsed.fix_eval_note ?? '').trim(),
    coach_fix: (parsed.coach_fix ?? '').trim(),
    coach_example: (parsed.coach_example ?? '').trim(),
    framework_beats_hit: normalizeFrameworkCheck(params.frameworkId, parsed),
  };
}

