export const phases = { focus: 'Focus', short: 'Short break', long: 'Long break' };
export const defaults = { focus: 25, short: 5, long: 15 };

export function validDurations(durations) {
  return durations && Object.keys(phases).every((phase) =>
    Number.isInteger(durations[phase]) && durations[phase] >= 1 && durations[phase] <= 180
  );
}

export function newTimer(durations, phase = 'focus', completed = 0) {
  const total = durations[phase] * 60_000;
  return { phase, total, remaining: total, deadline: null, completed };
}

export function remainingTime(timer, now) {
  return Math.max(0, timer.deadline === null ? timer.remaining : timer.deadline - now);
}

export function settleTimer(timer, now) {
  if (timer.deadline === null || timer.deadline > now) return timer;
  return {
    ...timer,
    remaining: 0,
    deadline: null,
    completed: timer.completed + Number(timer.phase === 'focus'),
  };
}

export function changeTimer(timer, durations, command, now) {
  timer = settleTimer(timer, now);
  switch (command) {
    case 'start': {
      if (timer.deadline !== null) return timer;
      const ready = timer.remaining ? timer : newTimer(durations, timer.phase, timer.completed);
      return { ...ready, deadline: now + ready.remaining };
    }
    case 'pause':
      if (timer.deadline === null) return timer;
      return { ...timer, remaining: remainingTime(timer, now), deadline: null };
    case 'reset':
      return newTimer(durations, timer.phase, timer.completed);
    case 'next': {
      const longBreak = timer.completed > 0 && timer.completed % 4 === 0;
      const next = timer.phase === 'focus' ? (longBreak ? 'long' : 'short') : 'focus';
      return newTimer(durations, next, timer.completed);
    }
    default:
      if (!Object.hasOwn(phases, command)) throw new Error('Invalid command.');
      return newTimer(durations, command, timer.completed);
  }
}
