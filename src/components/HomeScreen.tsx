import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  Flame,
  Layers,
  Lightbulb,
  Lock,
  Mic,
  Pencil,
  RotateCcw,
  Target,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import { acknowledgeStreakMilestone } from '../lib/api';
import { FRAMEWORKS, RUNG_CONFIG } from '../lib/constants';
import type { CoachFixItem, DashboardState, FrameworkId, IdeaItem, LadderRungInfo, RepRecord } from '../types';
import { StreakMilestoneCard } from './StreakMilestoneCard';

interface HomeScreenProps {
  dashboard: DashboardState;
  selectedFramework: FrameworkId;
  onSelectFramework: (id: FrameworkId) => void;
  activeIdea: IdeaItem | null;
  onClearActiveIdea: () => void;
  customTopic: string | null;
  onSetCustomTopic: (topic: string | null) => void;
  onStartRecording: () => void;
  onPracticeRung: (rung: LadderRungInfo) => void;
  onStartFixDrill: (fix: CoachFixItem, durationSec: 15 | 30) => void;
  onOpenFixes: () => void;
  onOpenIdeas: () => void;
  onOpenScripts: () => void;
  onOpenDeck: () => void;
  onOpenRepFeedback: (rep: RepRecord) => void;
  onOpenHistory: () => void;
  onGoogleSignIn?: () => Promise<void>;
  signingIn?: boolean;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

const PATH_OFFSETS = ['0px', '-36px', '-52px', '-24px', '20px'];

export function HomeScreen({
  dashboard,
  selectedFramework,
  onSelectFramework,
  activeIdea,
  onClearActiveIdea,
  customTopic,
  onSetCustomTopic,
  onStartRecording,
  onPracticeRung,
  onStartFixDrill,
  onOpenFixes,
  onOpenIdeas,
  onOpenScripts,
  onOpenDeck,
  onOpenRepFeedback,
  onOpenHistory,
  onGoogleSignIn,
  signingIn = false,
  onDashboardUpdate,
}: HomeScreenProps) {
  const [showGuidebook, setShowGuidebook] = useState(false);
  const [editingTopic, setEditingTopic] = useState(false);
  const [topicDraft, setTopicDraft] = useState('');
  const [dismissingMilestone, setDismissingMilestone] = useState(false);
  const [replayingMilestone, setReplayingMilestone] = useState<number | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const { user, todayPrompt, todayRepDone, todayRep, yesterdayCoachFix, streakInfo, ladder, coachFixes } = dashboard;
  const featuredFix = coachFixes.find((f) => !f.resolved) || coachFixes[0] || null;
  const rungCfg = RUNG_CONFIG.find((r) => r.rung === user.current_rung) ?? RUNG_CONFIG[2];
  const framework = FRAMEWORKS.find((f) => f.id === selectedFramework) ?? FRAMEWORKS[0];

  const promptDisplay = customTopic
    ? customTopic
    : activeIdea
    ? activeIdea.generated_prompt
    : todayPrompt.text;
  const activeMilestone = replayingMilestone ?? streakInfo.pendingMilestone;

  const handleOpenTopicEditor = () => {
    setTopicDraft(customTopic ?? '');
    setEditingTopic(true);
  };

  const handleSaveCustomTopic = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = topicDraft.trim();
    if (cleaned.length >= 2) {
      onClearActiveIdea();
      onSetCustomTopic(cleaned);
    }
    setEditingTopic(false);
  };

