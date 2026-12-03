export type PromptCategory =
  | 'explain a concept'
  | 'pitch an idea'
  | 'tell a story'
  | 'argue a position'
  | 'describe a process';

export type FrameworkId = 'prep' | 'what_so_what' | 'story_arc' | 'pas';

export interface FrameworkDefinition {
  id: FrameworkId;
  name: string;
  shortName: string;
  tagline: string;
  beats: { label: string; cue: string }[];
}

export interface UserProfile {
  id: string;
  onboarding_answers: string[];
  current_rung: number;
  wean_stage: 1 | 2 | 3;
  wean_clean_reps: number;
  streak: number;
  longest_streak: number;
  last_rep_date: string | null;
  reminder_time: string;
  camera_default: boolean;
  plan: 'free' | 'premium';
  onboarded: boolean;
  firebase_uid?: string | null;
  email?: string | null;
  display_name?: string;
  avatar_url?: string;
  created_at: string;
}

export interface PromptItem {
  id: string;
  text: string;
  category: PromptCategory;
  difficulty: number;
}

export interface IdeaItem {
  id: string;
  user_id: string;
  raw_text: string;
  generated_prompt: string;
  created_at: string;
}

export interface FillerOccurrence {
  word: string;
  count: number;
  positions: number[]; // normalized 0..1 positions along the audio timeline
}

export interface FrameworkBeatNote {
  label: string;
  landed: boolean;
  note: string;
}

export interface FrameworkCheck {
  beats_hit: string[];
  beats_missed: string[];
  beat_notes?: FrameworkBeatNote[];
}

export interface ScriptRecallResult {
  recall_pct: number;
  missed_lines: string[];
}

export interface ScriptItem {
  id: string;
  user_id: string;
  title: string;
  content: string;
  word_count: number;
  estimated_duration_sec: number;
  cue_bullets: string[];
  best_recall_pct: number | null;
  attempts: number;
  created_at: string;
}

export type RepPipelineStatus =
  | 'RECORDED'
  | 'UPLOADED'
  | 'TRANSCRIBED'
  | 'COACHED'
  | 'DONE'
  | 'FAILED';

export type CoachingStatus = 'pending' | 'ok' | 'failed';
export type TranscriptSource = 'primary' | 'fallback';

export interface RepEvent {
  id: string;
  rep_id: string;
  timestamp: string;
  stage: string;
  metadata: Record<string, unknown>;
}

export interface RepRecord {
  id: string;
  user_id: string;
  prompt_id: string | null;
  idea_id: string | null;
  script_id: string | null;
  prompt_text: string;
  audio_url: string | null;
  waveform_peaks: number[];
  transcript: string;
  transcript_source?: TranscriptSource | null;
  original_audio_mime?: string | null;
  duration_sec: number;
  target_duration_sec: number;
  word_count: number;
  wpm: number;
  filler_count: number;
  filler_list: FillerOccurrence[];
  longest_pause_sec: number;
  framework_used: FrameworkId;
  framework_beats_hit: FrameworkCheck;
  script_recall: ScriptRecallResult | null;
  coach_fix: string;
  coach_example?: string;
  fluency_score?: number | null;
  target_fix_id?: string | null;
  target_fix_text?: string | null;
  fix_applied?: boolean | null;
  fix_eval_note?: string | null;
  status: RepPipelineStatus;
  analysis_status: 'ok' | 'failed';
  analysis_error?: string | null;
  coaching_status: CoachingStatus;
  coaching_error?: string | null;
  wean_stage_used: 1 | 2 | 3;
  completed: boolean;
  created_at: string;
}

export interface CoachFixItem {
  id: string;
  user_id: string;
  source_rep_id: string | null;
  prompt_text: string;
  coach_fix: string;
  coach_example: string;
  framework_used: FrameworkId;
  practice_count: number;
  applied_count: number;
  last_practiced_at: string | null;
  last_drill_duration_sec: number | null;
  last_drill_applied: boolean | null;
  last_drill_feedback: string;
  resolved: boolean;
  created_at: string;
}

export interface LadderRungInfo {
  rung: number;
  label: string;
  durationSec: number;
  maxFillers: number;
  minFluency: number;
  requiredCleanReps: number;
  criteriaText: string;
  cleanRepsAtRung: number;
  unlocked: boolean;
  current: boolean;
  mastered: boolean;
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  repCount: number;
  avgFillerRate: number | null; // fillers per minute
  avgFluency: number | null; // 0-100 fluency score
}

export interface StreakDayStatus {
  date: string;
  dayLabel: string;
  completed: boolean;
  isToday: boolean;
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  lastRepDate: string | null;
  nextMilestone: number | null;
  unlockedMilestones: number[];
  pendingMilestone: number | null;
  recent7Days: StreakDayStatus[];
}

export interface DashboardState {
  user: UserProfile;
  todayPrompt: PromptItem;
  todayRepDone: boolean;
  todayRep: RepRecord | null;
  yesterdayCoachFix: string | null;
  streakInfo: StreakSummary;
  ladder: LadderRungInfo[];
  stats: {
    totalReps: number;
    totalMinutesSpoken: number;
    longestStreak: number;
    avgFluency: number;
    latestFluency: number | null;
    fluencyDelta: number | null;
    avgFillerRate: number;
    fillerRateDelta: number | null;
    trend14Days: DailyTrendPoint[];
  };
  firstRep: RepRecord | null;
  latestRep: RepRecord | null;
  ideas: IdeaItem[];
  scripts: ScriptItem[];
  coachFixes: CoachFixItem[];
  reps: RepRecord[];
}
