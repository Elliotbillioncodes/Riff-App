import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Check, ChevronDown, ChevronUp, Loader2, Pause, Pencil, Play, RefreshCw, RotateCcw, Shuffle, Sparkles, Square, Target, X } from 'lucide-react';
import { condenseScriptBullets, submitRep, updateWeanStage } from '../lib/api';
import { downsamplePeaks, formatTime, getSupportedAudioMimeType, getSupportedVideoMimeType } from '../lib/audio';
import { IMPROMPTU_DECK_CARDS, RUNG_CONFIG, type DeckTopic } from '../lib/constants';
import { clearLatestRepVideo, saveLatestRepVideo } from '../lib/ephemeralMediaDb';
import { removePendingUpload, savePendingUpload } from '../lib/pendingUploadDb';
import type { CoachFixItem, DashboardState, FrameworkId, RepRecord, ScriptItem, UserProfile } from '../types';

interface VoiceParticle {
  nx: number;
  ny: number;
  radius: number;
  baseAlpha: number;
  band: 'low' | 'mid' | 'high';
  binOffset: number;
  phase: number;
  driftSpeed: number;
}

function createVoiceParticles(count = 108): VoiceParticle[] {
  const particles: VoiceParticle[] = [];
  for (let i = 0; i < count; i++) {
    // Golden-angle spiral inside a wide horizontal vocal ellipse
    const t = (i + 0.5) / count;
    const angle = i * 2.399963229728653;
    const radial = Math.sqrt(t);
    const nx = Math.cos(angle) * radial * 0.92;
    const ny = Math.sin(angle) * radial * 0.72;

    const band: VoiceParticle['band'] =
      radial < 0.48 ? 'low' : radial < 0.78 ? 'mid' : 'high';

    particles.push({
      nx,
      ny,
      radius: band === 'low' ? 2.4 + (i % 3) * 0.7 : band === 'mid' ? 1.8 + (i % 3) * 0.55 : 1.3 + (i % 2) * 0.5,
      baseAlpha: band === 'low' ? 0.45 : band === 'mid' ? 0.34 : 0.24,
      band,
      binOffset: (i * 7) % 18,
      phase: (i * 0.618) % (Math.PI * 2),
      driftSpeed: 0.7 + (i % 5) * 0.18,
    });
  }
  return particles;
}

function renderVoiceParticles(
  canvas: HTMLCanvasElement,
  particles: VoiceParticle[],
  timeSec: number,
  metrics: {
    rms: number;
    low: number;
    mid: number;
    high: number;
    brightness: number;
    freqData?: Uint8Array;
  }
) {
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return;

  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const spreadX = w * 0.4;
  const spreadY = h * 0.34;

  ctx2d.clearRect(0, 0, w, h);

  // Subtle central acoustic aura breathing with loudness and pitch brightness
  const glowRadius = Math.max(w * 0.22, w * (0.24 + metrics.rms * 0.22));
  const glow = ctx2d.createRadialGradient(cx, cy, 4, cx, cy, glowRadius);
  const auraAlpha = 0.08 + metrics.rms * 0.22;
  glow.addColorStop(0, `rgba(28, 176, 246, ${auraAlpha.toFixed(3)})`);
  glow.addColorStop(0.55, `rgba(56, 189, 248, ${(auraAlpha * 0.35).toFixed(3)})`);
  glow.addColorStop(1, 'rgba(28, 176, 246, 0)');
  ctx2d.fillStyle = glow;
  ctx2d.fillRect(0, 0, w, h);

  // Faint center horizon axis
  ctx2d.strokeStyle = `rgba(28, 176, 246, ${(0.07 + metrics.rms * 0.14).toFixed(3)})`;
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  ctx2d.moveTo(w * 0.12, cy);
  ctx2d.lineTo(w * 0.88, cy);
  ctx2d.stroke();

  // Harmonic speed gently rises with higher vocal pitch/brightness, stays grounded on deeper pitch
  const harmonicRate = 2.2 + metrics.brightness * 3.4;

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const bandEnergy =
      p.band === 'low' ? metrics.low : p.band === 'mid' ? metrics.mid : metrics.high;
    const binVal = metrics.freqData
      ? (metrics.freqData[2 + p.binOffset + (p.band === 'low' ? 0 : p.band === 'mid' ? 12 : 34)] ?? 0) / 255
      : 0;

    const voiceDrive = Math.min(1, bandEnergy * 0.72 + binVal * 0.42 + metrics.rms * 0.36);

    // Gentle idle drift + pitch/tonality vibration around equilibrium anchor
    const idleX = Math.cos(timeSec * 0.65 * p.driftSpeed + p.phase) * 3.5;
    const idleY = Math.sin(timeSec * 0.85 * p.driftSpeed + p.phase * 1.3) * 3.0;

    const vibAmp = voiceDrive * (p.band === 'low' ? 18 : p.band === 'mid' ? 22 : 16);
    const vibY =
      Math.sin(timeSec * (harmonicRate + (p.band === 'high' ? 2.4 : 0)) + p.phase + p.nx * 3.2) *
      vibAmp;
    const vibX =
      Math.cos(timeSec * (harmonicRate * 0.7) + p.phase * 1.7) *
      (voiceDrive * 7);

    // Subtle expansion outward as voice builds
    const radialExpand = 1 + voiceDrive * 0.18;
    const px = cx + p.nx * spreadX * radialExpand + idleX + vibX;
    const py = cy + p.ny * spreadY * radialExpand + idleY + vibY;

    const r = p.radius * (1 + voiceDrive * 0.75);
    const alpha = Math.min(0.98, p.baseAlpha + voiceDrive * 0.62);

    // Tonality tint: deeper/warmer tones -> crisp #1CB0F6, brighter inflection -> sky-ice #BAE6FD
    const toneMix = Math.min(1, Math.max(0, metrics.brightness * 0.75 + (p.band === 'high' ? 0.3 : 0)));
    const red = Math.round(28 + toneMix * 158);
    const green = Math.round(176 + toneMix * 54);
    const blue = Math.round(246 + toneMix * 7);

    if (voiceDrive > 0.25) {
      ctx2d.fillStyle = `rgba(${red}, ${green}, ${blue}, ${(alpha * 0.2).toFixed(3)})`;
      ctx2d.beginPath();
      ctx2d.arc(px, py, r * 2.2, 0, Math.PI * 2);
      ctx2d.fill();
    }

    ctx2d.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
    ctx2d.beginPath();
    ctx2d.arc(px, py, r, 0, Math.PI * 2);
    ctx2d.fill();
  }
}