  const handleDismissMilestone = async () => {
    if (replayingMilestone !== null) {
      setReplayingMilestone(null);
      return;
    }
    if (!streakInfo.pendingMilestone) return;
    setDismissingMilestone(true);
    try {
      const res = await acknowledgeStreakMilestone(streakInfo.pendingMilestone);
      onDashboardUpdate(res.dashboard);
    } finally {
      setDismissingMilestone(false);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-2 pb-28 md:pb-14">
      <AnimatePresence>
        {activeMilestone !== null && (
          <StreakMilestoneCard
            key={activeMilestone}
            milestoneDays={activeMilestone}
            onDismiss={handleDismissMilestone}
            dismissing={dismissingMilestone}
          />
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Column: Prompt Banner + Winding Stepping-Stone Rep Path */}
        <section className="lg:col-span-7 space-y-6">
          {/* Vibrant Studio Prompt Unit Banner */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="bg-[#1CB0F6] text-[#0E0E10] rounded-3xl p-6 sm:p-7 shadow-[0_5px_0_#1183B8]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-wide text-[#0E0E10]/75">
                <span>Rung {user.current_rung}</span>
                <span aria-hidden="true">·</span>
                <span>{rungCfg.label} unscripted</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">
                  {customTopic ? 'Your topic' : activeIdea ? 'Idea Inbox' : todayPrompt.category}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(activeIdea || customTopic) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClearActiveIdea();
                      onSetCustomTopic(null);
                      setEditingTopic(false);
                    }}
                    className="min-h-[36px] px-3 rounded-xl bg-[#0E0E10]/10 text-xs font-semibold text-[#0E0E10] hover:bg-[#0E0E10]/20 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Daily prompt
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleOpenTopicEditor}
                  className="min-h-[36px] px-3 rounded-xl bg-[#0E0E10]/10 text-xs font-semibold text-[#0E0E10] inline-flex items-center gap-1.5 hover:bg-[#0E0E10]/20 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Pencil className="w-3 h-3" />
                  <span>{customTopic ? 'Edit topic' : 'Custom topic'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuidebook((v) => !v)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#0E0E10] text-[#1CB0F6] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1C1C22] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{framework.shortName}</span>
                  {showGuidebook ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {editingTopic ? (
              <form onSubmit={handleSaveCustomTopic} className="mt-3 space-y-2.5">
                <input
                  type="text"
                  autoFocus
                  value={topicDraft}
                  onChange={(e) => setTopicDraft(e.target.value)}
                  placeholder="Type the topic you want to talk about..."
                  className="w-full min-h-[44px] rounded-xl bg-[#0E0E10] text-[#F4F4F6] placeholder:text-[#71717A] px-3.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#0E0E10]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={topicDraft.trim().length < 2}
                    className="min-h-[36px] px-4 rounded-xl bg-[#0E0E10] text-[#1CB0F6] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Use topic</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTopic(false)}
                    className="min-h-[36px] px-3 rounded-xl bg-[#0E0E10]/10 text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#0E0E10]/20 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </form>
            ) : (
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight leading-[1.2] text-[#0E0E10] mt-3">
                {promptDisplay}
              </h1>
            )}
          </motion.div>

          {/* Collapsible Structure Cue / Guidebook */}
          <AnimatePresence initial={false}>
            {showGuidebook && (
              <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs font-medium text-[#A1A1AA]">
                    Structure cue · Hidden while you speak
                  </span>
                  <span className="text-xs font-mono text-[#1CB0F6]">{framework.tagline}</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-[#0E0E10] p-1 rounded-xl">
                  {FRAMEWORKS.map((fw) => {
                    const active = fw.id === selectedFramework;
                    return (
                      <button
                        key={fw.id}
                        type="button"
                        onClick={() => onSelectFramework(fw.id)}
                        className={`min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
                          active
                            ? 'bg-[#1D1D22] text-[#1CB0F6]'
                            : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {fw.shortName}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {framework.beats.map((beat, i) => (
                    <div key={`${beat.label}-${i}`} className="text-xs">
                      <span className="font-mono text-[#1CB0F6] mr-1.5">0{i + 1}.</span>
                      <span className="font-semibold text-[#F4F4F6]">{beat.label}:</span>{' '}
                      <span className="text-[#A1A1AA]">{beat.cue}</span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Winding 9-Rung Stepping-Stone Path (15s -> 20min) */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl px-5 sm:px-8 py-8 sm:py-10 relative overflow-hidden">
            <div className="flex items-center justify-between text-xs text-[#71717A] font-mono mb-6">
              <span>Speaking path · 15s to 20min levels</span>
              <button
                type="button"
                onClick={onOpenHistory}
                className="text-[#1CB0F6] hover:underline cursor-pointer"
              >
                Full ladder
              </button>
            </div>

            <div className="relative flex flex-col items-center gap-6 py-2">
              {ladder.map((node, index) => {
                const offset = PATH_OFFSETS[index % PATH_OFFSETS.length];
                const isCurrent = node.current;
                const progressPct = Math.min(
                  1,
                  node.cleanRepsAtRung / Math.max(node.requiredCleanReps, 1)
                );
                const radius = 50;
                const circumference = 2 * Math.PI * radius;
                const dashOffset = circumference * (1 - progressPct);

                return (
                  <div
                    key={node.rung}
                    style={{ transform: `translateX(${offset})` }}
                    className="relative flex items-center justify-center"
                  >
                    {isCurrent ? (
                      <div className="relative flex items-center justify-center">
                        {/* Floating START / BONUS REP Callout */}
                        <div className="absolute -top-11 left-1/2 -translate-x-1/2 z-20 animate-gentle-bob pointer-events-none">
                          <div className="relative px-3.5 py-1.5 rounded-xl bg-[#0E0E10] border border-[#1CB0F6]/50 text-xs font-display font-bold tracking-wide text-[#1CB0F6] whitespace-nowrap shadow-md">
                            {todayRepDone ? 'BONUS REP' : 'START REP'}
                            <span
                              aria-hidden="true"
                              className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rotate-45 bg-[#0E0E10] border-r border-b border-[#1CB0F6]/50"
                            />
                          </div>
                        </div>

                        {/* Circular Rung Progress Ring */}
                        <svg
                          width="120"
                          height="120"
                          viewBox="0 0 120 120"
                          aria-hidden="true"
                          className="absolute -rotate-90 pointer-events-none"
                        >
                          <circle
                            cx="60"
                            cy="60"
                            r={radius}
                            fill="none"
                            stroke="rgba(255,255,255,0.08)"
                            strokeWidth="6"
                          />
                          <motion.circle
                            cx="60"
                            cy="60"
                            r={radius}
                            fill="none"
                            stroke="#1CB0F6"
                            strokeWidth="6"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            initial={false}
                            animate={{ strokeDashoffset: dashOffset }}
                            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </svg>

                        {/* Giant Tactile 3D Record Button */}
                        <button
                          type="button"
                          onClick={onStartRecording}
                          aria-label="Start speaking rep"
                          className="btn-tactile-amber relative w-24 h-24 rounded-full bg-[#1CB0F6] text-[#0E0E10] flex flex-col items-center justify-center gap-0.5 hover:bg-[#49C3FF] cursor-pointer z-10"
                        >
                          <Mic className="w-7 h-7 stroke-[2.3]" />
                          <span className="font-mono text-[11px] font-bold">
                            {node.label}
                          </span>
                        </button>

                        {/* Clean rep progress label beside active node */}
                        <div className="hidden sm:flex items-center absolute left-full ml-6 top-1/2 -translate-y-1/2 pointer-events-none">
                          <div className="bg-[#0E0E10] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-[#D4D4D8] whitespace-nowrap font-mono tabular-nums">
                            {todayRepDone ? 'Rep complete!' : `${node.cleanRepsAtRung}/${node.requiredCleanReps} clean reps`}
                          </div>
                        </div>
                      </div>
                    ) : node.unlocked ? (
                      <button
                        type="button"
                        onClick={() => onPracticeRung(node)}
                        title={`${node.label} ${node.mastered ? 'mastered' : 'unlocked'} — click to practice`}
                        className="btn-tactile-amber w-16 h-16 rounded-full bg-[#1CB0F6]/90 text-[#0E0E10] flex flex-col items-center justify-center hover:bg-[#1CB0F6] cursor-pointer"
                      >
                        <Check className="w-5 h-5 stroke-[2.8]" />
                        <span className="font-mono text-[10px] font-bold">{node.label}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onOpenHistory}
                        title={`${node.label} locked — ${node.criteriaText}`}
                        className="btn-tactile-dark w-16 h-16 rounded-full bg-[#1C1C22] border border-white/[0.08] text-[#71717A] flex flex-col items-center justify-center hover:border-white/20 hover:text-[#A1A1AA] cursor-pointer"
                      >
                        <Lock className="w-4 h-4 mb-0.5" />
                        <span className="font-mono text-[10px] font-semibold">{node.label}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Mobile Caption Row */}
            <div className="sm:hidden text-center text-xs text-[#A1A1AA] mt-6 pt-5 border-t border-white/[0.06]">
              {todayRepDone
                ? 'Daily rep locked in. Ready for a bonus rep anytime.'
                : `${rungCfg.label} goal · Tap the mic to start`}
            </div>
          </div>
        </section>

        {/* Right Rail: Streak Cadence + Daily Quest & Fix + Practice Modes */}
        <aside className="lg:col-span-5 space-y-5">
          {/* Streak & 7-Day Cadence Card */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F4F6]">
                <Flame className="w-4 h-4 text-[#1CB0F6] fill-current" />
                <span className="tabular-nums">{streakInfo.currentStreak} day streak</span>
              </div>
              <span className="font-mono text-xs text-[#71717A] tabular-nums">
                {streakInfo.nextMilestone
                  ? `${Math.max(0, streakInfo.nextMilestone - streakInfo.currentStreak)}d to ${streakInfo.nextMilestone}d`
                  : `${streakInfo.longestStreak}d best`}
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2">
              {streakInfo.recent7Days.map((day, idx) => (
                <div key={day.date} className="flex flex-col items-center gap-1.5">
                  <motion.div
                    initial={prefersReducedMotion ? false : { scaleY: 0.4, opacity: 0.5 }}
                    animate={{ scaleY: 1, opacity: 1 }}
                    transition={{ delay: idx * 0.03, duration: 0.2 }}
                    style={{ originY: 1 }}
                    className={`w-full h-7 rounded-lg transition-colors ${
                      day.completed
                        ? 'bg-[#1CB0F6]'
                        : day.isToday
                        ? 'bg-[#1D1D22] border border-[#1CB0F6]/50'
                        : 'bg-[#0E0E10] border border-white/[0.06]'
                    }`}
                  />
                  <span
                    className={`font-mono text-[10px] ${
                      day.isToday ? 'text-[#F4F4F6] font-semibold' : 'text-[#71717A]'
                    }`}
                  >
                    {day.dayLabel}
                  </span>
                </div>
              ))}
            </div>

            {streakInfo.unlockedMilestones.length > 0 && (
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-xs text-[#71717A]">
                <span>Unlocked badges</span>
                <div className="flex items-center gap-2.5 font-mono">
                  {streakInfo.unlockedMilestones.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setReplayingMilestone(m)}
                      className="text-[#1CB0F6] hover:underline cursor-pointer tabular-nums"
                    >
                      {m}d
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Daily Quest & Coach Focus Card */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#1CB0F6] fill-current" />
                <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                  Daily quest
                </h2>
              </div>
              <span className="font-mono text-xs text-[#1CB0F6] tabular-nums">
                {todayRepDone ? '1 / 1 complete' : '0 / 1 rep'}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
                <span>Complete one {rungCfg.label} unscripted rep</span>
                {rungCfg.minFluency > 0 && (
                  <span className="font-mono text-[11px] text-[#71717A]">
                    {rungCfg.minFluency}+ fluency
                  </span>
                )}
              </div>
              <div className="h-3 rounded-full bg-[#0E0E10] border border-white/[0.06] overflow-hidden p-0.5">
                <motion.div
                  initial={false}
                  animate={{ width: todayRepDone ? '100%' : '12%' }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className={`h-full rounded-full ${
                    todayRepDone ? 'bg-[#1CB0F6]' : 'bg-[#1CB0F6]/45'
                  }`}
                />
              </div>
            </div>

            {todayRepDone && todayRep && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenRepFeedback(todayRep)}
                  className="btn-tactile-dark min-h-[44px] px-3 rounded-xl bg-[#1D1D22] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:border-white/25 cursor-pointer whitespace-nowrap"
                >
                  Review rep
                </button>
                <button
                  type="button"
                  onClick={onStartRecording}
                  className="btn-tactile-dark min-h-[44px] px-3 rounded-xl bg-[#1D1D22] border border-white/10 text-xs font-medium text-[#1CB0F6] inline-flex items-center justify-center gap-1.5 hover:border-[#1CB0F6]/50 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Bonus rep</span>
                </button>
              </div>
            )}

            {(yesterdayCoachFix || featuredFix || (todayRep && ['RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED'].includes(todayRep.status))) && (
              <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-medium text-[#1CB0F6]">
                    {todayRep && ['RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED'].includes(todayRep.status)
                      ? 'Analyzing your latest rep...'
                      : todayRepDone
                      ? 'Latest coach fix'
                      : 'Carryover coach fix'}
                  </div>
                  <button
                    type="button"
                    onClick={onOpenFixes}
                    className="text-xs text-[#A1A1AA] hover:text-[#1CB0F6] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Target className="w-3 h-3" />
                    <span>All fixes ({coachFixes.length})</span>
                  </button>
                </div>
                <p className="text-sm leading-relaxed text-[#E4E4E7]">
                  {todayRep && ['RECORDED', 'UPLOADED', 'TRANSCRIBED', 'COACHED'].includes(todayRep.status)
                    ? todayRep.status === 'TRANSCRIBED' || todayRep.status === 'COACHED'
                      ? 'Transcript ready — generating your coach fix and framework check.'
                      : 'Transcribing your recording in the background...'
                    : todayRep?.coach_fix || featuredFix?.coach_fix || yesterdayCoachFix}
                </p>
                {featuredFix && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(featuredFix, 15)}
                      className="min-h-[34px] px-3 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] cursor-pointer"
                    >
                      <Timer className="w-3 h-3" />
                      <span>Drill 15s</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFixDrill(featuredFix, 30)}
                      className="min-h-[34px] px-3 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#F4F4F6] inline-flex items-center gap-1.5 hover:border-[#1CB0F6]/50 cursor-pointer"
                    >
                      <Timer className="w-3 h-3 text-[#1CB0F6]" />
                      <span>Drill 30s</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Training Modes */}
          <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={onOpenDeck}
              className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#1D1D22] flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4 text-[#1CB0F6]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#F4F4F6]">Topic deck · 60s</div>
                  <div className="text-xs text-[#A1A1AA] truncate">
                    Shuffle surprise topics and speak unscripted
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenIdeas}
              className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#1D1D22] flex items-center justify-center shrink-0">
                  <Lightbulb className="w-4 h-4 text-[#1CB0F6]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#F4F4F6]">Idea Inbox</div>
                  <div className="text-xs text-[#A1A1AA] truncate">
                    Turn your own notes into practice prompts
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenScripts}
              className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#1D1D22] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-[#1CB0F6]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#F4F4F6]">Script memorizer</div>
                  <div className="text-xs text-[#A1A1AA] truncate">
                    Upload a script and rehearse blind recall
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
            </button>
          </div>

          {!user.firebase_uid && onGoogleSignIn && (
            <div className="bg-[#16161A] border border-white/[0.08] rounded-3xl p-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F4F4F6]">Keep your progress saved</div>
                <p className="text-xs text-[#A1A1AA] mt-0.5">
                  Sign in with Google so your Ladder levels and reps stay synced whenever you reopen Riff.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onGoogleSignIn()}
                disabled={signingIn}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#1D1D22] border border-[#1CB0F6]/40 text-xs font-semibold text-[#1CB0F6] hover:bg-[#1CB0F6] hover:text-[#0E0E10] transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {signingIn ? 'Connecting...' : 'Sign in'}
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
