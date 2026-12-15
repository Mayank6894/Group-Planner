export interface ScheduledEventLike {
  startDate: string;
  reminderTime: string;
  scheduleType: 'once' | 'daily' | 'weekly' | 'yearly';
  repeatDays: number[];
  notifyBeforeMinutes?: number;
  status: string;
  lastCompletedDate?: string;
  snoozedUntil?: string;
  timeZone?: string;
}

export interface ScheduledTaskLike {
  dueTime?: string;
  completed: boolean;
}

export interface ZonedClock {
  date: string;
  hour: number;
  minute: number;
  weekday: number;
}

export function getZonedClock(now: Date, timeZone: string): ZonedClock | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    }).formatToParts(now);
    const value = (type: string) => parts.find((part) => part.type === type)?.value || '';
    const year = value('year');
    const month = value('month');
    const day = value('day');
    const hour = Number(value('hour'));
    const minute = Number(value('minute'));
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value('weekday'));
    if (!year || !month || !day || weekday < 0 || !Number.isInteger(hour) || !Number.isInteger(minute)) return null;
    return { date: `${year}-${month}-${day}`, hour, minute, weekday };
  } catch {
    return null;
  }
}

function addDateDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function occursOn(event: ScheduledEventLike, date: string, weekday: number): boolean {
  if (event.status !== 'active' || date < event.startDate) return false;
  if (event.scheduleType === 'once') return event.startDate === date;
  if (event.scheduleType === 'daily') return true;
  if (event.scheduleType === 'weekly') return event.repeatDays.includes(weekday);
  return event.scheduleType === 'yearly' && event.startDate.slice(5) === date.slice(5);
}

/** Returns the occurrence date when an event reminder should fire in this minute. */
export function getDueEventOccurrence(event: ScheduledEventLike, now: Date): string | null {
  const zone = event.timeZone || 'UTC';
  const clock = getZonedClock(now, zone);
  if (!clock || event.status !== 'active') return null;
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(event.reminderTime)) return null;
  const [hour, minute] = event.reminderTime.split(':').map(Number);
  const lead = Math.max(0, Math.min(1440, Number(event.notifyBeforeMinutes) || 0));
  let target = hour * 60 + minute - lead;
  let occurrenceDate = clock.date;
  if (target < 0) {
    target += 1440;
    occurrenceDate = addDateDays(clock.date, 1);
  }
  if (clock.hour * 60 + clock.minute !== target) return null;
  if (event.lastCompletedDate === occurrenceDate) return null;
  const weekdayDate = new Date(`${occurrenceDate}T00:00:00Z`).getUTCDay();
  return occursOn(event, occurrenceDate, weekdayDate) ? occurrenceDate : null;
}

export function isTaskDueInWindow(task: ScheduledTaskLike, now: Date, windowMs = 90000): boolean {
  if (task.completed || !task.dueTime) return false;
  const dueAt = Date.parse(task.dueTime);
  return Number.isFinite(dueAt) && dueAt <= now.getTime() && dueAt > now.getTime() - windowMs;
}
