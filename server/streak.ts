import type Database from 'better-sqlite3';
import type { StreakDayStatus, StreakSummary } from '../src/types.ts';

export const STREAK_MILESTONES = [3, 7, 14, 30, 60, 100] as const;

function shiftUtcDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getDayLetter(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return ['S', 'M', 'T', 'W', 'T', 'F', 'S'][dt.getUTCDay()];
}

export function reconcileStreakFromHistory(
  db: Database.Database,
  userId: string,
  todayStr: string
): StreakSummary {
  const rows = db
    .prepare(
      `SELECT DISTINCT substr(created_at, 1, 10) AS rep_date
       FROM reps
       WHERE user_id = ?
       ORDER BY rep_date DESC`
    )
    .all(userId) as { rep_date: string }[];

  const repDates = rows.map((r) => r.rep_date).filter(Boolean);
  const repDateSet = new Set(repDates);
  const yesterdayStr = shiftUtcDate(todayStr, -1);

  // Calculate active streak by checking consecutive days in history
  let currentStreak = 0;
  let anchor: string | null = null;
  if (repDateSet.has(todayStr)) {
    anchor = todayStr;
  } else if (repDateSet.has(yesterdayStr)) {
    anchor = yesterdayStr;
  }

  if (anchor) {
    let cursor = anchor;
    while (repDateSet.has(cursor)) {
      currentStreak += 1;
      cursor = shiftUtcDate(cursor, -1);
    }
  }

  // Calculate historical longest streak from sorted distinct rep dates
  let computedLongest = 0;
  if (repDates.length > 0) {
    const ascDates = [...repDates].sort();
    let run = 1;
    computedLongest = 1;
    for (let i = 1; i < ascDates.length; i++) {
      if (ascDates[i] === shiftUtcDate(ascDates[i - 1], 1)) {
        run += 1;
        if (run > computedLongest) computedLongest = run;
      } else {
        run = 1;
      }
    }
  }

  const userRow = db
    .prepare('SELECT longest_streak FROM users WHERE id = ?')
    .get(userId) as { longest_streak: number } | undefined;
  const longestStreak = Math.max(userRow?.longest_streak ?? 0, computedLongest, currentStreak);
  const lastRepDate = repDates[0] ?? null;

  db.prepare('UPDATE users SET streak = ?, longest_streak = ?, last_rep_date = ? WHERE id = ?').run(
    currentStreak,
    longestStreak,
    lastRepDate,
    userId
  );

  // Unlock any reached milestone thresholds in streak_milestones
  const nowIso = new Date().toISOString();
  const insertMilestone = db.prepare(`
    INSERT OR IGNORE INTO streak_milestones (user_id, milestone_days, unlocked_at, celebrated)
    VALUES (?, ?, ?, 0)
  `);

  for (const days of STREAK_MILESTONES) {
    if (currentStreak >= days) {
      insertMilestone.run(userId, days, nowIso);
    }
  }

  const milestoneRows = db
    .prepare(
      `SELECT milestone_days, celebrated
       FROM streak_milestones
       WHERE user_id = ?
       ORDER BY milestone_days ASC`
    )
    .all(userId) as { milestone_days: number; celebrated: number }[];

  const unlockedMilestones = milestoneRows.map((m) => m.milestone_days);
  const pendingRows = milestoneRows.filter((m) => m.celebrated === 0);
  const pendingMilestone =
    pendingRows.length > 0 ? pendingRows[pendingRows.length - 1].milestone_days : null;

  const nextMilestone = STREAK_MILESTONES.find((m) => m > currentStreak) ?? null;

  // Build 7-day cadence strip ending today
  const recent7Days: StreakDayStatus[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const d = shiftUtcDate(todayStr, offset);
    recent7Days.push({
      date: d,
      dayLabel: getDayLetter(d),
      completed: repDateSet.has(d),
      isToday: d === todayStr,
    });
  }

  return {
    currentStreak,
    longestStreak,
    lastRepDate,
    nextMilestone,
    unlockedMilestones,
    pendingMilestone,
    recent7Days,
  };
}

export function acknowledgeStreakMilestone(
  db: Database.Database,
  userId: string,
  milestoneDays: number
) {
  db.prepare(
    `UPDATE streak_milestones
     SET celebrated = 1
     WHERE user_id = ? AND milestone_days <= ?`
  ).run(userId, milestoneDays);
}
