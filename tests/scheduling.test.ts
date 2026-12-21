import test from 'node:test';
import assert from 'node:assert/strict';
import { getDueEventOccurrence, getZonedClock, isTaskDueInWindow } from '../src/utils/scheduling';

const base = {
  startDate: '2026-12-15',
  reminderTime: '09:00',
  scheduleType: 'once' as const,
  repeatDays: [],
  notifyBeforeMinutes: 0,
  status: 'active',
  timeZone: 'Asia/Kolkata',
};

test('reads local clock in a named timezone', () => {
  const clock = getZonedClock(new Date('2026-12-15T03:30:00.000Z'), 'Asia/Kolkata');
  assert.deepEqual(clock, { date: '2026-12-15', hour: 9, minute: 0, weekday: 2 });
});

test('fires one-time event at its local scheduled minute', () => {
  assert.equal(getDueEventOccurrence(base, new Date('2026-12-15T03:30:00.000Z')), '2026-12-15');
  assert.equal(getDueEventOccurrence(base, new Date('2026-12-15T03:31:00.000Z')), '2026-12-15');
  assert.equal(getDueEventOccurrence(base, new Date('2026-12-15T03:36:00.000Z')), null);
});

test('applies lead time and weekly recurrence', () => {
  const weekly = { ...base, scheduleType: 'weekly' as const, repeatDays: [2], notifyBeforeMinutes: 15 };
  assert.equal(getDueEventOccurrence(weekly, new Date('2026-12-15T03:15:00.000Z')), '2026-12-15');
  assert.equal(getDueEventOccurrence({ ...weekly, repeatDays: [3] }, new Date('2026-12-15T03:15:00.000Z')), null);
});

test('catches up a scheduled reminder for five minutes after its trigger', () => {
  assert.equal(getDueEventOccurrence(base, new Date('2026-12-15T03:34:00.000Z')), '2026-12-15');
  assert.equal(getDueEventOccurrence(base, new Date('2026-12-15T03:36:00.000Z')), null);
});

test('catches up a midnight-crossing lead time after the date changes', () => {
  const event = { ...base, reminderTime: '00:10', notifyBeforeMinutes: 15, startDate: '2026-12-16' };
  assert.equal(getDueEventOccurrence(event, new Date('2026-12-15T18:30:00.000Z')), '2026-12-16');
});

test('supports a reminder lead time crossing midnight', () => {
  const event = { ...base, reminderTime: '00:10', notifyBeforeMinutes: 15, startDate: '2026-12-16' };
  assert.equal(getDueEventOccurrence(event, new Date('2026-12-15T18:25:00.000Z')), '2026-12-16');
});

test('supports annual birthday and anniversary reminders', () => {
  const birthday = { ...base, startDate: '2020-12-15', scheduleType: 'yearly' as const };
  assert.equal(getDueEventOccurrence(birthday, new Date('2026-12-15T03:30:00.000Z')), '2026-12-15');
  assert.equal(getDueEventOccurrence(birthday, new Date('2026-12-16T03:30:00.000Z')), null);
});

test('task due window avoids early, completed and stale notifications', () => {
  const now = new Date('2026-12-15T03:30:00.000Z');
  assert.equal(isTaskDueInWindow({ dueTime: '2026-12-15T03:29:30.000Z', completed: false }, now), true);
  assert.equal(isTaskDueInWindow({ dueTime: '2026-12-15T03:31:00.000Z', completed: false }, now), false);
  assert.equal(isTaskDueInWindow({ dueTime: '2026-12-15T03:29:30.000Z', completed: true }, now), false);
  assert.equal(isTaskDueInWindow({ dueTime: '2026-12-15T03:25:00.000Z', completed: false }, now), false);
});
test('catches up a late-night reminder just after midnight', () => {
  const event={...base,timeZone:'UTC',reminderTime:'23:59'};
  assert.equal(getDueEventOccurrence(event,new Date('2026-12-16T00:01:00Z')),'2026-12-15');
});
test('monthly recurrence clamps the 31st to last day of short months', () => {
  const event={...base,startDate:'2026-01-31',scheduleType:'monthly' as const,timeZone:'UTC'};
  assert.equal(getDueEventOccurrence(event,new Date('2026-02-28T09:00:00Z')),'2026-02-28');
  assert.equal(getDueEventOccurrence(event,new Date('2026-03-30T09:00:00Z')),null);
});
test('follow-up and escalation delay respects occurrence windows',()=>{
  const event={...base,timeZone:'UTC'};
  assert.equal(getDueEventOccurrence(event,new Date('2026-12-15T09:15:00Z'),15),'2026-12-15');
  assert.equal(getDueEventOccurrence({...event,lastCompletedDate:'2026-12-15'},new Date('2026-12-15T09:15:00Z'),15),null);
});
