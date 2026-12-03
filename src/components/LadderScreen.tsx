import { useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, ChevronRight, Lock, Mic, Pencil, X } from 'lucide-react';
import { updateRepTopic } from '../lib/api';
import { formatTime } from '../lib/audio';
import type { DashboardState, LadderRungInfo, RepRecord } from '../types';
import { WaveformPlayer } from './WaveformPlayer';

interface LadderScreenProps {
  dashboard: DashboardState;
  onSelectRep: (rep: RepRecord) => void;
  onPracticeRung?: (rung: LadderRungInfo) => void;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

export function LadderScreen({ dashboard, onSelectRep, onPracticeRung, onDashboardUpdate }: LadderScreenProps) {
  const { ladder, stats, firstRep, latestRep, reps } = dashboard;
  const prefersReducedMotion = useReducedMotion();
  const [trendMetric, setTrendMetric] = useState<'fluency' | 'fillers'>('fluency');
  const [editingRepId, setEditingRepId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const handleStartEdit = (rep: RepRecord) => {
    setEditError(null);
    setEditingRepId(rep.id);
    setDraftTitle(rep.prompt_text);
  };

  const handleSaveEdit = async (e: FormEvent, repId: string) => {
    e.preventDefault();
    const cleaned = draftTitle.trim();
    if (cleaned.length < 2) {
      setEditError('Enter a topic title (at least 2 characters).');
      return;
    }
    setSavingId(repId);
    setEditError(null);
    try {
      const res = await updateRepTopic(repId, cleaned);
      onDashboardUpdate(res.dashboard);
      setEditingRepId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to rename topic.');
    } finally {
      setSavingId(null);
    }
  };

  // Compute max scale for 14-day trend SVG
  const fillerRates = stats.trend14Days
    .map((d) => d.avgFillerRate)
    .filter((v): v is number => v !== null);
  const maxFillerRate = Math.max(6, ...fillerRates);

  const maxFluency = 100;

  return (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-10">
      <div className="space-y-1">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#F4F4F6]">
          Your Ladder &amp; Progress
        </h1>
        <p className="text-sm text-[#A1A1AA]">
          Track how fluently you express your ideas, filler reduction, and clean unscripted duration over time.
        </p>
      </div>

      {/* Top Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-[#16161A] border border-[#1CB0F6]/25 rounded-2xl p-4 sm:p-5">
          <div className="text-xs text-[#A1A1AA]">Fluency score</div>
          <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#1CB0F6] tabular-nums mt-1">
            {stats.latestFluency ?? stats.avgFluency} <span className="text-xs font-normal text-[#A1A1AA]">/ 100</span>
          </div>
          <div className="text-[11px] text-[#71717A] font-mono mt-1 tabular-nums">
            {stats.fluencyDelta !== null
              ? `${stats.fluencyDelta >= 0 ? '+' : ''}${stats.fluencyDelta} pts vs #1`
              : stats.avgFluency > 0
              ? `${stats.avgFluency}/100 avg`
              : 'Record 2+ reps for delta'}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
          <div className="text-xs text-[#A1A1AA]">Filler rate</div>
          <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {stats.avgFillerRate} <span className="text-xs font-normal text-[#A1A1AA]">/min</span>
          </div>
          <div className="text-[11px] text-[#71717A] font-mono mt-1 tabular-nums">
            {stats.fillerRateDelta !== null
              ? `${stats.fillerRateDelta > 0 ? '+' : ''}${stats.fillerRateDelta}/min vs #1`
              : 'Lower is cleaner'}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
          <div className="text-xs text-[#A1A1AA]">Total reps</div>
          <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {stats.totalReps}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
          <div className="text-xs text-[#A1A1AA]">Minutes spoken</div>
          <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {stats.totalMinutesSpoken.toFixed(1)}
          </div>
        </div>

        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5 col-span-2 lg:col-span-1">
          <div className="text-xs text-[#A1A1AA]">Longest streak</div>
          <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#1CB0F6] tabular-nums mt-1">
            {stats.longestStreak}d
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Vertical Ladder of Rungs */}
        <section className="lg:col-span-6 bg-[#16161A] border border-white/[0.08] rounded-3xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-[#F4F4F6]">
              Fluency levels (15s → 20min)
            </h2>
            <span className="text-xs font-mono text-[#71717A] tabular-nums">
              Level {dashboard.user.current_rung} / {ladder.length}
            </span>
          </div>

          <div className="space-y-3">
            {[...ladder].reverse().map((item) => {
              const pct = Math.min(
                100,
                Math.round((item.cleanRepsAtRung / Math.max(item.requiredCleanReps, 1)) * 100)
              );

              return (
                <div
                  key={item.rung}
                  className={`rounded-2xl border p-4 transition-colors ${
                    item.current
                      ? 'bg-[#1D1D22] border-[#1CB0F6]/60'
                      : item.unlocked
                      ? 'bg-[#0E0E10]/70 border-white/10'
                      : 'bg-[#0E0E10]/40 border-white/[0.05] opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-mono text-sm font-semibold shrink-0 ${
                          item.current
                            ? 'bg-[#1CB0F6] text-[#0E0E10]'
                            : item.mastered
                            ? 'bg-white/10 text-[#F4F4F6]'
                            : 'bg-white/[0.04] text-[#71717A]'
                        }`}
                      >
                        {item.mastered ? (
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        ) : !item.unlocked ? (
                          <Lock className="w-3.5 h-3.5" />
                        ) : (
                          item.rung
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-semibold text-[#F4F4F6]">
                            {item.label}
                          </span>
                          <span className="text-xs text-[#71717A]">·</span>
                          <span className={`text-xs truncate ${item.current ? 'text-[#1CB0F6] font-medium' : 'text-[#A1A1AA]'}`}>
                            {item.current
                              ? 'Current level'
                              : item.mastered
                              ? 'Mastered'
                              : item.unlocked
                              ? 'Unlocked'
                              : 'Locked'}
                          </span>
                        </div>
                        <p className="text-xs text-[#A1A1AA] mt-0.5">{item.criteriaText}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.unlocked && onPracticeRung && (
                        <button
                          type="button"
                          onClick={() => onPracticeRung(item)}
                          title={`Practice ${item.label} level`}
                          className="min-h-[32px] px-2.5 rounded-lg bg-[#16161A] border border-white/10 text-[11px] font-medium text-[#1CB0F6] inline-flex items-center gap-1 hover:border-[#1CB0F6]/50 cursor-pointer"
                        >
                          <Mic className="w-3 h-3" />
                          <span>Practice</span>
                        </button>
                      )}
                      <div className="font-mono text-xs text-[#1CB0F6] tabular-nums">
                        {Math.min(item.cleanRepsAtRung, item.requiredCleanReps)}/{item.requiredCleanReps}
                      </div>
                    </div>
                  </div>

                  {(item.current || item.cleanRepsAtRung > 0) && (
                    <div className="mt-3 h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        style={{ width: `${pct}%` }}
                        className="h-full bg-[#1CB0F6] rounded-full transition-all duration-300"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Column: 14-day Filler Trend + Rep #1 vs Latest */}
        <section className="lg:col-span-6 space-y-6">
          {/* 14-day Fluency & Filler Trend */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
              <h2 className="font-display text-lg font-semibold text-[#F4F4F6]">
                14-day progress
              </h2>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0E0E10] border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setTrendMetric('fluency')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                    trendMetric === 'fluency'
                      ? 'bg-[#1D1D22] text-[#1CB0F6]'
                      : 'text-[#71717A] hover:text-[#F4F4F6]'
                  }`}
                >
                  Fluency (0–100)
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMetric('fillers')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                    trendMetric === 'fillers'
                      ? 'bg-[#1D1D22] text-[#1CB0F6]'
                      : 'text-[#71717A] hover:text-[#F4F4F6]'
                  }`}
                >
                  Fillers / min
                </button>
              </div>
            </div>
            <p className="text-xs text-[#71717A] mb-3">
              Fluency blends smooth phrasing, low filler clutter, steady pauses, and clear idea structure.
            </p>

            <div className="h-32 flex items-end gap-1.5 pt-4">
              {stats.trend14Days.map((day, idx) => {
                const value = trendMetric === 'fluency' ? day.avgFluency : day.avgFillerRate;
                const scaleMax = trendMetric === 'fluency' ? maxFluency : maxFillerRate;
                const heightPct =
                  value === null ? 8 : Math.max(14, Math.min(100, Math.round((value / scaleMax) * 100)));
                const tooltipValue =
                  value === null
                    ? 'No analyzed rep'
                    : trendMetric === 'fluency'
                    ? `${value}/100 fluency`
                    : `${value}/min`;
                return (
                  <div
                    key={day.date}
                    title={`${day.label}: ${tooltipValue}`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1.5"
                  >
                    <motion.div
                      initial={prefersReducedMotion ? false : { scaleY: 0.2, opacity: 0.4 }}
                      animate={{ scaleY: 1, opacity: 1 }}
                      transition={{ delay: idx * 0.02, duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                      style={{ height: `${heightPct}%`, originY: 1 }}
                      className={`w-full rounded-t-md transition-colors ${
                        value === null ? 'bg-white/[0.05]' : 'bg-[#1CB0F6]'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between mt-2 text-[11px] font-mono text-[#71717A]">
              <span>{stats.trend14Days[0]?.label}</span>
              <span>Today</span>
            </div>
          </div>

          {/* Rep #1 vs Latest Comparison */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F4F4F6]">
                Rep #1 vs Latest
              </h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Compare your opening baseline against your latest speaking rep.
              </p>
            </div>

            {firstRep && latestRep ? (
              <div className="space-y-3">
                {firstRep.analysis_status === 'ok' && latestRep.analysis_status === 'ok' && (
                  <div className="grid grid-cols-2 gap-2.5 text-xs font-mono bg-[#0E0E10] border border-white/[0.06] rounded-2xl p-3.5 tabular-nums">
                    <div>
                      <div className="text-[#71717A]">Fluency shift</div>
                      <div className="text-[#F4F4F6] mt-0.5">
                        {firstRep.fluency_score ?? '—'} → <span className="text-[#1CB0F6] font-semibold">{latestRep.fluency_score ?? '—'}/100</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[#71717A]">Filler shift</div>
                      <div className="text-[#F4F4F6] mt-0.5">
                        {firstRep.filler_count} → <span className="text-[#1CB0F6] font-semibold">{latestRep.filler_count} fillers</span>
                      </div>
                    </div>
                  </div>
                )}
                <WaveformPlayer
                  audioUrl={firstRep.audio_url}
                  peaks={firstRep.waveform_peaks}
                  durationSec={firstRep.duration_sec}
                  fillerList={firstRep.filler_list}
                  label={`Rep #1 · ${firstRep.filler_count} fillers · ${firstRep.fluency_score != null ? `${firstRep.fluency_score}/100 fluency` : `${firstRep.word_count} words`}`}
                  compact
                />
                <WaveformPlayer
                  audioUrl={latestRep.audio_url}
                  peaks={latestRep.waveform_peaks}
                  durationSec={latestRep.duration_sec}
                  fillerList={latestRep.filler_list}
                  label={`Latest · ${latestRep.filler_count} fillers · ${latestRep.fluency_score != null ? `${latestRep.fluency_score}/100 fluency` : `${latestRep.word_count} words`}`}
                  compact
                />
              </div>
            ) : (
              <p className="text-xs text-[#71717A]">
                Complete at least two reps to compare your first recording against your latest.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Rep History */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-semibold text-[#F4F4F6]">
            Rep history
          </h2>
          {editError && (
            <span role="alert" className="text-xs text-rose-400">
              {editError}
            </span>
          )}
        </div>

        {reps.length === 0 ? (
          <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-8 text-center text-sm text-[#A1A1AA]">
            No reps logged yet. Record your first daily rep from Today.
          </div>
        ) : (
          <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl divide-y divide-white/[0.06]">
            {reps.map((rep) => {
              const isEditing = editingRepId === rep.id;
              return (
                <div
                  key={rep.id}
                  className="w-full min-h-[68px] px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleSaveEdit(e, rep.id)}
                      className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setEditingRepId(null);
                            setEditError(null);
                          }
                        }}
                        placeholder="Enter topic title..."
                        className="flex-1 min-h-[40px] bg-[#0E0E10] border border-[#1CB0F6]/60 rounded-xl px-3 text-sm text-[#F4F4F6] focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="submit"
                          disabled={savingId === rep.id}
                          className="min-h-[38px] px-3 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#49C3FF] disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRepId(null);
                            setEditError(null);
                          }}
                          aria-label="Cancel editing"
                          className="min-h-[38px] min-w-[38px] rounded-xl bg-[#0E0E10] border border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6] flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectRep(rep)}
                        className="min-w-0 flex-1 text-left space-y-1 cursor-pointer py-0.5"
                      >
                        <div className="text-sm font-medium text-[#F4F4F6] truncate">
                          {rep.prompt_text}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-[#A1A1AA] font-mono tabular-nums">
                          <span>
                            {new Date(rep.created_at).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                            })}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTime(rep.duration_sec)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1CB0F6]">
                            {rep.status === 'RECORDED' ||
                            rep.status === 'UPLOADED' ||
                            rep.status === 'TRANSCRIBED' ||
                            rep.status === 'COACHED'
                              ? 'Analyzing...'
                              : rep.analysis_status === 'ok'
                              ? `${rep.filler_count} fillers`
                              : 'Logged'}
                          </span>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(rep)}
                          aria-label="Edit topic title"
                          title="Edit topic title"
                          className="min-h-[36px] min-w-[36px] rounded-xl bg-[#0E0E10] border border-white/[0.08] text-[#A1A1AA] hover:text-[#1CB0F6] hover:border-[#1CB0F6]/40 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectRep(rep)}
                          aria-label="Open rep feedback"
                          className="min-h-[36px] min-w-[36px] rounded-xl text-[#71717A] hover:text-[#F4F4F6] flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
