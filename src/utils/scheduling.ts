export interface ScheduledEventLike {
  startDate: string;
  reminderTime: string;
  scheduleType: 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly';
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
  if (event.scheduleType === 'monthly') {
    const [year,month,day]=date.split('-').map(Number);
    const initialDay=Number(event.startDate.slice(8));
    return day===Math.min(initialDay,new Date(Date.UTC(year,month,0)).getUTCDate());
  }
  return event.scheduleType === 'yearly' && event.startDate.slice(5) === date.slice(5);
}

/** Returns an occurrence date during the five-minute scheduler catch-up window. */
export function getDueEventOccurrence(event: ScheduledEventLike, now: Date, delayMinutes = 0): string | null {
  const zone = event.timeZone || 'UTC';
  const clock = getZonedClock(now, zone);
  if (!clock || event.status !== 'active') return null;
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(event.reminderTime)) return null;
  const [hour, minute] = event.reminderTime.split(':').map(Number);
  const lead = Math.max(0, Math.min(1440, Number(event.notifyBeforeMinutes) || 0));
  const [year, month, day] = clock.date.split('-').map(Number);
  const nowWall = Date.UTC(year, month - 1, day, clock.hour, clock.minute);
  for (const dayOffset of [-1, 0, 1]) {
    const occurrenceDate = addDateDays(clock.date, dayOffset);
    if (event.lastCompletedDate === occurrenceDate) continue;
    const [eventYear, eventMonth, eventDay] = occurrenceDate.split('-').map(Number);
    const weekday = new Date(Date.UTC(eventYear, eventMonth - 1, eventDay)).getUTCDay();
    if (!occursOn(event, occurrenceDate, weekday)) continue;
    const reminderWall = Date.UTC(eventYear, eventMonth - 1, eventDay, hour, minute);
    const triggerWall = reminderWall - lead * 60000 + delayMinutes * 60000;
    const elapsed = nowWall - triggerWall;
    if (elapsed >= 0 && elapsed <= 5 * 60000) return occurrenceDate;
  }
  return null;
}

export function isTaskDueInWindow(task: ScheduledTaskLike, now: Date, windowMs = 5 * 60 * 1000): boolean {
  if (task.completed || !task.dueTime) return false;
  const dueAt = Date.parse(task.dueTime);
  return Number.isFinite(dueAt) && dueAt <= now.getTime() && dueAt > now.getTime() - windowMs;
}

export function isQuietTime(settings: {quietHoursEnabled?:boolean;quietStart?:string;quietEnd?:string;quietTimeZone?:string}, now:Date):boolean {
  if(!settings.quietHoursEnabled) return false;
  const clock=getZonedClock(now,settings.quietTimeZone||'UTC');
  if(!clock||!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.quietStart||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.quietEnd||''))return false;
  const toMinutes=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3));
  const start=toMinutes(settings.quietStart!),end=toMinutes(settings.quietEnd!),minute=clock.hour*60+clock.minute;
  return start<end?minute>=start&&minute<end:start>end&&(minute>=start||minute<end);
}

export type TaskRecurrence = 'none'|'daily'|'weekly'|'monthly'|'yearly';
/** Recurring task dates are kept in UTC; monthly/yearly use the original anchor day. */
export function nextRecurringTaskDue(dueTime:string,recurrence:TaskRecurrence,anchorDay:number,now=new Date()):string|null {
  const next=new Date(dueTime);
  if(!Number.isFinite(next.getTime())||recurrence==='none'||!['daily','weekly','monthly','yearly'].includes(recurrence))return null;
  let iterations=0;
  do {
    if(recurrence==='daily'||recurrence==='weekly')next.setUTCDate(next.getUTCDate()+(recurrence==='daily'?1:7));
    else {
      next.setUTCDate(1);next.setUTCMonth(next.getUTCMonth()+(recurrence==='monthly'?1:12));
      next.setUTCDate(Math.min(Math.max(1,anchorDay),new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate()));
    }
    if(++iterations>10000)return null;
  }while(next.getTime()<=now.getTime());
  return next.toISOString();
}
