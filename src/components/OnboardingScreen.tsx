import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, Mic, Square } from 'lucide-react';
import { saveOnboarding } from '../lib/api';
import { downsamplePeaks, formatTime, getSupportedAudioMimeType } from '../lib/audio';
import { ONBOARDING_DURATIONS, ONBOARDING_GOALS } from '../lib/constants';
import type { DashboardState } from '../types';
import { RiffMascot, RiffSpeechBubble } from './RiffMascot';
import { WaveformPlayer } from './WaveformPlayer';

interface OnboardingScreenProps {
  onComplete: (dashboard: DashboardState) => void;
  onGoogleSignIn?: () => Promise<void>;
  signingIn?: boolean;
  authError?: string | null;
}

export function OnboardingScreen({
  onComplete,
  onGoogleSignIn,
  signingIn = false,
  authError = null,
}: OnboardingScreenProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedGoals, setSelectedGoals] = useState<string[]>(['Speak without a script']);
  const [startingRung, setStartingRung] = useState<number>(3);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  // Step 3 mic test state
  const [micStatus, setMicStatus] = useState<'idle' | 'recording' | 'done' | 'error'>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [testTimeLeft, setTestTimeLeft] = useState(10);
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
  const [testPeaks, setTestPeaks] = useState<number[]>([]);
  const [testDuration, setTestDuration] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(28).fill(0.12));

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const samplesRef = useRef<number[]>([]);
  const startMsRef = useRef<number>(0);

  function stopAllStreams() {
    try {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    } catch {
      // ignore
    }
    try {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = null;
    } catch {
      // ignore
    }
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      // ignore recorder state errors
    }
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    } catch {
      // ignore
    }
    try {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    return () => {
      stopAllStreams();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (testAudioUrl) URL.revokeObjectURL(testAudioUrl);
    };
  }, [testAudioUrl]);

  const toggleGoal = (goal: string) => {
    setSelectedGoals((prev) =>
      prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal]
    );
  };

  const handleFinish = async (skip = false) => {
    stopAllStreams();
    setSaveError(null);
    setSaving(true);
    try {
      const dashboard = await saveOnboarding(
        skip ? [] : selectedGoals,
        skip ? 3 : startingRung
      );
      onComplete(dashboard);
    } catch (err) {
      setSaveError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not enter the gym right now. Please try again.'
      );
      setSaving(false);
    }
  };

  const startMicTest = async () => {
    setMicError(null);
    if (testAudioUrl) {
      URL.revokeObjectURL(testAudioUrl);
      setTestAudioUrl(null);
    }
    samplesRef.current = [];
    setTestTimeLeft(10);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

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
      analyser.fftSize = 128;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const mimeType = getSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: finalMime });
        const url = URL.createObjectURL(blob);
        const elapsed = Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000));
        setTestAudioUrl(url);
        setTestDuration(elapsed);
        setTestPeaks(downsamplePeaks(samplesRef.current, 48));
        setMicStatus('done');
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
      };

      startMsRef.current = Date.now();
      recorder.start(250);
      setMicStatus('recording');

      const BAR_STEP_MS = 50;
      let lastBarStepMs = Date.now();
      let bucketPeak = 0.08;

      const tick = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const val = (dataArray[i] - 128) / 128;
          sum += val * val;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        const normalized = Math.min(1, Math.max(0.08, rms * 4.5));
        bucketPeak = Math.max(bucketPeak, normalized);

        const now = Date.now();
        if (now - lastBarStepMs >= BAR_STEP_MS) {
          const nextBar = bucketPeak;
          samplesRef.current.push(nextBar);
          setLiveBars((prev) => [...prev.slice(1), nextBar]);
          bucketPeak = normalized;
          lastBarStepMs = now;
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startMsRef.current) / 1000);
        const rem = Math.max(0, 10 - elapsed);
        setTestTimeLeft(rem);
        if (rem <= 0) {
          if (timerRef.current) window.clearInterval(timerRef.current);
          if (rafRef.current) cancelAnimationFrame(rafRef.current);
          if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
          }
        }
      }, 200);
    } catch {
      setMicStatus('error');
      setMicError(
        'Microphone access was blocked. Allow microphone permission in your browser settings and try again.'
      );
    }
  };

  const stopMicTest = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const progressRatio = step === 1 ? 0.33 : step === 2 ? 0.67 : micStatus === 'done' ? 1 : 0.9;

  const mascotMood =
    step === 3 && micStatus === 'done'
      ? 'excited'
      : step === 3 && micStatus === 'recording'
      ? 'listening'
      : step === 2
      ? 'encouraging'
      : 'default';

  const speechText =
    step === 1
      ? 'What are you working on?'
      : step === 2
      ? 'How long can you talk right now without notes?'
      : micStatus === 'done'
      ? "Sounding crisp! Let's start your first rep."
      : micStatus === 'recording'
      ? 'Listening now — say anything out loud.'
      : 'Quick 10-second mic test to confirm audio works.';

  return (
    <div className="min-h-screen bg-[#0E0E10] text-[#F4F4F6] flex flex-col justify-between">
      {/* Top Progress Bar Header */}
      <header className="w-full max-w-3xl mx-auto px-5 sm:px-8 pt-6 pb-4 flex items-center gap-4">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
            aria-label="Previous step"
            className="min-h-[44px] min-w-[44px] rounded-xl text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-white/[0.04] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <span className="font-display text-lg font-bold tracking-tight text-[#F4F4F6] shrink-0">
            Riff
          </span>
        )}

        <div className="flex-1 h-3.5 rounded-full bg-[#1C1C22] overflow-hidden p-0.5 border border-white/[0.06]">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#1CB0F6] relative overflow-hidden"
            initial={false}
            animate={{ scaleX: progressRatio }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 220, damping: 24 }
            }
            style={{ originX: 0 }}
          >
            <div className="absolute inset-x-2 top-0.5 h-1 rounded-full bg-white/30" />
          </motion.div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onGoogleSignIn && (
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              disabled={signingIn || saving}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#16161A] border border-white/15 text-xs font-medium text-[#F4F4F6] hover:border-[#1CB0F6]/60 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {signingIn ? 'Signing in...' : 'Sign in'}
            </button>
          )}
          <button
            type="button"
            onClick={() => handleFinish(true)}
            disabled={saving}
            className="min-h-[44px] px-3 text-sm font-medium text-[#A1A1AA] hover:text-[#F4F4F6] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Skip
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-xl mx-auto px-5 sm:px-6 my-auto py-6">
        {/* Mascot + Speech Bubble Prompt */}
        <div className="flex flex-col sm:flex-row items-center sm:items-center gap-4 mb-8">
          <RiffMascot mood={mascotMood} size="md" />
          <AnimatePresence mode="wait">
            <motion.div
              key={`${step}-${micStatus}`}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex-1 w-full sm:w-auto"
            >
              <RiffSpeechBubble text={speechText} direction="left" />
            </motion.div>
          </AnimatePresence>
        </div>

        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div
              key="step-1"
              initial={prefersReducedMotion ? false : { opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-3"
            >
              <p className="text-xs text-[#71717A] mb-3">
                Pick everything that fits — sets your daily coaching lens.
              </p>
              {ONBOARDING_GOALS.map((goal, idx) => {
                const active = selectedGoals.includes(goal);
                return (
                  <motion.button
                    key={goal}
                    type="button"
                    onClick={() => toggleGoal(goal)}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.04, duration: 0.18 }}
                    className={`btn-tactile-dark w-full min-h-[58px] px-5 rounded-2xl border text-left flex items-center justify-between gap-4 cursor-pointer ${
                      active
                        ? 'bg-[#1D1D24] border-[#1CB0F6] text-[#F4F4F6]'
                        : 'bg-[#16161A] border-white/[0.1] text-[#D4D4D8] hover:border-white/25 hover:text-[#F4F4F6]'
                    }`}
                  >
                    <span className="text-[15px] font-medium">{goal}</span>
                    <span
                      className={`w-6 h-6 rounded-lg flex items-center justify-center border transition-colors shrink-0 ${
                        active
                          ? 'bg-[#1CB0F6] border-[#1CB0F6] text-[#0E0E10]'
                          : 'border-white/20 bg-[#0E0E10]'
                      }`}
                    >
                      {active && <Check className="w-3.5 h-3.5 stroke-[2.8]" />}
                    </span>
                  </motion.button>
                );
              })}
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="step-2"
              initial={prefersReducedMotion ? false : { opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              <p className="text-xs text-[#71717A]">
                Pick your starting rung up to 60s. Longer fluency levels (2min, 3min, 5min, 10min, 15min, and 20min) unlock step-by-step as you master each stage.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {ONBOARDING_DURATIONS.map((opt, idx) => {
                  const active = startingRung === opt.rung;
                  return (
                    <motion.button
                      key={opt.rung}
                      type="button"
                      onClick={() => setStartingRung(opt.rung)}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: idx * 0.05, duration: 0.18 }}
                      className={`btn-tactile-dark min-h-[108px] p-5 rounded-2xl border text-left flex flex-col justify-between cursor-pointer ${
                        active
                          ? 'bg-[#1D1D24] border-[#1CB0F6]'
                          : 'bg-[#16161A] border-white/[0.1] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums">
                          {opt.label}
                        </span>
                        <span className="font-mono text-xs text-[#1CB0F6]">Rung {opt.rung}</span>
                      </div>
                      <div className="text-xs text-[#A1A1AA] mt-2 leading-snug">{opt.subtitle}</div>
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="step-3"
              initial={prefersReducedMotion ? false : { opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-6 space-y-5"
            >
              {micStatus === 'recording' ? (
                <div className="space-y-5 text-center py-2">
                  <div className="font-mono text-4xl font-semibold text-[#1CB0F6] tabular-nums">
                    {formatTime(testTimeLeft)}
                  </div>
                  <div className="h-14 flex items-center justify-center gap-1">
                    {liveBars.map((val, idx) => (
                      <div
                        key={idx}
                        style={{ height: `${Math.max(12, Math.round(val * 100))}%` }}
                        className="w-1.5 rounded-full bg-[#1CB0F6] transition-all duration-75"
                      />
                    ))}
                  </div>
                  <p className="text-sm text-[#A1A1AA]">
                    Introduce yourself or describe what you see around you.
                  </p>
                  <button
                    type="button"
                    onClick={stopMicTest}
                    className="btn-tactile-dark min-h-[48px] px-6 rounded-2xl bg-[#1D1D22] border border-white/15 text-[#F4F4F6] text-sm font-medium inline-flex items-center gap-2 hover:border-[#1CB0F6]/50 cursor-pointer"
                  >
                    <Square className="w-4 h-4 fill-current text-[#1CB0F6]" />
                    <span>Stop test</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {testAudioUrl && (
                    <WaveformPlayer
                      audioUrl={testAudioUrl}
                      peaks={testPeaks}
                      durationSec={testDuration}
                      label="Mic test playback"
                      compact
                    />
                  )}

                  {micError && (
                    <p role="alert" className="text-sm text-rose-400">
                      {micError}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={startMicTest}
                    className="btn-tactile-dark w-full min-h-[52px] rounded-2xl bg-[#1D1D22] border border-white/10 text-[#F4F4F6] text-sm font-medium flex items-center justify-center gap-2.5 hover:border-[#1CB0F6]/60 cursor-pointer"
                  >
                    <Mic className="w-4 h-4 text-[#1CB0F6]" />
                    <span>{micStatus === 'done' ? 'Re-test microphone' : 'Run 10s mic test'}</span>
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        {(saveError || authError) && (
          <p role="alert" className="mt-4 text-xs text-rose-400 text-center">
            {saveError || authError}
          </p>
        )}
      </main>

      {/* Pinned Bottom Action Bar */}
      <footer className="border-t border-white/[0.08] bg-[#0E0E10]/95 backdrop-blur-md">
        <div className="w-full max-w-3xl mx-auto px-5 sm:px-8 py-4 flex items-center justify-between gap-4">
          <span className="font-mono text-xs text-[#71717A] tabular-nums">
            Step {step} of 3
          </span>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              className="btn-tactile-amber min-h-[48px] px-7 rounded-2xl bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center gap-2 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleFinish(false)}
              disabled={saving}
              className="btn-tactile-amber min-h-[48px] px-7 rounded-2xl bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center gap-2 hover:bg-[#49C3FF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <span>{saving ? 'Entering gym...' : 'Enter the gym'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
