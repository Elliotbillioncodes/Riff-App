import { motion, useReducedMotion } from 'motion/react';

export type MascotMood = 'default' | 'excited' | 'listening' | 'encouraging';

interface RiffMascotProps {
  mood?: MascotMood;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 56,
  md: 76,
  lg: 112,
};

export function RiffMascot({ mood = 'default', size = 'md', className = '' }: RiffMascotProps) {
  const prefersReducedMotion = useReducedMotion();
  const px = SIZE_MAP[size];

  return (
    <motion.div
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center select-none shrink-0 ${className}`}
      style={{ width: px, height: px }}
      animate={
        prefersReducedMotion
          ? undefined
          : mood === 'excited'
          ? { y: [0, -6, 0], rotate: [0, -2, 2, 0] }
          : { y: [0, -3.5, 0] }
      }
      transition={{
        duration: mood === 'excited' ? 1.8 : 3.2,
        repeat: Infinity,
        ease: 'easeInOut',
      }}
    >
      {/* Subtle ground shadow */}
      <motion.div
        className="absolute -bottom-1 w-[68%] h-[14%] rounded-full bg-black/50 blur-[2px]"
        animate={
          prefersReducedMotion
            ? undefined
            : { scaleX: [1, 0.9, 1], opacity: [0.45, 0.3, 0.45] }
        }
        transition={{
          duration: mood === 'excited' ? 1.8 : 3.2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />

      <svg
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full relative"
      >
        {/* Headphone ear cups */}
        <rect x="12" y="42" width="14" height="30" rx="7" fill="#27272F" stroke="#3F3F46" strokeWidth="2" />
        <rect x="94" y="42" width="14" height="30" rx="7" fill="#27272F" stroke="#3F3F46" strokeWidth="2" />

        {/* Headband arch */}
        <path
          d="M20 46C20 22 38 10 60 10C82 10 100 22 100 46"
          stroke="#3F3F46"
          strokeWidth="6"
          strokeLinecap="round"
        />

        {/* Main rounded studio body */}
        <rect x="22" y="22" width="76" height="74" rx="34" fill="#1CB0F6" />
        {/* Top warm highlight */}
        <path
          d="M36 32C43 27 52 25 60 25C68 25 77 27 84 32"
          stroke="#7AD4FF"
          strokeWidth="4"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Lower studio grille base */}
        <path
          d="M28 74C28 71.7909 29.7909 70 32 70H88C90.2091 70 92 71.7909 92 74V76C92 87.0457 83.0457 96 72 96H48C36.9543 96 28 87.0457 28 76V74Z"
          fill="#1490CC"
        />

        {/* Face visor */}
        <rect x="31" y="34" width="58" height="34" rx="16" fill="#141418" />

        {/* Eyes */}
        {mood === 'excited' ? (
          <>
            {/* Happy wide sparkle eyes */}
            <circle cx="46" cy="50" r="7" fill="#F4F4F6" />
            <circle cx="74" cy="50" r="7" fill="#F4F4F6" />
            <circle cx="46" cy="50" r="4.2" fill="#0E0E10" />
            <circle cx="74" cy="50" r="4.2" fill="#0E0E10" />
            <circle cx="44" cy="48" r="2.2" fill="#1CB0F6" />
            <circle cx="72" cy="48" r="2.2" fill="#1CB0F6" />
            <circle cx="48.5" cy="52" r="1.1" fill="#F4F4F6" />
            <circle cx="76.5" cy="52" r="1.1" fill="#F4F4F6" />
          </>
        ) : mood === 'listening' ? (
          <>
            <circle cx="46" cy="50" r="6" fill="#F4F4F6" />
            <circle cx="74" cy="50" r="6" fill="#F4F4F6" />
            <circle cx="47.5" cy="49.5" r="3" fill="#0E0E10" />
            <circle cx="75.5" cy="49.5" r="3" fill="#0E0E10" />
            <circle cx="48.5" cy="48" r="1.2" fill="#1CB0F6" />
            <circle cx="76.5" cy="48" r="1.2" fill="#1CB0F6" />
          </>
        ) : (
          <motion.g
            animate={
              prefersReducedMotion
                ? undefined
                : { scaleY: [1, 1, 0.1, 1, 1] }
            }
            transition={{
              duration: 4.4,
              repeat: Infinity,
              times: [0, 0.46, 0.5, 0.54, 1],
            }}
            style={{ originY: '50px' }}
          >
            <circle cx="46" cy="50" r="6" fill="#F4F4F6" />
            <circle cx="74" cy="50" r="6" fill="#F4F4F6" />
            <circle cx="47" cy="50" r="3.2" fill="#0E0E10" />
            <circle cx="75" cy="50" r="3.2" fill="#0E0E10" />
            <circle cx="48.5" cy="48.5" r="1.3" fill="#FFFFFF" />
            <circle cx="76.5" cy="48.5" r="1.3" fill="#FFFFFF" />
          </motion.g>
        )}

        {/* Mouth / mini soundwave smile */}
        {mood === 'excited' ? (
          <path
            d="M52 57C54 62 66 62 68 57H52Z"
            fill="#1CB0F6"
          />
        ) : mood === 'encouraging' ? (
          <path
            d="M53 58C56 61.5 64 61.5 67 58"
            stroke="#1CB0F6"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M54 58.5C57 61 63 61 66 58.5"
            stroke="#1CB0F6"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        )}

        {/* Acoustic grille bars */}
        <rect x="44" y="79" width="4" height="8" rx="2" fill="#141418" opacity="0.55" />
        <rect x="52" y="77" width="4" height="12" rx="2" fill="#141418" opacity="0.7" />
        <rect x="60" y="76" width="4" height="14" rx="2" fill="#141418" opacity="0.8" />
        <rect x="68" y="77" width="4" height="12" rx="2" fill="#141418" opacity="0.7" />
        <rect x="76" y="79" width="4" height="8" rx="2" fill="#141418" opacity="0.55" />

        {/* Little feet */}
        <rect x="40" y="96" width="12" height="7" rx="3.5" fill="#1183B8" />
        <rect x="68" y="96" width="12" height="7" rx="3.5" fill="#1183B8" />
      </svg>
    </motion.div>
  );
}

interface SpeechBubbleProps {
  text: string;
  direction?: 'left' | 'bottom';
  className?: string;
}

export function RiffSpeechBubble({ text, direction = 'left', className = '' }: SpeechBubbleProps) {
  return (
    <div
      className={`relative bg-[#16161A] border border-white/[0.12] rounded-2xl px-4 py-3 text-sm sm:text-[15px] font-medium text-[#F4F4F6] shadow-sm ${className}`}
    >
      {direction === 'left' && (
        <span
          aria-hidden="true"
          className="hidden sm:block absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rotate-45 bg-[#16161A] border-l border-b border-white/[0.12]"
        />
      )}
      {direction === 'bottom' && (
        <span
          aria-hidden="true"
          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-[#16161A] border-r border-b border-white/[0.12]"
        />
      )}
      <span className="relative z-10">{text}</span>
    </div>
  );
}
