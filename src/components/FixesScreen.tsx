import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, ExternalLink, Loader2, Pause, RotateCcw, Target, Timer, Trash2, Volume2 } from 'lucide-react';
import { deleteCoachFix, fetchAuthenticatedAudioBlobUrl, toggleFixResolved } from '../lib/api';
import { FRAMEWORKS } from '../lib/constants';
import type { CoachFixItem, DashboardState, RepRecord } from '../types';

interface FixesScreenProps {
  dashboard: DashboardState;
  onStartFixDrill: (fix: CoachFixItem, durationSec: 15 | 30) => void;
  onSelectRep: (rep: RepRecord) => void;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

export function FixesScreen({
  dashboard,
  onStartFixDrill,
  onSelectRep,
  onDashboardUpdate,
}: FixesScreenProps) {
  const { coachFixes, reps } = dashboard;
  const [filter, setFilter] = useState<'active' | 'mastered' | 'all'>('active');
  const [expandedExampleIds, setExpandedExampleIds] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ttsLoadingId, setTtsLoadingId] = useState<string | null>(null);
  const [ttsPlayingId, setTtsPlayingId] = useState<string | null>(null);
  const [ttsErrors, setTtsErrors] = useState<Record<string, string>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobCacheRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const cache = blobCacheRef.current;
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, []);

  const activeCount = coachFixes.filter((f) => !f.resolved).length;
  const masteredCount = coachFixes.filter((f) => f.resolved).length;
  const totalDrills = coachFixes.reduce((sum, f) => sum + f.practice_count, 0);

  const filteredFixes = coachFixes.filter((f) => {
    if (filter === 'active') return !f.resolved;
    if (filter === 'mastered') return f.resolved;
    return true;
  });

  const handleToggleResolved = async (fix: CoachFixItem) => {
    setBusyId(fix.id);
    setError(null);
    try {
      const res = await toggleFixResolved(fix.id, !fix.resolved);
      onDashboardUpdate(res.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update fix status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (fixId: string) => {
    setBusyId(fixId);
    setError(null);
    try {
      const res = await deleteCoachFix(fixId);
      onDashboardUpdate(res.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove fix.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleExample = (fixId: string) => {
    setExpandedExampleIds((prev) => ({ ...prev, [fixId]: !prev[fixId] }));
  };

  const handleToggleExampleAudio = async (fixId: string) => {
    setTtsErrors((prev) => {
      if (!prev[fixId]) return prev;
      const next = { ...prev };
      delete next[fixId];
      return next;
    });

    if (ttsPlayingId === fixId && audioRef.current) {
      audioRef.current.pause();
      setTtsPlayingId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
      setTtsPlayingId(null);
    }

    let blobUrl = blobCacheRef.current.get(fixId);
    if (!blobUrl) {
      setTtsLoadingId(fixId);
      try {
        const res = await fetchAuthenticatedAudioBlobUrl(`/api/fixes/${fixId}/example-audio`);
        blobUrl = res.blobUrl;
        blobCacheRef.current.set(fixId, blobUrl);
      } catch (err) {
        setTtsErrors((prev) => ({
          ...prev,
          [fixId]: err instanceof Error ? err.message : 'Could not load spoken example.',
        }));
        setTtsLoadingId(null);
        return;
      } finally {
        setTtsLoadingId((cur) => (cur === fixId ? null : cur));
      }
    }

    const audio = new Audio(blobUrl);
    audio.onended = () => setTtsPlayingId((cur) => (cur === fixId ? null : cur));
    audio.onpause = () => setTtsPlayingId((cur) => (cur === fixId ? null : cur));
    audio.onplay = () => setTtsPlayingId(fixId);
    audioRef.current = audio;
    try {
      await audio.play();
    } catch {
      setTtsPlayingId(null);
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#F4F4F6]">
          Coach Fixes &amp; Drills
        </h1>
        <p className="text-sm text-[#A1A1AA]">
          Every coach fix from your past feedback is saved here. Run focused 15s or 30s drills to apply a fix deliberately before it becomes a habit.
        </p>
      </div>

      {/* Compact Stats Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-[#16161A] border border-[#1CB0F6]/25 rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Active fixes</div>
          <div className="font-mono text-2xl font-semibold text-[#1CB0F6] tabular-nums mt-1">
            {activeCount}
          </div>
        </div>
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Mastered</div>
          <div className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {masteredCount}
          </div>
        </div>
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4">
          <div className="text-xs text-[#A1A1AA]">Fix drills run</div>
          <div className="font-mono text-2xl font-semibold text-[#F4F4F6] tabular-nums mt-1">
            {totalDrills}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter coach fixes"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#16161A] border border-white/[0.08]"
        >
          {(
            [
              { id: 'active', label: `Active (${activeCount})` },
              { id: 'mastered', label: `Mastered (${masteredCount})` },
              { id: 'all', label: `All (${coachFixes.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[34px] px-3.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-[#1D1D22] text-[#1CB0F6]'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        )}
      </div>

      {/* Fix List */}
      {coachFixes.length === 0 ? (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-8 text-center space-y-2">
          <Target className="w-7 h-7 text-[#1CB0F6] mx-auto" />
          <p className="text-sm font-medium text-[#F4F4F6]">No saved coach fixes yet</p>
          <p className="text-xs text-[#A1A1AA] max-w-md mx-auto">
            Complete a speaking rep and each coach fix from your analysis will automatically land here so you can drill it with 15s and 30s timers anytime.
          </p>
        </div>
      ) : filteredFixes.length === 0 ? (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-6 text-center text-sm text-[#A1A1AA]">
          {filter === 'active'
            ? 'All saved coach fixes are marked mastered. Switch to Mastered or All to keep drilling any of them.'
            : 'No fixes in this view yet.'}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredFixes.map((fix) => {
            const framework = FRAMEWORKS.find((f) => f.id === fix.framework_used);
            const sourceRep = fix.source_rep_id
              ? reps.find((r) => r.id === fix.source_rep_id) || null
              : null;
            const exampleOpen = Boolean(expandedExampleIds[fix.id]);
            const isBusy = busyId === fix.id;

            return (
              <article
                key={fix.id}
                className={`bg-[#16161A] border rounded-3xl p-5 sm:p-6 space-y-4 transition-colors ${
                  fix.resolved ? 'border-white/[0.06] opacity-90' : 'border-[#1CB0F6]/25'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span
                      className={`px-2.5 py-0.5 rounded-lg font-semibold ${
                        fix.resolved
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-[#1CB0F6]/15 text-[#1CB0F6]'
                      }`}
                    >
                      {fix.resolved ? 'Mastered' : 'Active fix'}
                    </span>
                    {framework && (
                      <span className="text-[#71717A]">{framework.shortName}</span>
                    )}
                    <span aria-hidden="true" className="text-[#71717A]">·</span>
                    <span className="text-[#A1A1AA]">
                      {new Date(fix.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                    {fix.practice_count > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[#71717A]">·</span>
                        <span className="text-[#D4D4D8]">
                          Drilled {fix.practice_count}x ({fix.applied_count} applied)
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleResolved(fix)}
                      disabled={isBusy}
                      className={`min-h-[34px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                        fix.resolved
                          ? 'bg-[#0E0E10] border-white/10 text-[#A1A1AA] hover:text-[#F4F4F6]'
                          : 'bg-[#0E0E10] border-white/10 text-[#D4D4D8] hover:border-emerald-400/50 hover:text-emerald-400'
                      }`}
                    >
                      {fix.resolved ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reopen</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Mark mastered</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(fix.id)}
                      disabled={isBusy}
                      aria-label="Remove saved fix"
                      title="Remove saved fix"
                      className="min-h-[34px] min-w-[34px] rounded-xl bg-[#0E0E10] border border-white/10 text-[#71717A] hover:text-rose-400 hover:border-rose-400/40 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Coach Fix Headline */}
                <div className="space-y-1.5">
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-[#F4F4F6] leading-snug">
                    {fix.coach_fix}
                  </h2>
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">
                    From topic: <span className="text-[#D4D4D8]">{fix.prompt_text}</span>
                  </p>
                </div>

                {/* Last Drill Evaluation Note */}
                {fix.last_drill_feedback && (
                  <div
                    className={`rounded-2xl border px-4 py-3 text-xs space-y-1 ${
                      fix.last_drill_applied
                        ? 'bg-emerald-500/[0.06] border-emerald-500/25 text-emerald-300'
                        : 'bg-[#0E0E10] border-[#1CB0F6]/25 text-[#D4D4D8]'
                    }`}
                  >
                    <div className="font-mono font-semibold">
                      {fix.last_drill_applied ? '✓ Applied' : 'Keep practicing'}
                      {fix.last_drill_duration_sec ? ` · ${fix.last_drill_duration_sec}s drill` : ''}
                    </div>
                    <p className="text-[#E4E4E7] leading-relaxed">{fix.last_drill_feedback}</p>
                  </div>
                )}

                {/* Collapsible Example Answer */}
                {fix.coach_example && (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExample(fix.id)}
                        className="text-xs font-medium text-[#1CB0F6] inline-flex items-center gap-1 hover:underline cursor-pointer"
                      >
                        <span>{exampleOpen ? 'Hide example answer' : 'Show example answer'}</span>
                        {exampleOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {exampleOpen && (
                        <button
                          type="button"
                          onClick={() => void handleToggleExampleAudio(fix.id)}
                          disabled={ttsLoadingId === fix.id}
                          className="min-h-[30px] px-2.5 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 hover:text-[#1CB0F6] inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {ttsLoadingId === fix.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1CB0F6]" />
                          ) : ttsPlayingId === fix.id ? (
                            <Pause className="w-3.5 h-3.5 text-[#1CB0F6]" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 text-[#1CB0F6]" />
                          )}
                          <span>
                            {ttsLoadingId === fix.id
                              ? 'Loading...'
                              : ttsPlayingId === fix.id
                              ? 'Pause'
                              : 'Listen'}
                          </span>
                        </button>
                      )}
                    </div>
                    {exampleOpen && (
                      <>
                        <p className="mt-2 text-sm leading-relaxed text-[#E4E4E7] bg-[#0E0E10] border border-white/[0.06] rounded-2xl p-3.5">
                          &ldquo;{fix.coach_example}&rdquo;
                        </p>
                        {ttsErrors[fix.id] && (
                          <p role="alert" className="mt-1.5 text-xs text-rose-400">
                            {ttsErrors[fix.id]}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Deliberate Drill Launchers (15s & 30s) */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(fix, 15)}
                      className="btn-tactile-amber min-h-[40px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
                    >
                      <Timer className="w-3.5 h-3.5" />
                      <span>Drill 15s</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(fix, 30)}
                      className="min-h-[40px] px-4 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-semibold text-[#F4F4F6] inline-flex items-center gap-1.5 hover:border-[#1CB0F6]/50 cursor-pointer whitespace-nowrap"
                    >
                      <Timer className="w-3.5 h-3.5 text-[#1CB0F6]" />
                      <span>Drill 30s</span>
                    </button>
                  </div>

                  {sourceRep && (
                    <button
                      type="button"
                      onClick={() => onSelectRep(sourceRep)}
                      className="text-xs text-[#A1A1AA] hover:text-[#1CB0F6] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open original rep</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
