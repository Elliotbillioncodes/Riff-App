import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Layers, Mic, RotateCw, Shuffle } from 'lucide-react';
import { BLANK_RESCUE_TIPS, type DeckTopic } from '../lib/constants';

interface DeckScreenProps {
  deck: DeckTopic[];
  drawIndex: number | null;
  onShuffleDeck: () => void;
  onDrawNext: () => void;
  onStartTalk: (card: DeckTopic) => void;
}

export function DeckScreen({
  deck,
  drawIndex,
  onShuffleDeck,
  onDrawNext,
  onStartTalk,
}: DeckScreenProps) {
  const [shuffling, setShuffling] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const currentCard = drawIndex !== null && deck[drawIndex] ? deck[drawIndex] : null;
  const remainingCount = drawIndex === null ? deck.length : Math.max(0, deck.length - (drawIndex + 1));

  const handleShuffleClick = () => {
    if (shuffling) return;
    if (prefersReducedMotion) {
      onShuffleDeck();
      return;
    }
    setShuffling(true);
    window.setTimeout(() => {
      onShuffleDeck();
      setShuffling(false);
    }, 360);
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 pb-28 md:pb-14">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Shuffled Deck & Active Topic Card */}
        <section className="lg:col-span-7 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="text-xs text-[#A1A1AA] font-mono tabular-nums">
              <span>Impromptu deck</span>
              <span aria-hidden="true"> · </span>
              <span>{remainingCount} of {deck.length} unseen</span>
            </div>

            <button
              type="button"
              onClick={handleShuffleClick}
              disabled={shuffling}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#16161A] border border-white/[0.08] text-xs font-medium text-[#E4E4E7] inline-flex items-center gap-2 hover:border-[#1CB0F6]/50 hover:text-[#F4F4F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Shuffle className={`w-3.5 h-3.5 text-[#1CB0F6] ${shuffling ? 'animate-spin' : ''}`} />
              <span>{shuffling ? 'Shuffling...' : 'Shuffle deck'}</span>
            </button>
          </div>

          {/* Card Table Area */}
          <div className="relative pt-2 pb-3">
            {/* Stacked Background Deck Layers */}
            <motion.div
              aria-hidden="true"
              animate={
                shuffling && !prefersReducedMotion
                  ? { x: [-14, 14, -8, 0], rotate: [-2.5, 2.5, -1, 0] }
                  : { x: 0, rotate: 0 }
              }
              transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
              className="relative"
            >
              <div className="absolute inset-x-4 -bottom-3 h-full rounded-3xl bg-[#141418] border border-white/[0.05] pointer-events-none" />
              <div className="absolute inset-x-2 -bottom-1.5 h-full rounded-3xl bg-[#16161A] border border-white/[0.07] pointer-events-none" />

              <AnimatePresence mode="wait">
                {!currentCard ? (
                  <motion.div
                    key="deck-facedown"
                    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
                    transition={{ duration: 0.18 }}
                    className="relative bg-[#16161A] border border-white/[0.1] rounded-3xl p-7 sm:p-10 min-h-[300px] flex flex-col items-center justify-center text-center"
                  >
                    <button
                      type="button"
                      onClick={onDrawNext}
                      disabled={shuffling}
                      className="group w-full flex flex-col items-center justify-center gap-5 cursor-pointer rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1CB0F6]"
                    >
                      <div className="w-16 h-16 rounded-2xl bg-[#1D1D22] border border-[#1CB0F6]/30 flex items-center justify-center group-hover:border-[#1CB0F6] group-hover:scale-105 transition-all">
                        <Layers className="w-7 h-7 text-[#1CB0F6]" />
                      </div>
                      <div className="space-y-2 max-w-md">
                        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F4F6]">
                          Draw a topic you haven&apos;t prepared for
                        </h1>
                        <p className="text-sm text-[#A1A1AA] leading-relaxed">
                          Tap the deck to flip a random card, then speak out loud — unscripted — for a full 60 seconds.
                        </p>
                      </div>
                      <span className="btn-tactile-amber min-h-[48px] px-7 py-3 rounded-full bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center justify-center group-hover:bg-[#49C3FF]">
                        Draw top card
                      </span>
                    </button>
                  </motion.div>
                ) : (
                  <motion.div
                    key={currentCard.id}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.98 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="relative bg-[#16161A] border border-[#1CB0F6]/30 rounded-3xl p-6 sm:p-9 min-h-[300px] flex flex-col justify-between gap-8"
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-4 text-xs text-[#A1A1AA] font-mono tabular-nums">
                        <span>
                          Card {(drawIndex ?? 0) + 1} of {deck.length}
                          <span aria-hidden="true"> · </span>
                          {currentCard.angle}
                        </span>
                        <span className="text-[#1CB0F6]">60s unscripted</span>
                      </div>

                      <h1 className="font-display text-2xl sm:text-4xl font-semibold tracking-tight leading-[1.2] text-[#F4F4F6] text-balance">
                        {currentCard.topic}
                      </h1>

                      <p className="text-xs text-[#71717A] font-mono">
                        No notes · No pause · Speak for the full minute
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => onStartTalk(currentCard)}
                        className="btn-tactile-amber flex-1 min-h-[52px] px-6 py-3 rounded-full bg-[#1CB0F6] text-[#0E0E10] font-display font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
                      >
                        <Mic className="w-4 h-4 stroke-[2.4]" />
                        <span>Speak for 60s now</span>
                      </button>

                      <button
                        type="button"
                        onClick={onDrawNext}
                        disabled={shuffling}
                        className="btn-tactile-dark min-h-[52px] px-5 py-3 rounded-full bg-[#1D1D22] border border-white/10 text-sm font-medium text-[#E4E4E7] inline-flex items-center justify-center gap-2 hover:border-[#1CB0F6]/50 hover:text-[#F4F4F6] cursor-pointer whitespace-nowrap"
                      >
                        <RotateCw className="w-4 h-4 text-[#1CB0F6]" />
                        <span>{remainingCount === 0 ? 'Reshuffle & draw' : 'Draw next card'}</span>
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>
        </section>

        {/* Right Column: Three Tips for When You Blank */}
        <aside className="lg:col-span-5 bg-[#16161A] border border-white/[0.08] rounded-3xl p-6 sm:p-7">
          <div className="space-y-1.5 mb-5">
            <h2 className="font-display text-xl font-semibold tracking-tight text-[#F4F4F6] text-balance">
              Three tips for when you blank on a topic
            </h2>
            <p className="text-xs text-[#A1A1AA]">
              Use any of these moves right after you hit record.
            </p>
          </div>

          <ol className="divide-y divide-white/[0.06]">
            {BLANK_RESCUE_TIPS.map((tip, idx) => (
              <motion.li
                key={tip.title}
                initial={prefersReducedMotion ? false : { opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: idx * 0.06, duration: 0.2 }}
                className="py-4 first:pt-1 last:pb-1 space-y-1.5"
              >
                <div className="text-sm font-semibold text-[#F4F4F6]">
                  <span className="font-mono text-xs text-[#1CB0F6] mr-2 tabular-nums">
                    0{idx + 1}.
                  </span>
                  <span>{tip.title}</span>
                </div>
                <p className="text-[13px] leading-relaxed text-[#A1A1AA]">
                  {tip.body}
                </p>
              </motion.li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
