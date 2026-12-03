import assert from 'node:assert/strict';
import test from 'node:test';
import { changeTimer, defaults, newTimer, remainingTime, settleTimer } from './public/timer.mjs';

test('pause and resume preserve remaining time; four completed focus blocks lead to a long break', () => {
  const durations = { ...defaults, focus: 1 };
  let timer = newTimer(durations);
  timer = changeTimer(timer, durations, 'start', 1_000);
  timer = changeTimer(timer, durations, 'pause', 11_000);
  assert.equal(remainingTime(timer, 21_000), 50_000);
  timer = changeTimer(timer, durations, 'start', 21_000);
  assert.equal(timer.deadline, 71_000);
  timer = settleTimer(timer, timer.deadline);
  assert.equal(timer.completed, 1);
  assert.equal(settleTimer(timer, 80_000), timer);
  assert.equal(changeTimer(timer, durations, 'next', 80_000).phase, 'short');

  for (let count = 1; count < 4; count += 1) {
    timer = changeTimer(timer, durations, 'focus', 90_000);
    timer = changeTimer(timer, durations, 'start', 90_000);
    timer = settleTimer(timer, timer.deadline);
  }
  assert.equal(timer.completed, 4);
  assert.equal(changeTimer(timer, durations, 'next', 150_000).phase, 'long');
});
