import assert from 'node:assert/strict';
import test from 'node:test';
import { changeTimer, defaults, newTimer, remainingTime, settleTimer } from './public/timer.mjs';

const minute = 60_000;
const legacyDurations = { focus: 1, short: 1, long: 2 };

test('four default Pomodoros alternate automatically and stop after the final long break', () => {
  const started = changeTimer(newTimer(legacyDurations), legacyDurations, 'start', 1_000);
  assert.equal(started.plan.cycles, 4);

  const firstRest = settleTimer(started, 1_000 + minute);
  assert.equal(firstRest.phase, 'short');
  assert.equal(firstRest.deadline, 1_000 + 2 * minute);
  const lastRest = settleTimer(started, 1_000 + 7 * minute);
  assert.equal(lastRest.phase, 'long');
  assert.equal(lastRest.deadline, 1_000 + 9 * minute);

  const completed = [];
  const finished = settleTimer(started, 1_000 + 30 * minute, (phase) => completed.push(phase));
  assert.deepEqual(completed.map(({ phase }) => phase), ['focus', 'short', 'focus', 'short', 'focus', 'short', 'focus', 'long']);
  assert.deepEqual(completed.map(({ deadline }) => deadline), [1, 2, 3, 4, 5, 6, 7, 9].map((n) => 1_000 + n * minute));
  assert.equal(finished.completed, 4);
  assert.equal(finished.deadline, null);
  assert.equal(finished.remaining, 0);
  assert.equal(settleTimer(finished, 1_000 + 60 * minute, () => assert.fail('Duplicate completion')), finished);
});

test('custom cycles pause without advancing, resume with the same plan, and stop on request', () => {
  const durations = { ...legacyDurations, cycles: 1 };
  const started = changeTimer(newTimer(durations), durations, 'start', 1_000);
  const paused = changeTimer(started, durations, 'pause', 11_000);
  assert.equal(remainingTime(paused, 100_000), 50_000);
  assert.equal(settleTimer(paused, 100_000), paused);
  const resumed = changeTimer(paused, defaults, 'start', 100_000);
  assert.equal(resumed.deadline, 150_000);
  assert.equal(resumed.plan.cycles, 1);

  const finalBreak = settleTimer(resumed, resumed.deadline);
  assert.equal(finalBreak.phase, 'long');
  assert.equal(finalBreak.total, 2 * minute);
  const stopped = changeTimer(finalBreak, durations, 'reset', 170_000);
  assert.deepEqual(stopped, newTimer(durations));
  assert.equal(settleTimer(stopped, 400_000), stopped);
});

test('manual breaks and timers saved before cycles finish without starting a sequence', () => {
  const manual = changeTimer(newTimer(defaults, 'short'), defaults, 'start', 1_000);
  for (const timer of [manual, { phase: 'focus', total: minute, remaining: minute, deadline: minute, completed: 0 }]) {
    const finished = settleTimer(timer, timer.deadline);
    assert.equal(finished.phase, timer.phase);
    assert.equal(finished.deadline, null);
    assert.equal(finished.remaining, 0);
  }
});
