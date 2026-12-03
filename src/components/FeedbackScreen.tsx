import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Circle, Download, Loader2, Pause, Pencil, RefreshCw, RotateCcw, Target, Timer, Video, Volume2, X } from 'lucide-react';
import { fetchAuthenticatedAudioBlobUrl, fetchDashboard, getRep, retryRepAnalysis, retryRepFeedback, updateRepTopic } from '../lib/api';
import { FILLER_WORDS_REGEX, FRAMEWORKS } from '../lib/constants';
import { formatTime } from '../lib/audio';
import { getLatestRepVideo } from '../lib/ephemeralMediaDb';
import type { CoachFixItem, DashboardState, RepPipelineStatus, RepRecord } from '../types';
import { WaveformPlayer, type AudioSeekRequest } from './WaveformPlayer';

function extensionForVideoMime(mime: string): string {
  return mime.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

function isPipelineActive(status: RepPipelineStatus | undefined): boolean {
  return status === 'RECORDED' || status === 'UPLOADED' || status === 'TRANSCRIBED' || status === 'COACHED';
}

interface FeedbackScreenProps {
  rep: RepRecord;
  coachFixes: CoachFixItem[];
  onRepProgress?: (rep: RepRecord) => void;
  onRepUpdated: (rep: RepRecord, dashboard: DashboardState) => void;
  onStartFixDrill: (fix: CoachFixItem, durationSec: 15 | 30) => void;
  onOpenFixesVault: () => void;
  onTryAgain: () => void;
  onDone: () => void;
}

function highlightFillers(
  text: string,
  durationSec: number,
  onSeekFiller: (timeSec: number) => void
): ReactNode[] {
  if (!text) return [];
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  const rx = new RegExp(FILLER_WORDS_REGEX.source, 'gi');
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = rx.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const ratio = match.index / Math.max(text.length, 1);
    const approxSec = Math.max(0, ratio * Math.max(durationSec, 1) - 0.4);
    parts.push(
      <button
        key={`f-${key++}`}
        type="button"
        onClick={() => onSeekFiller(approxSec)}
        title={`Jump to ~${formatTime(approxSec)}`}
        className="inline bg-[#1CB0F6]/20 hover:bg-[#1CB0F6]/35 text-[#1CB0F6] rounded px-1 py-0.5 font-medium underline decoration-[#1CB0F6]/45 underline-offset-2 transition-colors cursor-pointer"
      >
        {match[0]}
      </button>
    );
    lastIndex = rx.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function FeedbackScreen({
  rep,
  coachFixes,
  onRepProgress,
  onRepUpdated,
  onStartFixDrill,
  onOpenFixesVault,
  onTryAgain,
  onDone,
}: FeedbackScreenProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(rep.prompt_text);
  const [savingTitle, setSavingTitle] = useState(false);
  const [retryingAnalysis, setRetryingAnalysis] = useState(false);
  const [retryingFeedback, setRetryingFeedback] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<AudioSeekRequest | null>(null);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [videoRecord, setVideoRecord] = useState<{ blobUrl: string; mimeType: string } | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsBlobUrlRef = useRef<string | null>(null);
  const videoBlobUrlRef = useRef<string | null>(null);

  const isProcessing = isPipelineActive(rep.status);
  const isTranscribing = rep.status === 'RECORDED' || rep.status === 'UPLOADED';
  const hasTranscriptReady =
    rep.status === 'TRANSCRIBED' ||
    rep.status === 'COACHED' ||
    (rep.status === 'DONE' && rep.analysis_status === 'ok');

  useEffect(() => {
    setTitleDraft(rep.prompt_text);
    setEditingTitle(false);
    setRetryError(null);
    setSeekRequest(null);
    setTtsError(null);
    setTtsPlaying(false);
    setTtsLoading(false);
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
    }
    if (ttsBlobUrlRef.current) {
      URL.revokeObjectURL(ttsBlobUrlRef.current);
      ttsBlobUrlRef.current = null;
    }
  }, [rep.id, rep.prompt_text, rep.coach_example]);

  useEffect(() => {
    let cancelled = false;
    if (videoBlobUrlRef.current) {
      URL.revokeObjectURL(videoBlobUrlRef.current);
      videoBlobUrlRef.current = null;
    }
    setVideoRecord(null);

    void getLatestRepVideo(rep.user_id, rep.id).then((rec) => {
      if (cancelled || !rec) return;
      const blobUrl = URL.createObjectURL(rec.blob);
      videoBlobUrlRef.current = blobUrl;
      setVideoRecord({ blobUrl, mimeType: rec.mimeType });
    });

    return () => {
      cancelled = true;
      if (videoBlobUrlRef.current) {
        URL.revokeObjectURL(videoBlobUrlRef.current);
        videoBlobUrlRef.current = null;
      }
    };
  }, [rep.id, rep.user_id]);

  useEffect(() => {
    return () => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (ttsBlobUrlRef.current) {
        URL.revokeObjectURL(ttsBlobUrlRef.current);
        ttsBlobUrlRef.current = null;
      }
      if (videoBlobUrlRef.current) {
        URL.revokeObjectURL(videoBlobUrlRef.current);
        videoBlobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isProcessing) return;
    let cancelled = false;
    let inFlight = false;

    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await getRep(rep.id);
        if (cancelled) return;
        if (res.status === 'DONE' || res.status === 'FAILED') {
          const freshDash = await fetchDashboard();
          if (cancelled) return;
          const settledRep = freshDash.reps.find((r) => r.id === res.rep.id) ?? res.rep;
          onRepUpdated(settledRep, freshDash);
        } else if (
          res.rep.status !== rep.status ||
          res.rep.transcript !== rep.transcript ||
          res.rep.word_count !== rep.word_count
        ) {
          onRepProgress?.(res.rep);
        }
      } catch {
        // ignore transient poll failures
      } finally {
        inFlight = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void poll();
    }, 650);
    const intervalId = window.setInterval(() => {
      void poll();
    }, 1400);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [rep.id, rep.status, rep.transcript, rep.word_count, isProcessing, onRepProgress, onRepUpdated]);

  const framework = FRAMEWORKS.find((f) => f.id === rep.framework_used) ?? FRAMEWORKS[0];
  const analysisFailed = !isProcessing && rep.analysis_status === 'failed';
  const coachingFailed =
    !isProcessing &&
    !analysisFailed &&
    (rep.coaching_status === 'failed' || (!rep.coach_fix.trim() && Boolean(rep.transcript.trim())));
  const linkedFix =
    (rep.target_fix_id ? coachFixes.find((f) => f.id === rep.target_fix_id) : null) ||
    coachFixes.find((f) => f.source_rep_id === rep.id) ||
    null;

  const handleSaveTitle = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = titleDraft.trim();
    if (cleaned.length < 2) return;
    setSavingTitle(true);
    try {
      const res = await updateRepTopic(rep.id, cleaned);
      onRepUpdated(res.rep, res.dashboard);
      setEditingTitle(false);
    } finally {
      setSavingTitle(false);
    }
  };

  const handleRetryAnalysis = async () => {
    if (!rep.audio_url || retryingAnalysis) return;
    setRetryingAnalysis(true);
    setRetryError(null);
    try {
      const res = await retryRepAnalysis(rep.id);
      onRepUpdated(res.rep, res.dashboard);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not retry analysis right now.');
    } finally {
      setRetryingAnalysis(false);
    }
  };

  const handleRetryFeedback = async () => {
    if (retryingFeedback) return;
    setRetryingFeedback(true);
    setRetryError(null);
    try {
      const res = await retryRepFeedback(rep.id);
      onRepUpdated(res.rep, res.dashboard);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not retry coach feedback right now.');
    } finally {
      setRetryingFeedback(false);
    }
  };

  const handleToggleCoachTts = async () => {
    setTtsError(null);
    if (ttsPlaying && ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      setTtsPlaying(false);
      return;
    }
    if (ttsAudioRef.current && ttsBlobUrlRef.current) {
      try {
        await ttsAudioRef.current.play();
        setTtsPlaying(true);
      } catch {
        setTtsPlaying(false);
      }
      return;
    }

    setTtsLoading(true);
    try {
      const { blobUrl } = await fetchAuthenticatedAudioBlobUrl(`/api/reps/${rep.id}/coach-audio`);
      ttsBlobUrlRef.current = blobUrl;
      const audio = new Audio(blobUrl);
      audio.onended = () => setTtsPlaying(false);
      audio.onpause = () => setTtsPlaying(false);
      audio.onplay = () => setTtsPlaying(true);
      ttsAudioRef.current = audio;
      await audio.play();
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Could not play spoken example right now.');
    } finally {
      setTtsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-6">
      {/* Header Metadata (Unboxed text with · separators) */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
          <span>
            {isProcessing
              ? isTranscribing
                ? 'Transcribing rep'
                : 'Coaching rep'
              : rep.completed
              ? 'Completed rep'
              : 'Incomplete rep'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{framework.shortName}</span>
          <span aria-hidden="true">·</span>
          <span>
            {new Date(rep.created_at).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            })}
          </span>
        </div>
        {editingTitle ? (
          <form onSubmit={handleSaveTitle} className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              className="flex-1 min-h-[42px] bg-[#16161A] border border-[#1CB0F6]/60 rounded-xl px-3.5 text-sm text-[#F4F4F6] focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingTitle || titleDraft.trim().length < 2}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(rep.prompt_text);
                  setEditingTitle(false);
                }}
                aria-label="Cancel editing topic"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#F4F4F6] leading-snug">
              {rep.prompt_text}
            </h1>
            <button
              type="button"
              onClick={() => {
                setTitleDraft(rep.prompt_text);
                setEditingTitle(true);
              }}
              aria-label="Edit topic title"
              title="Edit topic title"
              className="shrink-0 mt-0.5 min-h-[34px] px-2.5 rounded-xl bg-[#16161A] border border-white/10 text-xs font-medium text-[#A1A1AA] hover:text-[#1CB0F6] hover:border-[#1CB0F6]/40 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
          </div>
        )}
      </div>

      {/* Optional Temporary Video (with audio) Playback & Combined Download */}
      {videoRecord && (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Video className="w-4 h-4 text-[#1CB0F6] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#F4F4F6]">
                  Video with audio
                </div>
                <div className="text-[11px] text-[#71717A]">
                  Saved in this browser only · Auto-deletes when you take a new rep
                </div>
              </div>
            </div>
            <a
              href={videoRecord.blobUrl}
              download={`riff-${rep.id.slice(0, 8)}-video.${extensionForVideoMime(videoRecord.mimeType)}`}
              className="min-h-[36px] px-3.5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download video (with audio)</span>
            </a>
          </div>
          <div className="rounded-xl overflow-hidden bg-black border border-white/[0.06]">
            <video
              controls
              playsInline
              src={videoRecord.blobUrl}
              className="w-full max-h-[340px] object-contain"
            />
          </div>
        </div>
      )}

      {/* Audio Playback with Filler Highlights & Separate Audio Download */}
      {rep.audio_url ? (
        <WaveformPlayer
          audioUrl={rep.audio_url}
          peaks={rep.waveform_peaks}
          durationSec={rep.duration_sec}
          fillerList={rep.filler_list}
          seekRequest={seekRequest}
          label={videoRecord ? 'Audio track only' : undefined}
          downloadFileName={`riff-${rep.id.slice(0, 8)}-audio`}
        />
      ) : (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl px-5 py-4 flex items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-medium text-[#E4E4E7]">
              Audio deleted after newer rep
            </div>
            <p className="text-xs text-[#71717A]">
              Only your feedback, transcript, and fluency metrics are kept to save space.
            </p>
          </div>
          <span className="font-mono text-xs text-[#A1A1AA] shrink-0">
            {formatTime(rep.duration_sec)}
          </span>
        </div>
      )}

      {/* Top-line Metrics */}
      <div className={`grid grid-cols-2 ${rep.script_recall ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3`}>
        {rep.script_recall && (
          <div className="bg-[#16161A] border border-[#1CB0F6]/30 rounded-2xl p-4 col-span-2 sm:col-span-1">
            <div className="text-xs text-[#A1A1AA]">Recall</div>
            <div className="font-mono text-2xl font-semibold text-[#1CB0F6] tabular-nums mt-1">
              {analysisFailed ? '—' : `${rep.script_recall.recall_pct}%`}
            </div>
          </div>
        )}

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Duration</div>
          <div className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {formatTime(rep.duration_sec)}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Fluency</div>
          <div className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {isTranscribing ? (
              <span className="text-[#71717A]">...</span>
            ) : analysisFailed || rep.fluency_score == null ? (
              '—'
            ) : (
              <>
                {rep.fluency_score}
                <span className="text-xs font-normal text-[#A1A1AA]">/100</span>
              </>
            )}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Fillers</div>
          <div className="font-mono text-2xl font-semibold text-[#1CB0F6] tabular-nums mt-1">
            {isTranscribing ? <span className="text-[#71717A]">...</span> : analysisFailed ? '—' : rep.filler_count}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Longest pause</div>
          <div className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {rep.longest_pause_sec.toFixed(1)}s
          </div>
        </div>
      </div>

      {/* ONE Prominent Coach Card */}
      <div className="bg-[#16161A] border border-[#1CB0F6]/35 rounded-3xl p-6 sm:p-8 space-y-5">
        {rep.target_fix_text && !analysisFailed && (
          <div
            className={`rounded-2xl border p-4 space-y-2 ${
              rep.fix_applied
                ? 'bg-emerald-500/[0.07] border-emerald-500/30'
                : 'bg-[#0E0E10] border-[#1CB0F6]/30'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                <Target className="w-3.5 h-3.5 text-[#1CB0F6]" />
                <span>{rep.target_duration_sec}s fix drill</span>
              </span>
              <span
                className={`font-semibold ${
                  rep.fix_applied ? 'text-emerald-400' : 'text-[#1CB0F6]'
                }`}
              >
                {rep.fix_applied ? '✓ Fix applied cleanly' : 'Keep drilling · Needs another take'}
              </span>
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Target: <span className="text-[#E4E4E7]">{rep.target_fix_text}</span>
            </p>
            {rep.fix_eval_note && (
              <p className="text-sm text-[#F4F4F6] font-medium leading-relaxed">
                {rep.fix_eval_note}
              </p>
            )}
          </div>
        )}

        <div>
          <div className="text-xs font-medium text-[#1CB0F6] mb-3">
            {isProcessing
              ? 'Live analysis pipeline'
              : rep.target_fix_text
              ? 'Next refinement'
              : 'Your one fix for next time'}
          </div>

          {isProcessing ? (
            <div className="space-y-4">
              <p className="font-display text-xl sm:text-2xl font-semibold text-[#F4F4F6] leading-snug">
                {isTranscribing
                  ? 'Transcribing your recording verbatim...'
                  : 'Transcript ready — building your coach fix...'}
              </p>

              <div className="space-y-2.5 bg-[#0E0E10] border border-white/[0.06] rounded-2xl p-4 text-xs">
                <div className="flex items-center gap-2.5 text-emerald-400">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Audio uploaded and saved</span>
                </div>
                <div
                  className={`flex items-center gap-2.5 ${
                    hasTranscriptReady ? 'text-emerald-400' : 'text-[#1CB0F6]'
                  }`}
                >
                  {hasTranscriptReady ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  )}
                  <span>
                    {hasTranscriptReady
                      ? `Transcribed verbatim (${rep.word_count} words · ${rep.filler_count} fillers)`
                      : 'Normalizing audio to 16kHz & transcribing verbatim'}
                  </span>
                </div>
                <div
                  className={`flex items-center gap-2.5 ${
                    hasTranscriptReady ? 'text-[#1CB0F6]' : 'text-[#71717A]'
                  }`}
                >
                  {hasTranscriptReady ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <Circle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {rep.target_fix_text
                      ? 'Evaluating your fix drill & structure'
                      : rep.script_id
                      ? 'Checking script recall & picking one fix'
                      : `Checking ${framework.shortName} beats & picking one fix`}
                  </span>
                </div>
              </div>
            </div>
          ) : analysisFailed ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="font-display text-xl sm:text-2xl font-semibold text-[#F4F4F6] leading-snug">
                  Couldn&apos;t analyze this one — your rep is still logged.
                </p>
                <p className="text-sm text-[#A1A1AA]">
                  {rep.analysis_error || 'Audio playback and duration were saved. Retry analysis on this recording or record a new take.'}
                </p>
                {retryError && (
                  <p role="alert" className="text-xs text-rose-400">
                    {retryError}
                  </p>
                )}
              </div>

              {rep.audio_url && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleRetryAnalysis}
                    disabled={retryingAnalysis}
                    className="btn-tactile-amber min-h-[42px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[#49C3FF] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    {retryingAnalysis ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{retryingAnalysis ? 'Retrying analysis...' : 'Retry analysis (keep recording)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onTryAgain}
                    disabled={retryingAnalysis}
                    className="min-h-[42px] px-4 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] inline-flex items-center gap-2 hover:border-[#1CB0F6]/50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#1CB0F6]" />
                    <span>Record new take</span>
                  </button>
                </div>
              )}
            </div>
          ) : coachingFailed ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="font-display text-xl sm:text-2xl font-semibold text-[#F4F4F6] leading-snug">
                  Transcript saved — coach feedback couldn&apos;t load.
                </p>
                <p className="text-sm text-[#A1A1AA]">
                  {rep.coaching_error || 'Your transcript, filler count, and fluency score are saved. Retry coaching without re-transcribing.'}
                </p>
                {retryError && (
                  <p role="alert" className="text-xs text-rose-400">
                    {retryError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleRetryFeedback}
                  disabled={retryingFeedback}
                  className="btn-tactile-amber min-h-[42px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[#49C3FF] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {retryingFeedback ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{retryingFeedback ? 'Generating feedback...' : 'Retry coach feedback'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F4F6] leading-[1.3]">
                {rep.coach_fix}
              </p>

              {rep.coach_example ? (
                <div className="pt-4 border-t border-white/[0.08] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-[#1CB0F6]">
                      Example of how to answer it
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleCoachTts()}
                      disabled={ttsLoading}
                      className="min-h-[32px] px-3 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 hover:text-[#1CB0F6] inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {ttsLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1CB0F6]" />
                      ) : ttsPlaying ? (
                        <Pause className="w-3.5 h-3.5 text-[#1CB0F6]" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-[#1CB0F6]" />
                      )}
                      <span>
                        {ttsLoading ? 'Generating voice...' : ttsPlaying ? 'Pause example' : 'Listen to example'}
                      </span>
                    </button>
                  </div>
                  <p className="text-sm leading-relaxed text-[#E4E4E7] bg-[#0E0E10] border border-white/[0.06] rounded-2xl p-4">
                    &ldquo;{rep.coach_example}&rdquo;
                  </p>
                  {ttsError && (
                    <p role="alert" className="text-xs text-rose-400">
                      {ttsError}
                    </p>
                  )}
                </div>
              ) : rep.transcript.trim() ? (
                <div className="pt-3 border-t border-white/[0.08]">
                  <button
                    type="button"
                    onClick={handleRetryFeedback}
                    disabled={retryingFeedback}
                    className="text-xs font-medium text-[#1CB0F6] inline-flex items-center gap-1.5 hover:underline disabled:opacity-60 cursor-pointer"
                  >
                    {retryingFeedback ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{retryingFeedback ? 'Generating example answer...' : 'Generate an example answer'}</span>
                  </button>
                </div>
              ) : null}

              {linkedFix && (
                <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(linkedFix, 15)}
                      className="btn-tactile-amber min-h-[38px] px-3.5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
                    >
                      <Timer className="w-3.5 h-3.5" />
                      <span>{rep.target_fix_text ? 'Drill 15s again' : 'Practice this fix · 15s'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(linkedFix, 30)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-semibold text-[#F4F4F6] inline-flex items-center gap-1.5 hover:border-[#1CB0F6]/50 cursor-pointer whitespace-nowrap"
                    >
                      <Timer className="w-3.5 h-3.5 text-[#1CB0F6]" />
                      <span>{rep.target_fix_text ? 'Drill 30s' : 'Practice this fix · 30s'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onOpenFixesVault}
                    className="text-xs font-medium text-[#A1A1AA] hover:text-[#1CB0F6] cursor-pointer"
                  >
                    All saved fixes →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Details Section (Transcript + Framework Check) */}
      {!analysisFailed && (detailsOpen || hasTranscriptReady || !isTranscribing) && (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setDetailsOpen((o) => !o)}
            className="w-full min-h-[52px] px-5 py-3 flex items-center justify-between text-sm font-medium text-[#E4E4E7] hover:bg-white/[0.02] transition-colors cursor-pointer"
          >
            <span>Details · Transcript &amp; framework check</span>
            {detailsOpen ? (
              <ChevronUp className="w-4 h-4 text-[#A1A1AA]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#A1A1AA]" />
            )}
          </button>

          {detailsOpen && (
            <div className="px-5 pb-6 pt-2 border-t border-white/[0.06] space-y-6">
              {rep.script_id ? (
                rep.script_recall ? (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-medium text-[#A1A1AA]">
                        Script recall check · {rep.script_recall.recall_pct}% match
                      </h3>
                    </div>
                    {rep.script_recall.missed_lines.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs text-[#1CB0F6]">Lines skipped or drifted</div>
                        <ul className="space-y-1.5 text-sm text-[#D4D4D8]">
                          {rep.script_recall.missed_lines.map((line, i) => (
                            <li key={i} className="bg-[#0E0E10] border border-white/[0.06] rounded-xl px-3.5 py-2">
                              &ldquo;{line}&rdquo;
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-xs text-emerald-400">
                        You hit all key lines from memory.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-medium text-[#A1A1AA]">
                      Script recall check
                    </h3>
                    <span className="font-mono text-xs text-[#1CB0F6]">
                      {isProcessing ? 'Scoring...' : 'Not scored'}
                    </span>
                  </div>
                )
              ) : (() => {
                const { beats_hit, beats_missed, beat_notes } = rep.framework_beats_hit;
                const hasEvaluatedBeats =
                  (beat_notes && beat_notes.length > 0) ||
                  beats_hit.length > 0 ||
                  beats_missed.length > 0;

                const beatRows =
                  beat_notes && beat_notes.length > 0
                    ? beat_notes
                    : (() => {
                        const hitQueue = [...beats_hit.map((b) => b.toLowerCase())];
                        return framework.beats.map((b) => {
                          const hitIdx = hitQueue.indexOf(b.label.toLowerCase());
                          const landed = hitIdx >= 0;
                          if (hitIdx >= 0) hitQueue.splice(hitIdx, 1);
                          return {
                            label: b.label,
                            landed: hasEvaluatedBeats ? landed : false,
                            note: b.cue,
                          };
                        });
                      })();

                const landedCount = beatRows.filter((b) => b.landed).length;

                return (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-[#A1A1AA]">
                        Framework check · {framework.name}
                      </h3>
                      <span className="font-mono text-xs text-[#1CB0F6] tabular-nums">
                        {isProcessing
                          ? 'Scoring...'
                          : !hasEvaluatedBeats
                          ? 'Not scored'
                          : landedCount === 0
                          ? `0 / ${beatRows.length} beats landed`
                          : landedCount === beatRows.length
                          ? `All ${beatRows.length} beats landed`
                          : `${landedCount} / ${beatRows.length} beats landed`}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {beatRows.map((row, i) => (
                        <div
                          key={`${row.label}-${i}`}
                          className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-3 ${
                            !hasEvaluatedBeats
                              ? 'bg-[#0E0E10] border-white/[0.06]'
                              : row.landed
                              ? 'bg-emerald-500/[0.06] border-emerald-500/25'
                              : 'bg-[#0E0E10] border-white/[0.08]'
                          }`}
                        >
                          <span
                            className={`font-mono text-xs font-semibold shrink-0 mt-0.5 ${
                              !hasEvaluatedBeats
                                ? 'text-[#71717A]'
                                : row.landed
                                ? 'text-emerald-400'
                                : 'text-[#1CB0F6]'
                            }`}
                          >
                            {!hasEvaluatedBeats ? `0${i + 1}` : row.landed ? '✓ Hit' : '— Miss'}
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-semibold text-[#F4F4F6] mr-1.5">
                              {row.label}:
                            </span>
                            <span className="text-xs text-[#A1A1AA] leading-relaxed">
                              {row.note}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Full Transcript */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3 className="text-xs font-medium text-[#A1A1AA]">
                    Full transcript
                    {rep.filler_count > 0 && rep.audio_url && (
                      <span className="ml-2 text-[#1CB0F6]/80 font-normal">
                        · Tap any highlighted filler to jump there
                      </span>
                    )}
                  </h3>
                  <span className="font-mono text-xs text-[#71717A] tabular-nums">
                    {isTranscribing ? 'Transcribing...' : `${rep.word_count} words`}
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-[#D4D4D8] whitespace-pre-wrap">
                  {rep.transcript
                    ? highlightFillers(rep.transcript, rep.duration_sec, (timeSec) => {
                        setSeekRequest({ timeSec, nonce: Date.now() });
                      })
                    : isTranscribing
                    ? 'Waiting for verbatim transcript...'
                    : 'No transcript available.'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Primary Actions */}
      <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
        <button
          type="button"
          onClick={onTryAgain}
          disabled={retryingAnalysis || retryingFeedback}
          className="w-full sm:flex-1 min-h-[48px] rounded-xl bg-[#16161A] border border-white/15 text-sm font-medium text-[#F4F4F6] hover:border-[#1CB0F6]/50 disabled:opacity-60 transition-colors cursor-pointer"
        >
          Record new take
        </button>
        <button
          type="button"
          onClick={onDone}
          disabled={retryingAnalysis || retryingFeedback}
          className="w-full sm:flex-1 min-h-[48px] rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-sm font-semibold hover:bg-[#49C3FF] active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
}
