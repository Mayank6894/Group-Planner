import type { GroupEvent } from '../types';

export function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 gentle triad
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.12;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  } catch {
    // Audio playback blocked prior to user gesture
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  return Notification.requestPermission();
}

export async function showSystemNotification(title: string, body: string, tag?: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: tag || `group-planner-${Date.now()}`,
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag: tag || `group-planner-${Date.now()}`,
    });
  } catch {
    // Ignore if blocked in sandboxed iframe
  }
}

export function getTodayDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isEventScheduledForDate(event: GroupEvent, dateStr: string): boolean {
  if (event.status === 'archived') return false;
  if (dateStr < event.startDate) return false;
  if (event.scheduleType === 'once') {
    return event.startDate === dateStr;
  }
  if (event.scheduleType === 'daily') {
    return true;
  }
  if (event.scheduleType === 'weekly') {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dayOfWeek = new Date(y, m - 1, d).getDay();
    return event.repeatDays.includes(dayOfWeek);
  }
  if (event.scheduleType === 'monthly') {
    const [year,month,day]=dateStr.split('-').map(Number);
    return day===Math.min(Number(event.startDate.slice(8)),new Date(Date.UTC(year,month,0)).getUTCDate());
  }
  if (event.scheduleType === 'yearly') return event.startDate.slice(5) === dateStr.slice(5);
  return false;
}

export function getNextTriggerTime(event: GroupEvent, now = new Date()): Date | null {
  if (event.status !== 'active') return null;
  if (event.timeZone && event.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  if (event.snoozedUntil) {
    const snoozeDate = new Date(event.snoozedUntil);
    if (!Number.isNaN(snoozeDate.getTime()) && snoozeDate.getTime() > now.getTime() - 60000) {
      return snoozeDate;
    }
  }

  const todayStr = getTodayDateString(now);

  const [hh, mm] = event.reminderTime.split(':').map(Number);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;

  let nearest:Date|null=null;
  for(const offset of [-1,0,1]){
    const date=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset);
    const occurrence=getTodayDateString(date);
    if(event.lastCompletedDate===occurrence||!isEventScheduledForDate(event,occurrence))continue;
    const trigger=new Date(date.getFullYear(),date.getMonth(),date.getDate(),hh,mm,0,0);
    trigger.setMinutes(trigger.getMinutes()-(event.notifyBeforeMinutes||0));
    const elapsed=now.getTime()-trigger.getTime();
    if(elapsed>=0&&elapsed<5*60000)return trigger;
    if(trigger>now&&(!nearest||trigger<nearest))nearest=trigger;
  }
  return nearest;
}

export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}
