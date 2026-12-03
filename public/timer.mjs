export const phases = { focus: 'Focus', short: 'Short break', long: 'Long break' };
export const defaults = { focus: 25, short: 5, long: 15, cycles: 4 };

export function validDurations(durations) {
  return durations && Object.keys(phases).every((phase) =>
    Number.isInteger(durations[phase]) && durations[phase] >= 1 && durations[phase] <= 180
  ) && (durations.cycles === undefined ||
    (Number.isInteger(durations.cycles) && durations.cycles >= 1 && durations.cycles <= 100));
}

export function newTimer(durations, phase = 'focus', completed = 0) {
  const total = durations[phase] * 60_000;
  return { phase, total, remaining: total, deadline: null, completed, plan: null };
}

export function remainingTime(timer, now) {
  return Math.max(0, timer.deadline === null ? timer.remaining : timer.deadline - now);
}

function nextInPlan(timer, at) {
  const completed = timer.completed + Number(timer.phase === 'focus');
  if (!timer.plan || timer.phase === 'long') {
    return { ...timer, remaining: 0, deadline: null, completed };
  }
  const phase = timer.phase === 'focus' ? (completed >= timer.plan.cycles ? 'long' : 'short') : 'focus';
  const next = newTimer(timer.plan, phase, completed);
  return { ...next, plan: timer.plan, deadline: at + next.total };
}

export function settleTimer(timer, now, onComplete) {
  while (timer.deadline !== null && timer.deadline <= now) {
    onComplete?.(timer);
    timer = nextInPlan(timer, timer.deadline);
  }
  return timer;
}

export function changeTimer(timer, durations, command, now) {
  timer = settleTimer(timer, now);
  switch (command) {
    case 'start': {
      if (timer.deadline !== null) return timer;
      const ready = timer.remaining ? timer : newTimer(durations, timer.plan ? 'focus' : timer.phase);
      const deadline = now + ready.remaining;
      if (ready.plan || ready.phase !== 'focus') return { ...ready, deadline };
      const plan = {
        focus: durations.focus, short: durations.short, long: durations.long,
        cycles: durations.cycles ?? defaults.cycles,
      };
      return { ...ready, deadline, plan, completed: 0 };
    }
    case 'pause':
      if (timer.deadline === null) return timer;
      return { ...timer, remaining: remainingTime(timer, now), deadline: null };
    case 'reset':
      return newTimer(durations);
    case 'next': {
      if (timer.plan && timer.remaining > 0) {
        const next = nextInPlan(timer, now);
        return timer.deadline === null ? { ...next, deadline: null } : next;
      }
      const next = timer.phase === 'focus' ? 'short' : 'focus';
      return newTimer(durations, next);
    }
    default:
      if (!Object.hasOwn(phases, command)) throw new Error('Invalid command.');
      return newTimer(durations, command);
  }
}