interface RecordingScreenProps {
  user: UserProfile;
  promptId: string | null;
  ideaId: string | null;
  activeScript?: ScriptItem | null;
  scriptMode?: 'blind' | 'cues';
  activeFix?: CoachFixItem | null;
  forcedDurationSec?: number;
  unscriptedOnly?: boolean;
  promptText: string;
  frameworkId: FrameworkId;
  onCancelBeforeStart: () => void;
  onCompleteRep: (rep: RepRecord, dashboard: DashboardState) => void;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

export function RecordingScreen({
  user,
  promptId,
  ideaId,
  activeScript = null,
  scriptMode = 'blind',
  activeFix = null,
  forcedDurationSec,
  unscriptedOnly = false,
  promptText,
  frameworkId,
  onCancelBeforeStart,
  onCompleteRep,
  onDashboardUpdate,
}: RecordingScreenProps) {
  const rungCfg = RUNG_CONFIG.find((r) => r.rung === user.current_rung) ?? RUNG_CONFIG[2];
  const [topicMode, setTopicMode] = useState<'default' | 'deck' | 'custom'>('default');
  const [studioDeckCard, setStudioDeckCard] = useState<DeckTopic | null>(null);
  const [editablePrompt, setEditablePrompt] = useState(promptText);
  const [customDraft, setCustomDraft] = useState('');
  const [fixDrillSec, setFixDrillSec] = useState<15 | 30>(forcedDurationSec === 30 ? 30 : 15);
  const [showFixExample, setShowFixExample] = useState(false);

  const targetSec: number = activeFix
    ? fixDrillSec
    : activeScript
    ? activeScript.estimated_duration_sec
    : topicMode === 'deck'
    ? 60
    : (forcedDurationSec ?? rungCfg.durationSec);
  const targetLabel =
    RUNG_CONFIG.find((r) => r.durationSec === targetSec)?.label ?? formatTime(targetSec);

  const [phase, setPhase] = useState<'ready' | 'recording' | 'analyzing'>('ready');
  const [isPaused, setIsPaused] = useState(false);
  const [timeLeft, setTimeLeft] = useState<number>(targetSec);
  const [cameraOn, setCameraOn] = useState(user.camera_default);
  const [micError, setMicError] = useState<string | null>(null);

  // Script Wean Mode
  const [weanEnabled, setWeanEnabled] = useState(Boolean(activeScript && scriptMode === 'cues'));
  const [weanStage, setWeanStage] = useState<1 | 2 | 3>(
    activeScript ? (scriptMode === 'cues' ? 2 : 3) : user.wean_stage || 1
  );
  const [scriptText, setScriptText] = useState(activeScript ? activeScript.content : '');
  const [bullets, setBullets] = useState<string[]>(activeScript ? activeScript.cue_bullets : []);
  const [condensing, setCondensing] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<VoiceParticle[]>(createVoiceParticles(108));
  const idleRafRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoStopPromiseRef = useRef<Promise<{ blob: Blob; mimeType: string } | null> | null>(null);
  const pendingVideoRef = useRef<{ blob: Blob; mimeType: string } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const startMsRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  const pauseStartMsRef = useRef<number | null>(null);
  const totalPausedMsRef = useRef<number>(0);
  const samplesRef = useRef<number[]>([]);
  const silenceStartMsRef = useRef<number | null>(null);
  const longestPauseMsRef = useRef<number>(0);
  const completedRef = useRef<boolean>(false);
  const discardAndResetRef = useRef<boolean>(false);
  const pendingSubmissionRef = useRef<Parameters<typeof submitRep>[0] | null>(null);
  const [hasPendingRetry, setHasPendingRetry] = useState(false);

  useEffect(() => {
    if (!activeScript) {
      setWeanStage(user.wean_stage || 1);
    }
  }, [user.wean_stage, activeScript]);

  useEffect(() => {
    setEditablePrompt(promptText);
    setTopicMode('default');
    setStudioDeckCard(null);
    setCustomDraft('');
  }, [promptText]);

  useEffect(() => {
    if (activeFix) {
      setFixDrillSec(forcedDurationSec === 30 ? 30 : 15);
      setShowFixExample(false);
    }
  }, [activeFix?.id, forcedDurationSec]);

  useEffect(() => {
    if (phase === 'ready') {
      setTimeLeft(targetSec);
    }
  }, [targetSec, phase]);

  const activeChosenPrompt =
    topicMode === 'deck' && studioDeckCard
      ? studioDeckCard.topic
      : topicMode === 'custom' && customDraft.trim()
      ? customDraft.trim()
      : editablePrompt.trim() || promptText;

  const handleDrawStudioDeckCard = () => {
    const candidates = IMPROMPTU_DECK_CARDS.filter((c) => c.id !== studioDeckCard?.id);
    const picked = candidates[Math.floor(Math.random() * candidates.length)] ?? IMPROMPTU_DECK_CARDS[0];
    setStudioDeckCard(picked);
    setTopicMode('deck');
  };

  // Manage optional camera stream cleanly
  useEffect(() => {
    let active = true;
    async function syncCamera() {
      if (cameraOn) {
        if (cameraStreamRef.current) {
          const hasLiveTrack = cameraStreamRef.current
            .getVideoTracks()
            .some((t) => t.readyState === 'live');
          if (hasLiveTrack) {
            if (videoRef.current && videoRef.current.srcObject !== cameraStreamRef.current) {
              videoRef.current.srcObject = cameraStreamRef.current;
            }
            return;
          }
        }
        if (phase !== 'ready') return;
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
          if (!active) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          cameraStreamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
          }
        } catch {
          setCameraOn(false);
        }
      } else if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
        cameraStreamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
      }
    }
    syncCamera();
    return () => {
      active = false;
    };
  }, [cameraOn, phase]);

  useEffect(() => {
    if (phase !== 'ready') {
      if (idleRafRef.current) {
        cancelAnimationFrame(idleRafRef.current);
        idleRafRef.current = null;
      }
      return;
    }

    const startIdle = performance.now();
    const renderIdle = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        renderVoiceParticles(canvas, particlesRef.current, (now - startIdle) / 1000, {
          rms: 0.04,
          low: 0.05,
          mid: 0.04,
          high: 0.03,
          brightness: 0.35,
        });
      }
      idleRafRef.current = requestAnimationFrame(renderIdle);
    };
    idleRafRef.current = requestAnimationFrame(renderIdle);

    return () => {
      if (idleRafRef.current) {
        cancelAnimationFrame(idleRafRef.current);
        idleRafRef.current = null;
      }
    };
  }, [phase]);

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, []);

  function cleanupMedia() {
    if (idleRafRef.current) cancelAnimationFrame(idleRafRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
      try {
        videoRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    videoRecorderRef.current = null;
    videoStopPromiseRef.current = null;
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    }
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }

  const handleCondenseBullets = async () => {
    if (!scriptText.trim()) return;
    setCondensing(true);
    try {
      const res = await condenseScriptBullets(scriptText);
      setBullets(res.bullets);
      setWeanStage(2);
    } catch {
      // ignore
    } finally {
      setCondensing(false);
    }
  };

  const handleSelectWeanStage = async (stage: 1 | 2 | 3) => {
    setWeanStage(stage);
    try {
      const res = await updateWeanStage(stage);
      onDashboardUpdate(res.dashboard);
    } catch {
      // ignore
    }
  };

  const stopVideoRecorder = async (): Promise<{ blob: Blob; mimeType: string } | null> => {
    const vRec = videoRecorderRef.current;
    const promise = videoStopPromiseRef.current;
    if (vRec && vRec.state !== 'inactive') {
      try {
        vRec.stop();
      } catch {
        // ignore
      }
    }
    videoRecorderRef.current = null;
    videoStopPromiseRef.current = null;
    if (!promise) return null;
    try {
      return await Promise.race([
        promise,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500)),
      ]);
    } catch {
      return null;
    }
  };

  const persistOrClearLatestVideo = async (repId: string) => {
    const captured = pendingVideoRef.current;
    pendingVideoRef.current = null;
    if (captured && captured.blob.size >= 256) {
      await saveLatestRepVideo({
        userId: user.id,
        repId,
        blob: captured.blob,
        mimeType: captured.mimeType,
        savedAtIso: new Date().toISOString(),
      }).catch(() => {});
    } else {
      await clearLatestRepVideo(user.id).catch(() => {});
    }
  };

  const handleRetryPendingUpload = async () => {
    const payload = pendingSubmissionRef.current;
    if (!payload) return;
    setMicError(null);
    setPhase('analyzing');
    try {
      const res = await submitRep(payload);
      await removePendingUpload(payload.clientRequestId);
      await persistOrClearLatestVideo(res.rep.id);
      pendingSubmissionRef.current = null;
      setHasPendingRetry(false);
      onCompleteRep(res.rep, res.dashboard);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Failed to upload recording.');
      setPhase('ready');
    }
  };

  const beginRecording = async () => {
    setMicError(null);
    pendingSubmissionRef.current = null;
    pendingVideoRef.current = null;
    videoStopPromiseRef.current = null;
    setHasPendingRetry(false);
    discardAndResetRef.current = false;
    isPausedRef.current = false;
    setIsPaused(false);
    pauseStartMsRef.current = null;
    totalPausedMsRef.current = 0;
    samplesRef.current = [];
    silenceStartMsRef.current = null;
    longestPauseMsRef.current = 0;
    completedRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      audioStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const preferredMime = getSupportedAudioMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 40000 })
          : new MediaRecorder(stream, { audioBitsPerSecond: 40000 });
      } catch {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      }
      recorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      // Optional combined video+audio local recorder when camera is active
      videoRecorderRef.current = null;
      videoStopPromiseRef.current = null;
      if (cameraOn && cameraStreamRef.current) {
        const liveVideoTracks = cameraStreamRef.current
          .getVideoTracks()
          .filter((t) => t.readyState === 'live');
        if (liveVideoTracks.length > 0) {
          try {
            const combinedStream = new MediaStream([
              ...liveVideoTracks,
              ...stream.getAudioTracks(),
            ]);
            const preferredVideoMime = getSupportedVideoMimeType();
            const vRec = preferredVideoMime
              ? new MediaRecorder(combinedStream, { mimeType: preferredVideoMime })
              : new MediaRecorder(combinedStream);
            const videoChunks: BlobPart[] = [];
            vRec.ondataavailable = (ev) => {
              if (ev.data.size > 0) videoChunks.push(ev.data);
            };
            videoStopPromiseRef.current = new Promise((resolve) => {
              vRec.onstop = () => {
                const actualVideoMime = vRec.mimeType || preferredVideoMime || 'video/webm';
                const vBlob = new Blob(videoChunks, { type: actualVideoMime });
                resolve(vBlob.size >= 256 ? { blob: vBlob, mimeType: actualVideoMime } : null);
              };
              vRec.onerror = () => resolve(null);
            });
            videoRecorderRef.current = vRec;
          } catch {
            videoRecorderRef.current = null;
            videoStopPromiseRef.current = null;
          }
        }
      }

      recorder.onstop = async () => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        if (timerRef.current) window.clearInterval(timerRef.current);

        // Stop & flush combined video+audio recorder before stopping hardware tracks
        const capturedVideo = await stopVideoRecorder();

        if (audioStreamRef.current) {
          audioStreamRef.current.getTracks().forEach((t) => t.stop());
          audioStreamRef.current = null;
        }
        if (cameraStreamRef.current) {
          cameraStreamRef.current.getTracks().forEach((t) => t.stop());
          cameraStreamRef.current = null;
          if (videoRef.current) videoRef.current.srcObject = null;
        }
        if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
        }

        if (discardAndResetRef.current) {
          discardAndResetRef.current = false;
          pendingVideoRef.current = null;
          samplesRef.current = [];
          silenceStartMsRef.current = null;
          longestPauseMsRef.current = 0;
          completedRef.current = false;
          const canvas = canvasRef.current;
          if (canvas) {
            const ctx2d = canvas.getContext('2d');
            if (ctx2d) ctx2d.clearRect(0, 0, canvas.width, canvas.height);
          }
          setTimeLeft(targetSec);
          setPhase('ready');
          return;
        }

        const ongoingPauseMs =
          isPausedRef.current && pauseStartMsRef.current !== null
            ? Date.now() - pauseStartMsRef.current
            : 0;
        const activeElapsedMs = Math.max(
          0,
          Date.now() - startMsRef.current - totalPausedMsRef.current - ongoingPauseMs
        );
        const elapsedSec = Math.max(1, Math.min(targetSec, Math.round(activeElapsedMs / 1000)));
        const actualMime = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(chunks, { type: actualMime });

        isPausedRef.current = false;
        setIsPaused(false);
        pauseStartMsRef.current = null;

        if (blob.size < 128) {
          pendingVideoRef.current = null;
          setMicError('No audio was captured from your microphone. Check your mic input and try again.');
          setTimeLeft(targetSec);
          setPhase('ready');
          return;
        }

        pendingVideoRef.current = capturedVideo;
        setPhase('analyzing');
        try {
          const peaks = downsamplePeaks(samplesRef.current, 64);
          const longestPauseSec = Math.round((longestPauseMsRef.current / 1000) * 10) / 10;

          const chosenPrompt = activeChosenPrompt;
          const topicWasChanged = topicMode !== 'default' || chosenPrompt !== promptText;

          const payload: Parameters<typeof submitRep>[0] = {
            promptId: topicWasChanged || activeFix ? null : promptId,
            ideaId: topicWasChanged || activeFix ? null : ideaId,
            scriptId: activeScript ? activeScript.id : null,
            targetFixId: activeFix ? activeFix.id : null,
            promptText: chosenPrompt,
            audioBlob: blob,
            mimeType: actualMime,
            bitrate: 40000,
            durationSec: elapsedSec,
            targetDurationSec: targetSec,
            longestPauseSec,
            waveformPeaks: peaks,
            frameworkId,
            weanStageUsed: activeScript
              ? (scriptMode === 'cues' ? 2 : 3)
              : activeFix || unscriptedOnly || topicMode === 'deck'
              ? 3
              : weanEnabled
              ? weanStage
              : 3,
            completed: completedRef.current,
            clientRequestId: crypto.randomUUID(),
          };

          await savePendingUpload({
            ...payload,
            scriptId: payload.scriptId ?? null,
            targetFixId: payload.targetFixId ?? null,
            userId: user.id,
            savedAtIso: new Date().toISOString(),
          });

          pendingSubmissionRef.current = payload;
          const res = await submitRep(payload);
          await removePendingUpload(payload.clientRequestId);
          await persistOrClearLatestVideo(res.rep.id);
          pendingSubmissionRef.current = null;
          setHasPendingRetry(false);
          onCompleteRep(res.rep, res.dashboard);
        } catch (err) {
          setHasPendingRetry(Boolean(pendingSubmissionRef.current));
          setMicError(
            err instanceof Error
              ? `${err.message} Your recording is safely backed up locally — tap Retry upload.`
              : 'Failed to upload recording. Your audio is safely backed up locally.'
          );
          setPhase('ready');
        }
      };

      startMsRef.current = Date.now();
      setTimeLeft(targetSec);
      recorder.start(250);
      if (videoRecorderRef.current) {
        try {
          videoRecorderRef.current.start(250);
        } catch {
          videoRecorderRef.current = null;
          videoStopPromiseRef.current = null;
        }
      }
      setPhase('recording');

      const PEAK_STEP_MS = 80;
      let lastPeakStepMs = Date.now();
      let bucketPeakAmp = 0.08;
      let smoothRms = 0.04;
      let smoothLow = 0.05;
      let smoothMid = 0.04;
      let smoothHigh = 0.03;
      let smoothBrightness = 0.35;

      const draw = () => {
        const now = Date.now();
        if (isPausedRef.current) {
          const canvas = canvasRef.current;
          if (canvas) {
            renderVoiceParticles(canvas, particlesRef.current, now / 1000, {
              rms: 0.03,
              low: 0.04,
              mid: 0.03,
              high: 0.02,
              brightness: 0.3,
            });
          }
          rafRef.current = requestAnimationFrame(draw);
          return;
        }

        analyser.getByteTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData);

        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const elapsedMs = Math.max(0, now - startMsRef.current - totalPausedMsRef.current);

        // Track longest silence pause after initial 0.8s spin-up
        if (elapsedMs > 800) {
          if (rms < 0.018) {
            if (silenceStartMsRef.current === null) {
              silenceStartMsRef.current = now;
            } else {
              const pauseDur = now - silenceStartMsRef.current;
              if (pauseDur > longestPauseMsRef.current) {
                longestPauseMsRef.current = pauseDur;
              }
            }
          } else {
            silenceStartMsRef.current = null;
          }
        }

        // Capture audio envelope peaks in background for saved Feedback waveform
        const amp = Math.min(1, Math.max(0.06, rms * 4.5));
        bucketPeakAmp = Math.max(bucketPeakAmp, amp);
        if (now - lastPeakStepMs >= PEAK_STEP_MS) {
          samplesRef.current.push(bucketPeakAmp);
          bucketPeakAmp = amp;
          lastPeakStepMs = now;
        }

        // Extract vocal pitch/tonality bands & spectral centroid from FFT bins
        let lowSum = 0;
        for (let i = 1; i <= 10; i++) lowSum += freqData[i];
        const lowTarget = Math.min(1, lowSum / (10 * 195));

        let midSum = 0;
        for (let i = 11; i <= 36; i++) midSum += freqData[i];
        const midTarget = Math.min(1, midSum / (26 * 165));

        let highSum = 0;
        for (let i = 37; i <= 80; i++) highSum += freqData[i];
        const highTarget = Math.min(1, highSum / (44 * 125));

        let weightedIdx = 0;
        let magTotal = 0;
        for (let i = 1; i <= 56; i++) {
          const m = freqData[i];
          weightedIdx += i * m;
          magTotal += m;
        }
        const centroidTarget =
          magTotal > 32 ? Math.min(1, Math.max(0, ((weightedIdx / magTotal) - 4) / 26)) : smoothBrightness;

        const rmsTarget = Math.min(1, Math.max(0.04, rms * 4.8));
        smoothRms += (rmsTarget - smoothRms) * 0.22;
        smoothLow += (lowTarget - smoothLow) * 0.24;
        smoothMid += (midTarget - smoothMid) * 0.24;
        smoothHigh += (highTarget - smoothHigh) * 0.24;
        smoothBrightness += (centroidTarget - smoothBrightness) * 0.14;

        const canvas = canvasRef.current;
        if (canvas) {
          renderVoiceParticles(canvas, particlesRef.current, elapsedMs / 1000, {
            rms: smoothRms,
            low: smoothLow,
            mid: smoothMid,
            high: smoothHigh,
            brightness: smoothBrightness,
            freqData,
          });
        }

        rafRef.current = requestAnimationFrame(draw);
      };
      rafRef.current = requestAnimationFrame(draw);

      timerRef.current = window.setInterval(() => {
        if (isPausedRef.current) return;
        const elapsed = Math.floor(
          Math.max(0, Date.now() - startMsRef.current - totalPausedMsRef.current) / 1000
        );
        const rem = Math.max(0, targetSec - elapsed);
        setTimeLeft(rem);
        if (rem <= 0) {
          completedRef.current = true;
          if (timerRef.current) window.clearInterval(timerRef.current);
          if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
          }
        }
      }, 200);
    } catch {
      setMicError('Microphone access denied. Please allow microphone access to record your rep.');
    }
  };

  const handleTogglePause = () => {
    const rec = recorderRef.current;
    const vRec = videoRecorderRef.current;
    if (!rec || rec.state === 'inactive') return;

    if (!isPausedRef.current) {
      try {
        if (typeof rec.pause === 'function' && rec.state === 'recording') {
          rec.pause();
        }
        if (vRec && typeof vRec.pause === 'function' && vRec.state === 'recording') {
          vRec.pause();
        }
      } catch {
        // Fallback if browser omits pause
      }
      isPausedRef.current = true;
      pauseStartMsRef.current = Date.now();
      silenceStartMsRef.current = null;
      setIsPaused(true);
    } else {
      if (pauseStartMsRef.current !== null) {
        totalPausedMsRef.current += Date.now() - pauseStartMsRef.current;
        pauseStartMsRef.current = null;
      }
      try {
        if (typeof rec.resume === 'function' && rec.state === 'paused') {
          rec.resume();
        }
        if (vRec && typeof vRec.resume === 'function' && vRec.state === 'paused') {
          vRec.resume();
        }
      } catch {
        // Fallback if browser omits resume
      }
      isPausedRef.current = false;
      setIsPaused(false);
    }
  };

  // Stop early — still saves & analyzes as incomplete rep
  const handleFinishEarly = () => {
    completedRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  // Discard current take without saving and reset back to ready
  const handleStartOver = () => {
    discardAndResetRef.current = true;
    isPausedRef.current = false;
    setIsPaused(false);
    pauseStartMsRef.current = null;
    totalPausedMsRef.current = 0;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupMedia();
      setTimeLeft(targetSec);
      setPhase('ready');
    }
  };

  const canGraduateWean = user.wean_clean_reps >= 3 && weanStage < 3;

  return (
    <div className="fixed inset-0 z-50 bg-[#0E0E10] text-[#F4F4F6] flex flex-col justify-between px-5 sm:px-8 py-6 overflow-y-auto">
      {/* Top Bar: Small Prompt + Camera / Wean Controls */}
      <header className="w-full max-w-3xl mx-auto flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[#71717A] font-mono mb-1.5">
            {activeFix
              ? `Fix drill · ${targetSec}s · Deliberate correction`
              : activeScript
              ? scriptMode === 'blind'
                ? 'Blind recall · Script hidden'
                : 'Cue recall · Bullet prompts only'
              : topicMode === 'deck' && studioDeckCard
              ? `Deck card · ${studioDeckCard.angle} · 60s unscripted`
              : topicMode === 'custom'
              ? `Your custom topic · ${formatTime(targetSec)}`
              : unscriptedOnly
              ? phase === 'recording'
                ? 'Impromptu deck · 60s live · No pause'
                : 'Impromptu deck · 60s unscripted'
              : phase === 'recording'
              ? 'Recording live · Finish or start over anytime'
              : `Target · ${targetLabel}`}
          </div>

          {phase === 'ready' && activeFix && (
            <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
              {([15, 30] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setFixDrillSec(sec)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer ${
                    fixDrillSec === sec
                      ? 'bg-[#1CB0F6] text-[#0E0E10]'
                      : 'bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
                  }`}
                >
                  {sec}s drill
                </button>
              ))}
            </div>
          )}

          {phase === 'ready' && !activeScript && !activeFix && (
            <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
              <button
                type="button"
                onClick={() => {
                  setTopicMode('default');
                  setStudioDeckCard(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  topicMode === 'default'
                    ? 'bg-[#1CB0F6] text-[#0E0E10] font-semibold'
                    : 'bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
                }`}
              >
                {unscriptedOnly ? 'Selected card' : 'Prompt'}
              </button>
              <button
                type="button"
                onClick={handleDrawStudioDeckCard}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  topicMode === 'deck'
                    ? 'bg-[#1CB0F6] text-[#0E0E10] font-semibold'
                    : 'bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
                }`}
              >
                <Shuffle className="w-3 h-3" />
                <span>{topicMode === 'deck' ? 'Shuffle another card' : 'Shuffle topic deck'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!customDraft && topicMode === 'default') {
                    setCustomDraft('');
                  }
                  setTopicMode('custom');
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  topicMode === 'custom'
                    ? 'bg-[#1CB0F6] text-[#0E0E10] font-semibold'
                    : 'bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>Enter my own topic</span>
              </button>
            </div>
          )}

          {phase === 'ready' && topicMode === 'custom' && !activeScript ? (
            <div className="space-y-1.5">
              <input
                type="text"
                autoFocus
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                placeholder="Enter the exact topic title you want to talk about..."
                className="w-full min-h-[42px] bg-[#16161A] border border-[#1CB0F6]/60 rounded-xl px-3.5 text-sm text-[#F4F4F6] placeholder:text-[#71717A] focus:outline-none focus:border-[#1CB0F6]"
              />
              <p className="text-[11px] text-[#71717A]">
                This title will be used for AI coaching and saved in your Rep history.
              </p>
            </div>
          ) : (
            <p className="text-sm sm:text-base text-[#E4E4E7] leading-snug break-words">
              {activeChosenPrompt}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={phase !== 'ready'}
            onClick={() => setCameraOn((v) => !v)}
            aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
            title={phase !== 'ready' ? 'Camera setting locked during rep' : undefined}
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              phase !== 'ready' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
            } ${
              cameraOn
                ? 'bg-[#1D1D22] border-[#1CB0F6]/50 text-[#1CB0F6]'
                : 'bg-[#16161A] border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
            }`}
          >
            {cameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
            <span className="hidden sm:inline">{cameraOn ? 'Cam on' : 'Cam off'}</span>
          </button>

          {phase === 'ready' && (
            <button
              type="button"
              onClick={() => {
                cleanupMedia();
                onCancelBeforeStart();
              }}
              aria-label="Close recording studio"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#16161A] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* Center Stage: Timer + Waveform + Optional Camera + Optional Script Wean */}
      <main className="w-full max-w-3xl mx-auto my-auto py-6 flex flex-col items-center">
        {phase === 'analyzing' ? (
          <div className="text-center space-y-4 py-12">
            <Loader2 className="w-10 h-10 text-[#1CB0F6] animate-spin mx-auto" />
            <h2 className="font-display text-2xl font-semibold">
              {activeFix ? 'Checking your fix drill' : 'Analyzing your rep'}
            </h2>
            <p className="text-sm text-[#A1A1AA]">
              {activeFix
                ? `Evaluating whether you applied the target fix in ${targetSec}s.`
                : 'Transcribing speech, counting fillers, and picking your one fix.'}
            </p>
          </div>
        ) : (
          <>
            {cameraOn && (
              <div className="w-full max-w-xs mb-6 space-y-2">
                <div className="w-full aspect-video rounded-2xl overflow-hidden bg-[#16161A] border border-white/10">
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                </div>
                {phase === 'ready' && (
                  <p className="text-[11px] text-[#71717A] text-center leading-snug">
                    Video + audio records locally so you can watch or download it — auto-deletes on your next rep.
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col items-center gap-2">
              <div className="font-mono text-6xl sm:text-7xl font-semibold tracking-tight text-[#F4F4F6] tabular-nums">
                {formatTime(timeLeft)}
              </div>
              {phase === 'recording' && isPaused && (
                <span className="px-2.5 py-0.5 rounded-lg bg-[#16161A] border border-[#1CB0F6]/50 font-mono text-[11px] font-semibold text-[#1CB0F6]">
                  PAUSED · Tap Resume when ready
                </span>
              )}
            </div>

            <div className="w-full max-w-lg mt-6 mb-6">
              <canvas
                ref={canvasRef}
                width={720}
                height={192}
                className="w-full h-36 rounded-2xl bg-[#16161A]/55 border border-white/[0.06]"
              />
            </div>

            {/* Coach Fix Target Card (when in 15s / 30s deliberate fix drill mode) */}
            {activeFix ? (
              <div className="w-full max-w-lg bg-[#16161A] border border-[#1CB0F6]/40 rounded-2xl p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-[#1CB0F6] inline-flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5" />
                    <span>Apply this fix in {targetSec}s</span>
                  </span>
                  {phase === 'ready' && activeFix.coach_example && (
                    <button
                      type="button"
                      onClick={() => setShowFixExample((v) => !v)}
                      className="text-xs text-[#A1A1AA] hover:text-[#1CB0F6] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{showFixExample ? 'Hide example' : 'Peek example'}</span>
                      {showFixExample ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </div>
                <p className="font-display text-base sm:text-lg font-semibold text-[#F4F4F6] leading-snug">
                  {activeFix.coach_fix}
                </p>
                {phase === 'ready' && showFixExample && activeFix.coach_example && (
                  <p className="text-xs leading-relaxed text-[#D4D4D8] bg-[#0E0E10] border border-white/[0.06] rounded-xl p-3">
                    &ldquo;{activeFix.coach_example}&rdquo;
                  </p>
                )}
              </div>
            ) : activeScript && scriptMode === 'blind' ? (
              <div className="w-full max-w-lg bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 text-center">
                <p className="text-xs text-[#A1A1AA]">
                  Script hidden. Deliver <span className="text-[#F4F4F6] font-medium">{activeScript.title}</span> from memory — missing lines will be highlighted after you finish.
                </p>
              </div>
            ) : unscriptedOnly ? (
              <div className="w-full max-w-lg bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 text-center">
                <p className="text-xs text-[#A1A1AA] leading-relaxed">
                  Unscripted 60s challenge — repeat the topic to buy time, split into past, present &amp; future, or zoom into one vivid detail.
                </p>
              </div>
            ) : (
            <div className="w-full max-w-lg">
              <div className="flex items-center justify-between gap-3 mb-2">
                <button
                  type="button"
                  onClick={() => setWeanEnabled((v) => !v)}
                  className="min-h-[40px] text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F6] inline-flex items-center gap-2 cursor-pointer"
                >
                  <span>Script Wean Mode</span>
                  <span className="text-[#1CB0F6]">
                    {weanEnabled ? `On · Stage ${weanStage}` : 'Off'}
                  </span>
                </button>

                {weanEnabled && (
                  <div className="flex items-center gap-1 bg-[#16161A] p-1 rounded-lg border border-white/[0.06]">
                    {([1, 2, 3] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => handleSelectWeanStage(s)}
                        className={`px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
                          weanStage === s
                            ? 'bg-[#1CB0F6] text-[#0E0E10] font-semibold'
                            : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {s === 1 ? 'Script' : s === 2 ? 'Bullets' : 'Blank'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {weanEnabled && (
                <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 space-y-3">
                  {canGraduateWean && (
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
                      <span className="text-xs text-[#1CB0F6]">
                        3 clean reps at Stage {weanStage}. Ready to graduate?
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSelectWeanStage((weanStage + 1) as 2 | 3)}
                        className="px-3 py-1.5 rounded-lg bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Move to Stage {weanStage + 1}
                      </button>
                    </div>
                  )}

                  {weanStage === 1 && (
                    <div className="space-y-2">
                      {phase === 'ready' ? (
                        <textarea
                          rows={3}
                          value={scriptText}
                          onChange={(e) => setScriptText(e.target.value)}
                          placeholder="Paste or jot your full script here..."
                          className="w-full bg-[#0E0E10] border border-white/10 rounded-xl p-3 text-sm text-[#F4F4F6] placeholder:text-[#52525B] focus:outline-none focus:border-[#1CB0F6]"
                        />
                      ) : (
                        <p className="text-sm text-[#E4E4E7] leading-relaxed max-h-36 overflow-y-auto">
                          {scriptText || 'No script entered.'}
                        </p>
                      )}
                      {phase === 'ready' && scriptText.trim().length > 10 && (
                        <button
                          type="button"
                          onClick={handleCondenseBullets}
                          disabled={condensing}
                          className="text-xs text-[#1CB0F6] inline-flex items-center gap-1.5 hover:underline cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{condensing ? 'Converting to bullets...' : 'Convert to Stage 2 bullet cues'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {weanStage === 2 && (
                    <div className="space-y-2">
                      {bullets.length > 0 ? (
                        <ul className="space-y-1.5 text-sm text-[#E4E4E7]">
                          {bullets.map((b, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="font-mono text-xs text-[#1CB0F6] mt-0.5">•</span>
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[#A1A1AA]">
                          Switch to Stage 1 to paste a script and condense it into bullet cues, or speak from memory.
                        </p>
                      )}
                    </div>
                  )}

                  {weanStage === 3 && (
                    <p className="text-xs text-[#A1A1AA] text-center py-2">
                      Stage 3 · Blank screen. Trust your memory.
                    </p>
                  )}
                </div>
              )}
            </div>
            )}

            {micError && (
              <p role="alert" className="mt-4 text-sm text-rose-400 text-center max-w-md">
                {micError}
              </p>
            )}
          </>
        )}
      </main>

      {/* Bottom Action Bar */}
      <footer className="w-full max-w-3xl mx-auto flex flex-col items-center gap-3 pb-2">
        {phase === 'ready' && (
          <div className="w-full max-w-sm flex flex-col items-center gap-2.5">
            {hasPendingRetry && (
              <button
                type="button"
                onClick={handleRetryPendingUpload}
                className="w-full min-h-[54px] rounded-full bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#49C3FF] active:scale-[0.98] transition-all cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry upload &amp; analysis</span>
              </button>
            )}
            <button
              type="button"
              onClick={beginRecording}
              className={`w-full min-h-[56px] rounded-full font-display font-bold text-base active:scale-[0.98] transition-all cursor-pointer ${
                hasPendingRetry
                  ? 'bg-[#1D1D22] border border-white/15 text-[#F4F4F6] hover:border-[#1CB0F6]/60'
                  : 'bg-[#1CB0F6] text-[#0E0E10] hover:bg-[#49C3FF]'
              }`}
            >
              {hasPendingRetry
                ? 'Start over with a new recording'
                : activeFix
                ? `Start ${targetSec}s fix drill`
                : activeScript
                ? scriptMode === 'blind'
                  ? `Start blind recall (${formatTime(targetSec)})`
                  : `Start cue recall (${formatTime(targetSec)})`
                : unscriptedOnly
                ? `Start ${formatTime(targetSec)} unscripted talk`
                : `Start ${targetLabel} rep`}
            </button>
          </div>
        )}

        {phase === 'recording' && (
          <div className="flex flex-col items-center gap-2.5 w-full max-w-lg">
            <div className="w-full flex flex-col sm:flex-row items-center gap-2.5">
              <button
                type="button"
                onClick={handleFinishEarly}
                className="w-full sm:flex-1 min-h-[52px] rounded-full bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#49C3FF] active:scale-[0.98] transition-all cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                <span>Finish &amp; analyze</span>
              </button>
              <button
                type="button"
                onClick={handleTogglePause}
                className={`w-full sm:w-auto px-5 min-h-[52px] rounded-full border font-medium text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap ${
                  isPaused
                    ? 'bg-[#1CB0F6]/15 border-[#1CB0F6] text-[#1CB0F6]'
                    : 'bg-[#1D1D22] border-white/15 text-[#F4F4F6] hover:border-[#1CB0F6]/60'
                }`}
              >
                {isPaused ? (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-4 h-4" />
                    <span>Pause</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleStartOver}
                className="w-full sm:w-auto px-5 min-h-[52px] rounded-full bg-[#1D1D22] border border-white/15 text-[#F4F4F6] font-medium text-sm inline-flex items-center justify-center gap-2 hover:border-[#1CB0F6]/60 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 text-[#1CB0F6]" />
                <span>Start over</span>
              </button>
            </div>
            <span className="text-xs text-[#71717A] text-center">
              Pause anytime during long takes, Finish &amp; analyze to save now, or Start over to discard.
            </span>
          </div>
        )}
      </footer>
    </div>
  );
}
