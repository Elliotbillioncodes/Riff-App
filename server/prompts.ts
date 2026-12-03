import type { FrameworkDefinition, PromptCategory } from '../src/types.ts';

export interface SeedPrompt {
  id: string;
  text: string;
  category: PromptCategory;
  difficulty: number;
}

export const RUNG_CONFIG = [
  { rung: 1, label: '15s', durationSec: 15, maxFillers: 3, minFluency: 0, requiredCleanReps: 3 },
  { rung: 2, label: '30s', durationSec: 30, maxFillers: 4, minFluency: 0, requiredCleanReps: 3 },
  { rung: 3, label: '60s', durationSec: 60, maxFillers: 5, minFluency: 70, requiredCleanReps: 3 },
  { rung: 4, label: '2min', durationSec: 120, maxFillers: 8, minFluency: 72, requiredCleanReps: 3 },
  { rung: 5, label: '3min', durationSec: 180, maxFillers: 10, minFluency: 74, requiredCleanReps: 3 },
  { rung: 6, label: '5min', durationSec: 300, maxFillers: 14, minFluency: 75, requiredCleanReps: 3 },
  { rung: 7, label: '10min', durationSec: 600, maxFillers: 22, minFluency: 78, requiredCleanReps: 3 },
  { rung: 8, label: '15min', durationSec: 900, maxFillers: 30, minFluency: 80, requiredCleanReps: 3 },
  { rung: 9, label: '20min', durationSec: 1200, maxFillers: 38, minFluency: 82, requiredCleanReps: 3 },
] as const;

export const FRAMEWORKS: FrameworkDefinition[] = [
  {
    id: 'prep',
    name: 'PREP',
    shortName: 'PREP',
    tagline: 'Direct, structured argument in four beats.',
    beats: [
      { label: 'Point', cue: 'State your clear conclusion up front.' },
      { label: 'Reason', cue: 'Give the core why behind your point.' },
      { label: 'Example', cue: 'Anchor it with one concrete story or fact.' },
      { label: 'Point', cue: 'Restate your main takeaway to land cleanly.' },
    ],
  },
  {
    id: 'what_so_what',
    name: 'What / So What / Now What',
    shortName: 'What · So What',
    tagline: 'Turn an observation into an action plan.',
    beats: [
      { label: 'What', cue: 'Describe the situation or fact plainly.' },
      { label: 'So What', cue: 'Explain why it matters to the listener.' },
      { label: 'Now What', cue: 'Name the specific next step or decision.' },
    ],
  },
  {
    id: 'story_arc',
    name: 'Story Arc',
    shortName: 'Story Arc',
    tagline: 'Hold attention with tension and resolution.',
    beats: [
      { label: 'Context', cue: 'Set the scene in one crisp sentence.' },
      { label: 'Conflict', cue: 'Name the obstacle or unexpected twist.' },
      { label: 'Turning Point', cue: 'Share the moment or choice that shifted things.' },
      { label: 'Resolution', cue: 'End with what changed or what you learned.' },
    ],
  },
  {
    id: 'pas',
    name: 'Problem · Agitate · Solve',
    shortName: 'P · A · S',
    tagline: 'Pitch a fix by making the pain unmistakable.',
    beats: [
      { label: 'Problem', cue: 'Name the specific friction your audience feels.' },
      { label: 'Agitate', cue: 'Show the real cost of leaving it unsolved.' },
      { label: 'Solve', cue: 'Present your concrete solution and outcome.' },
    ],
  },
];

