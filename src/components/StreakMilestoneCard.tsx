import { motion, useReducedMotion } from 'motion/react';
import { Flame, X } from 'lucide-react';

interface StreakMilestoneCardProps {
  milestoneDays: number;
  onDismiss: () => void;
  dismissing?: boolean;
}

const HARMONIC_BARS = [0.35, 0.62, 0.88, 0.54, 1.0, 0.72, 0.94, 0.48, 0.78, 0.56, 0.38];

function getMilestoneCopy(days: number): { headline: string; subline: string } {
  if (days >= 100) {
    return {
      headline: `${days}-Day Streak — Century Club`,
      subline: 'One hundred straight days in the speaking gym. Unscripted clarity is second nature.',
    };
  }
  if (days >= 60) {
    return {
      headline: `${days}-Day Streak — Two Months Unbroken`,
      subline: 'Sixty days of showing up without notes or hesitation.',
    };
  }
  if (days >= 30) {
    return {
      headline: '30-Day Streak — Habit Forged',
      subline: 'A full month of daily reps. You speak through silence instead of reaching for a script.',
    };
  }
  if (days >= 14) {
    return {
      headline: '14-Day Streak — Two Weeks Locked In',
      subline: 'Two straight weeks on the mic. Your cadence is noticeably steadier.',
    };
  }
  if (days >= 7) {
    return {
      headline: '7-Day Streak — Full Week Complete',
      subline: 'Seven consecutive days without missing a rep. Keep the momentum rolling.',
    };
  }
  return {
    headline: `${days}-Day Streak — Habit Sparked`,
    subline: 'Three straight days on the mic. The hardest part of building a speaking habit is behind you.',
  };
}

export function StreakMilestoneCard({
  milestoneDays,
  onDismiss,
  dismissing = false,
}: StreakMilestoneCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const { headline, subline } = getMilestoneCopy(milestoneDays);

  return (
    <motion.div
      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      role="status"
      aria-live="polite"
      className="relative overflow-hidden bg-[#16161A] border border-[#1CB0F6]/45 rounded-3xl p-6 sm:p-8 mb-8"
    >
      {/* Subtle top-right dismiss icon */}
      <button
        type="button"
        onClick={onDismiss}
        disabled={dismissing}
        aria-label="Dismiss milestone celebration"
        className="absolute top-4 right-4 min-h-[40px] min-w-[40px] rounded-xl text-[#A1A1AA] hover:text-[#F4F4F6] flex items-center justify-center cursor-pointer z-10"
      >
        <X className="w-4 h-4" />
      </button>

      <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-8">
        {/* Concentric Acoustic Ring Burst + Milestone Numeral */}
        <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
          {!prefersReducedMotion && (
            <>
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.65, opacity: 0.65 }}
                animate={{ scale: 1.65, opacity: 0 }}
                transition={{ duration: 2.0, repeat: Infinity, ease: 'easeOut' }}
                className="absolute inset-2 rounded-full border border-[#1CB0F6]/50 pointer-events-none"
              />
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.65, opacity: 0.55 }}
                animate={{ scale: 1.65, opacity: 0 }}
                transition={{ duration: 2.0, delay: 0.8, repeat: Infinity, ease: 'easeOut' }}
                className="absolute inset-2 rounded-full border border-[#1CB0F6]/40 pointer-events-none"
              />
            </>
          )}

          <motion.div
            initial={prefersReducedMotion ? false : { scale: 0.72, rotate: -6 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            className="relative w-24 h-24 rounded-full bg-[#1CB0F6] text-[#0E0E10] flex flex-col items-center justify-center shadow-[0_0_40px_rgba(28,176,246,0.28)]"
          >
            <Flame className="w-4 h-4 fill-current mb-0.5" />
            <span className="font-mono text-2xl font-bold leading-none tabular-nums">
              {milestoneDays}
            </span>
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider mt-0.5">
              days
            </span>
          </motion.div>
        </div>

        {/* Copy + Harmonic Burst Equalizer */}
        <div className="flex-1 min-w-0 text-center sm:text-left space-y-3">
          <div className="flex items-center justify-center sm:justify-start gap-3">
            <span className="text-xs font-medium text-[#1CB0F6]">Milestone reached</span>
            <div aria-hidden="true" className="flex items-center gap-[3px] h-4">
              {HARMONIC_BARS.map((amp, i) => (
                <motion.span
                  key={i}
                  initial={prefersReducedMotion ? { scaleY: amp } : { scaleY: 0.25 }}
                  animate={
                    prefersReducedMotion
                      ? { scaleY: amp }
                      : { scaleY: [0.3, amp, 0.35] }
                  }
                  transition={
                    prefersReducedMotion
                      ? undefined
                      : {
                          duration: 1.1 + (i % 3) * 0.2,
                          delay: i * 0.06,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        }
                  }
                  style={{ height: '16px', originY: 0.5 }}
                  className="w-[2.5px] rounded-full bg-[#1CB0F6]"
                />
              ))}
            </div>
          </div>

          <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F4F6]">
            {headline}
          </h2>
          <p className="text-sm text-[#A1A1AA] max-w-xl leading-relaxed">
            {subline}
          </p>

          <div className="pt-1">
            <button
              type="button"
              onClick={onDismiss}
              disabled={dismissing}
              className="min-h-[44px] px-5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold hover:bg-[#49C3FF] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
            >
              {dismissing ? 'Saving...' : 'Keep going'}
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
