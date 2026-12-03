import type { DashboardState } from '../types';

const LAST_NOTIFIED_STORAGE_KEY = 'riff_last_notified_date';

export type NotificationStatus = 'unsupported' | 'default' | 'granted' | 'denied';

export function getNotificationStatus(): NotificationStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as NotificationStatus;
}

export async function requestNotificationPermission(): Promise<NotificationStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result as NotificationStatus;
  } catch {
    return getNotificationStatus();
  }
}

export function sendTestReminderNotification(): boolean {
  if (getNotificationStatus() !== 'granted') return false;
  try {
    new Notification('Riff · Daily Speaking Rep', {
      body: 'Your 1-minute speaking rep is ready whenever you are.',
      tag: 'riff-daily-test',
    });
    return true;
  } catch {
    return false;
  }
}

function getLocalDateKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function checkAndTriggerDailyReminder(reminderTime: string, todayRepDone: boolean): boolean {
  if (todayRepDone) return false;
  if (getNotificationStatus() !== 'granted') return false;
  const match = /^(\d{2}):(\d{2})$/.exec(reminderTime);
  if (!match) return false;

  const targetHour = Number(match[1]);
  const targetMin = Number(match[2]);
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = targetHour * 60 + targetMin;

  if (currentMinutes < targetMinutes) return false;

  const todayKey = getLocalDateKey(now);
  try {
    if (window.localStorage.getItem(LAST_NOTIFIED_STORAGE_KEY) === todayKey) {
      return false;
    }
    new Notification('Time for your daily Riff rep', {
      body: 'Take 60 seconds right now to keep your fluency streak alive.',
      tag: `riff-daily-${todayKey}`,
    });
    window.localStorage.setItem(LAST_NOTIFIED_STORAGE_KEY, todayKey);
    return true;
  } catch {
    return false;
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIcsLocalDateTime(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}${pad2(date.getMinutes())}00`
  );
}

function formatIcsUtcStamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDailyReminderIcs(reminderTime: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(reminderTime);
  const hour = match ? Number(match[1]) : 9;
  const minute = match ? Number(match[2]) : 0;

  const start = new Date();
  start.setHours(hour, minute, 0, 0);
  if (start.getTime() < Date.now()) {
    start.setDate(start.getDate() + 1);
  }
  const end = new Date(start.getTime() + 5 * 60 * 1000);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Riff//Speaking Practice Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:riff-daily-rep-${Date.now()}@riff.app`,
    `DTSTAMP:${formatIcsUtcStamp(new Date())}`,
    `DTSTART:${formatIcsLocalDateTime(start)}`,
    `DTEND:${formatIcsLocalDateTime(end)}`,
    'RRULE:FREQ=DAILY',
    'SUMMARY:Riff · Daily Speaking Rep',
    'DESCRIPTION:Run a focused 1-minute speaking rep in Riff to build clarity and fluency.',
    'BEGIN:VALARM',
    'TRIGGER:-PT0M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Time for your daily Riff speaking rep.',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  triggerFileDownload('riff-daily-reminder.ics', `${lines.join('\r\n')}\r\n`, 'text/calendar;charset=utf-8');
}

export function exportPracticeHistoryJson(dashboard: DashboardState) {
  const payload = {
    exportedAt: new Date().toISOString(),
    speaker: {
      displayName: dashboard.user.display_name,
      email: dashboard.user.email,
      currentRung: dashboard.user.current_rung,
      streak: dashboard.user.streak,
      longestStreak: dashboard.user.longest_streak,
      reminderTime: dashboard.user.reminder_time,
    },
    ladder: dashboard.ladder,
    stats: dashboard.stats,
    reps: dashboard.reps.map(({ audio_url: _audioUrl, ...rest }) => rest),
    coachFixes: dashboard.coachFixes,
    ideas: dashboard.ideas,
    scripts: dashboard.scripts,
  };
  const dateKey = getLocalDateKey(new Date());
  triggerFileDownload(
    `riff-history-${dateKey}.json`,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8'
  );
}

export function exportPracticeHistoryMarkdown(dashboard: DashboardState) {
  const dateKey = getLocalDateKey(new Date());
  const parts: string[] = [
    `# Riff Speaking Practice Archive`,
    ``,
    `- Exported: ${new Date().toLocaleString()}`,
    `- Current Ladder Level: ${dashboard.user.current_rung}`,
    `- Current Streak: ${dashboard.user.streak} day(s) (Best: ${dashboard.user.longest_streak})`,
    `- Logged Reps: ${dashboard.reps.length}`,
    `- Active Coach Fixes: ${dashboard.coachFixes.filter((f) => !f.resolved).length}`,
    ``,
  ];

  if (dashboard.coachFixes.length > 0) {
    parts.push(`## Coach Fixes Vault`, ``);
    for (const fix of dashboard.coachFixes) {
      parts.push(
        `### ${fix.resolved ? '[Mastered]' : '[Active]'} ${fix.coach_fix}`,
        `- Topic: ${fix.prompt_text}`,
        `- Drills run: ${fix.practice_count} (${fix.applied_count} applied)`,
        ...(fix.coach_example ? [`- Example answer: "${fix.coach_example}"`] : []),
        ``
      );
    }
  }

  if (dashboard.reps.length > 0) {
    parts.push(`## Speaking Reps & Transcripts`, ``);
    for (const rep of dashboard.reps) {
      parts.push(
        `### ${rep.prompt_text}`,
        `- Date: ${new Date(rep.created_at).toLocaleString()}`,
        `- Duration: ${rep.duration_sec}s / ${rep.target_duration_sec}s target · Fluency: ${rep.fluency_score ?? '—'}/100 · Fillers: ${rep.filler_count} · Longest pause: ${rep.longest_pause_sec.toFixed(1)}s`,
        ...(rep.coach_fix ? [`- Coach fix: ${rep.coach_fix}`] : []),
        ...(rep.coach_example ? [`- Coach example: "${rep.coach_example}"`] : []),
        ``,
        rep.transcript ? rep.transcript : `_(No transcript recorded)_`,
        ``
      );
    }
  }

  triggerFileDownload(
    `riff-transcripts-${dateKey}.md`,
    parts.join('\n'),
    'text/markdown;charset=utf-8'
  );
}
