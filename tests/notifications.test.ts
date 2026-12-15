import test from 'node:test';
import assert from 'node:assert/strict';
import type { GroupEvent } from '../src/types';
import {
  getNextTriggerTime,
  getTodayDateString,
  isEventScheduledForDate,
} from '../src/utils/notifications';

function makeEvent(overrides: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 'test-event',
    title: 'Test reminder',
    description: '',
    category: 'daily',
    ownerId: 'owner-1',
    ownerName: 'Owner',
    participantIds: ['owner-1'],
    startDate: '2026-12-15',
    reminderTime: '10:30',
    scheduleType: 'once',
    repeatDays: [],
    notifyBeforeMinutes: 15,
    snoozeDefaultMinutes: 5,
    soundEnabled: false,
    status: 'active',
    snoozedUntil: '',
    lastCompletedDate: '',
    ...overrides,
  };
}

test('formats the supplied local date without relying on the actual current date', () => {
  assert.equal(getTodayDateString(new Date(2026, 11, 15, 9, 0)), '2026-12-15');
});

test('one-time reminders only occur on their start date', () => {
  const event = makeEvent();
  assert.equal(isEventScheduledForDate(event, '2026-12-15'), true);
  assert.equal(isEventScheduledForDate(event, '2026-12-16'), false);
});

test('weekly reminders use the configured weekday', () => {
  const event = makeEvent({ scheduleType: 'weekly', repeatDays: [2] });
  assert.equal(isEventScheduledForDate(event, '2026-12-15'), true);
  assert.equal(isEventScheduledForDate(event, '2026-12-16'), false);
});

test('applies the configured notify-before offset', () => {
  const event = makeEvent();
  const trigger = getNextTriggerTime(event, new Date(2026, 11, 15, 10, 0));
  assert.equal(trigger?.getHours(), 10);
  assert.equal(trigger?.getMinutes(), 15);
});

test('rejects invalid clock values instead of producing an invalid date', () => {
  const event = makeEvent({ reminderTime: '25:99' });
  assert.equal(getNextTriggerTime(event, new Date(2026, 11, 15, 10, 0)), null);
});

test('does not schedule archived or already completed reminders', () => {
  assert.equal(getNextTriggerTime(makeEvent({ status: 'archived' })), null);
  assert.equal(getNextTriggerTime(makeEvent({ lastCompletedDate: '2026-12-15' }), new Date(2026, 11, 15, 9, 0)), null);
});
