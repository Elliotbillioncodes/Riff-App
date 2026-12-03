import type { FrameworkDefinition } from '../types';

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

export const ONBOARDING_GOALS = [
  'Speak without a script',
  'Explain ideas clearly',
  'Present confidently',
  'Reduce filler words',
  'Think on my feet',
];

export const ONBOARDING_DURATIONS = [
  { label: '15s', subtitle: 'Quick warm-up', rung: 1 },
  { label: '30s', subtitle: 'One tight point', rung: 2 },
  { label: '60s', subtitle: 'Full unscripted rep (unlocks 2m–20m)', rung: 3 },
];

export const FRAMEWORKS: FrameworkDefinition[] = [
  {
    id: 'prep',
    name: 'PREP',
    shortName: 'PREP',
    tagline: 'Point · Reason · Example · Point',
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
    tagline: 'Observation · Meaning · Action',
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
    tagline: 'Context · Conflict · Turn · Resolution',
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
    tagline: 'Friction · Cost · Solution',
    beats: [
      { label: 'Problem', cue: 'Name the specific friction your audience feels.' },
      { label: 'Agitate', cue: 'Show the real cost of leaving it unsolved.' },
      { label: 'Solve', cue: 'Present your concrete solution and outcome.' },
    ],
  },
];

export const FILLER_WORDS_REGEX = /\b(you know|sort of|basically|literally|u+m+|u+h+|like|right)\b/gi;

export interface DeckTopic {
  id: string;
  topic: string;
  angle: string;
}

export const IMPROMPTU_DECK_CARDS: DeckTopic[] = [
  { id: 'd-01', topic: 'The weirdest thing you believed as a kid', angle: 'Childhood' },
  { id: 'd-02', topic: 'An everyday object that deserves far more respect', angle: 'Observation' },
  { id: 'd-03', topic: 'The worst piece of advice that sounded smart at the time', angle: 'Reflection' },
  { id: 'd-04', topic: 'A tiny annoyance you would ban globally tomorrow', angle: 'Hot take' },
  { id: 'd-05', topic: 'The last time you were completely wrong about someone', angle: 'Story' },
  { id: 'd-06', topic: 'A small invention that quietly runs modern life', angle: 'Observation' },
  { id: 'd-07', topic: 'Your honest, unpopular opinion about mornings', angle: 'Hot take' },
  { id: 'd-08', topic: 'A rule from childhood that still runs in your head', angle: 'Childhood' },
  { id: 'd-09', topic: 'The strangest job you think you would actually enjoy', angle: 'Hypothetical' },
  { id: 'd-10', topic: 'A meal you could eat three times a week without getting bored', angle: 'Taste' },
  { id: 'd-11', topic: 'One skill everyone assumes is easy until they try it', angle: 'Insight' },
  { id: 'd-12', topic: 'A place you visited once and still think about', angle: 'Story' },
  { id: 'd-13', topic: 'Something people spend way too much time optimizing', angle: 'Hot take' },
  { id: 'd-14', topic: 'The best ten-dollar purchase you have made this year', angle: 'Everyday' },
  { id: 'd-15', topic: 'A movie or book ending that genuinely surprised you', angle: 'Culture' },
  { id: 'd-16', topic: 'Why waiting in line changes how people behave', angle: 'Observation' },
  { id: 'd-17', topic: 'A trend from ten years ago that aged surprisingly well', angle: 'Perspective' },
  { id: 'd-18', topic: 'The most memorable detour you ever took', angle: 'Story' },
  { id: 'd-19', topic: 'If you had to teach a 30-minute class on anything tomorrow', angle: 'Hypothetical' },
  { id: 'd-20', topic: 'A sound that instantly takes you back to another time', angle: 'Memory' },
  { id: 'd-21', topic: 'Why handwritten notes feel different from text messages', angle: 'Observation' },
  { id: 'd-22', topic: 'A piece of technology you miss before everything got smart', angle: 'Perspective' },
  { id: 'd-23', topic: 'The hardest part about giving someone a gift', angle: 'Everyday' },
  { id: 'd-24', topic: 'A subtle sign that someone really knows their craft', angle: 'Insight' },
  { id: 'd-25', topic: 'What your desk or kitchen counter reveals about you today', angle: 'Observation' },
  { id: 'd-26', topic: 'A small habit that quietly improved your week', angle: 'Everyday' },
  { id: 'd-27', topic: 'Why airports feel like they operate in their own time zone', angle: 'Story' },
  { id: 'd-28', topic: 'One tradition worth inventing from scratch', angle: 'Hypothetical' },
];

export const BLANK_RESCUE_TIPS = [
  {
    title: 'Buy time with a repeat.',
    body: 'Say the topic back in your own words — "So, the weirdest thing I believed as a kid…" — while your memory searches. It sounds intentional and costs you five useful seconds.',
  },
  {
    title: 'Use past, present, future.',
    body: 'Almost any topic can be split into what it was like before, how it is now, and where it might go. Three tiny chapters will comfortably fill a minute.',
  },
  {
    title: 'Zoom into one detail.',
    body: "Don't summarize — describe. One specific scene, person or object, painted with a little detail, is far easier to talk about than a general answer and far more fun to listen to.",
  },
] as const;