export const SEED_PROMPTS: SeedPrompt[] = [
  // Explain a concept (9)
  { id: 'p-01', text: 'Explain compound interest to a smart friend who hates math.', category: 'explain a concept', difficulty: 2 },
  { id: 'p-02', text: 'Explain why sleep debt cannot be repaid in a single weekend.', category: 'explain a concept', difficulty: 2 },
  { id: 'p-03', text: 'Explain the difference between urgent work and important work.', category: 'explain a concept', difficulty: 1 },
  { id: 'p-04', text: 'Explain survivorship bias using a real-world example.', category: 'explain a concept', difficulty: 3 },
  { id: 'p-05', text: 'Explain how a search engine decides which result goes first.', category: 'explain a concept', difficulty: 3 },
  { id: 'p-06', text: 'Explain sunk cost fallacy without using textbook jargon.', category: 'explain a concept', difficulty: 2 },
  { id: 'p-07', text: 'Explain why smaller teams often ship faster than large ones.', category: 'explain a concept', difficulty: 2 },
  { id: 'p-08', text: 'Explain inflation as if you were talking to a ten-year-old.', category: 'explain a concept', difficulty: 2 },
  { id: 'p-09', text: 'Explain what makes a habit stick when motivation disappears.', category: 'explain a concept', difficulty: 1 },

  // Pitch an idea (9)
  { id: 'p-10', text: 'Pitch a four-day workweek to a skeptical company founder.', category: 'pitch an idea', difficulty: 3 },
  { id: 'p-11', text: 'Pitch your favorite book or film in one compelling minute.', category: 'pitch an idea', difficulty: 1 },
  { id: 'p-12', text: 'Pitch a new ritual your team should start on Monday morning.', category: 'pitch an idea', difficulty: 2 },
  { id: 'p-13', text: 'Pitch why a city should turn one downtown street car-free.', category: 'pitch an idea', difficulty: 3 },
  { id: 'p-14', text: 'Pitch yourself for a role you have never held before.', category: 'pitch an idea', difficulty: 4 },
  { id: 'p-15', text: 'Pitch eliminating half of your team’s recurring meetings.', category: 'pitch an idea', difficulty: 2 },
  { id: 'p-16', text: 'Pitch a product you wish existed in your daily routine.', category: 'pitch an idea', difficulty: 2 },
  { id: 'p-17', text: 'Pitch learning one hard analog skill instead of another app.', category: 'pitch an idea', difficulty: 2 },
  { id: 'p-18', text: 'Pitch an unpopular tool or method that secretly saves you hours.', category: 'pitch an idea', difficulty: 3 },

  // Tell a story (9)
  { id: 'p-19', text: 'Tell the story of a mistake that taught you something permanent.', category: 'tell a story', difficulty: 2 },
  { id: 'p-20', text: 'Describe a moment you changed your mind mid-conversation.', category: 'tell a story', difficulty: 3 },
  { id: 'p-21', text: 'Tell the story of the hardest “no” you ever had to say.', category: 'tell a story', difficulty: 3 },
  { id: 'p-22', text: 'Recount a time a simple plan fell apart and how you adapted.', category: 'tell a story', difficulty: 2 },
  { id: 'p-23', text: 'Tell a story about someone whose calm under pressure stuck with you.', category: 'tell a story', difficulty: 2 },
  { id: 'p-24', text: 'Describe the best feedback you ever received and why it stung.', category: 'tell a story', difficulty: 3 },
  { id: 'p-25', text: 'Tell the story of a small win that built real momentum.', category: 'tell a story', difficulty: 1 },
  { id: 'p-26', text: 'Describe a risk you hesitated to take—and what happened next.', category: 'tell a story', difficulty: 3 },
  { id: 'p-27', text: 'Tell the story of an unexpected detour that ended up better.', category: 'tell a story', difficulty: 1 },

  // Argue a position (9)
  { id: 'p-28', text: 'Argue why writing things down makes thinking clearer—or why speaking does.', category: 'argue a position', difficulty: 2 },
  { id: 'p-29', text: 'Make the case for starting projects before you feel ready.', category: 'argue a position', difficulty: 2 },
  { id: 'p-30', text: 'Argue why constraints produce better work than unlimited freedom.', category: 'argue a position', difficulty: 3 },
  { id: 'p-31', text: 'Defend an opinion you hold that most people in your field disagree with.', category: 'argue a position', difficulty: 4 },
  { id: 'p-32', text: 'Argue whether deep specialization beats broad curiosity today.', category: 'argue a position', difficulty: 3 },
  { id: 'p-33', text: 'Make the case for saying “I don’t know” faster in meetings.', category: 'argue a position', difficulty: 2 },
  { id: 'p-34', text: 'Argue why consistency matters more than intensity for any skill.', category: 'argue a position', difficulty: 1 },
  { id: 'p-35', text: 'Argue for or against banning phones from the dinner table.', category: 'argue a position', difficulty: 1 },
  { id: 'p-36', text: 'Make the case that boredom is underrated for creative work.', category: 'argue a position', difficulty: 2 },

  // Describe a process (9)
  { id: 'p-37', text: 'Walk through how you prepare before a high-stakes conversation.', category: 'describe a process', difficulty: 2 },
  { id: 'p-38', text: 'Explain how you decide what to say no to in a busy week.', category: 'describe a process', difficulty: 2 },
  { id: 'p-39', text: 'Walk through how to make a great cup of coffee or tea from scratch.', category: 'describe a process', difficulty: 1 },
  { id: 'p-40', text: 'Describe how you debug a problem when you have no idea where to start.', category: 'describe a process', difficulty: 3 },
  { id: 'p-41', text: 'Walk through how you learn a brand-new topic in forty-eight hours.', category: 'describe a process', difficulty: 2 },
  { id: 'p-42', text: 'Describe your process for turning a messy thought into a clear message.', category: 'describe a process', difficulty: 2 },
  { id: 'p-43', text: 'Walk someone through how you reset after a bad day at work.', category: 'describe a process', difficulty: 1 },
  { id: 'p-44', text: 'Explain how you give difficult feedback without losing trust.', category: 'describe a process', difficulty: 4 },
  { id: 'p-45', text: 'Describe how you test whether an idea is actually worth building.', category: 'describe a process', difficulty: 3 },
  { id: 'p-46', text: 'There is no peace for the man who has seen what he could become', category: 'argue a position', difficulty: 3 },
];
