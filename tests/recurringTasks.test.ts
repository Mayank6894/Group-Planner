import test from 'node:test';
import assert from 'node:assert/strict';
import {nextRecurringTaskDue,isQuietTime} from '../src/utils/scheduling';
test('next monthly task preserves original day after February',()=>{
  assert.equal(nextRecurringTaskDue('2026-02-28T09:00:00Z','monthly',31,new Date('2026-02-28T10:00:00Z')),'2026-03-31T09:00:00.000Z');
});
test('recurring task advances past missed periods',()=>{
  assert.equal(nextRecurringTaskDue('2026-12-15T09:00:00Z','daily',15,new Date('2026-12-18T10:00:00Z')),'2026-12-19T09:00:00.000Z');
});
test('quiet hours span midnight in selected timezone',()=>{
  let quiet={quietHoursEnabled:true,quietStart:'22:00',quietEnd:'07:00',quietTimeZone:'Asia/Kolkata'};
  assert.equal(isQuietTime(quiet,new Date('2026-12-15T18:00:00Z')),true);
  assert.equal(isQuietTime(quiet,new Date('2026-12-15T12:00:00Z')),false);
});
