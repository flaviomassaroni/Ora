import { changeTimer, defaults, newTimer, phases, remainingTime, settleTimer, validDurations } from './timer.mjs';
import { dayKey, setupAccount } from './account-ui.mjs';
import { setupTools } from './tools-ui.mjs';
import { setupQuietFocus, setupQuotes } from './workspace-ui.mjs';

const element = (id) => document.getElementById(id);
const localKey = 'ora-personale';
const roomKey = 'ora-stanza';
const commandButtons = [...document.querySelectorAll('[data-command]')];
const startButton = element('start');
const settingsForm = element('settings-form');
const roomForm = element('room-form');
const roomSubmit = element('room-submit');
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const clockFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const secondsClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

let local = readLocal();
let personalMode = pomodoroInProgress(local.timer) ? 'pomodoro' : 'endless';
let membership = null;
let room = null;
let clockOffset = 0;
let connected = false;
let connectionFailed = false;
let timerBusy = false;
let roomBusy = false;
let pendingRefresh = null;
let formMode = 'create';
let audioContext;
let lastSharedDeadline = null;

function readStored(storage, key) {
  try {
    return JSON.parse(storage.getItem(key));
  } catch {
    return null;
  }
}

function writeStored(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function readLocal() {
  const saved = readStored(localStorage, localKey);
  if (validDurations(saved?.durations) && saved.timer && saved.days) {
    saved.durations.cycles ??= defaults.cycles;
    saved.timer.total ??= saved.durations[saved.timer.phase] * 60_000;
    return saved;
  }
  return { durations: { ...defaults }, timer: newTimer(defaults), days: {} };
}

function setText(node, value) {
  value = String(value);
  if (node.textContent !== value) node.textContent = value;
}

function notice(id, message = '') {
  const node = element(id);
  setText(node, message);
  node.hidden = !message;
}

function playChime() {
  if (element('quiet-screen').open || audioContext?.state !== 'running') return;
  const start = audioContext.currentTime;
  const tone = audioContext.createOscillator();
  const volume = audioContext.createGain();
  tone.frequency.value = 660;
  volume.gain.setValueAtTime(0.12, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.65);
  tone.connect(volume).connect(audioContext.destination);
  tone.start(start);
  tone.stop(start + 0.65);
}

function enableChime() {
  if (!window.AudioContext) return;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => {});
}

function settleLocal(now) {
  const previous = local.timer;
  if (previous.deadline === null || previous.deadline > now) return;
  const completed = [];
  local.timer = settleTimer(previous, now, (phase) => completed.push(phase));
  for (const phase of completed) account.record(phase, local.timerOwner);
  writeStored(localStorage, localKey, local);
  if (!membership) playChime();
}

function pomodoroInProgress(timer) {
  const current = settleTimer(timer, Date.now());
  return current.deadline !== null || (current.remaining > 0 && (current.plan || current.remaining < current.total));
}

function countdownText(seconds) {
  const padded = (number) => String(number).padStart(2, '0');
  return `${padded(Math.floor(seconds / 60))}:${padded(seconds % 60)}`;
}

function render() {
  const now = Date.now();
  settleLocal(now);
  setText(element('date'), dayFormat.format(now));
  setText(element('clock'), clockFormat.format(now));
  const stats = account.getDay(dayKey(now));
  setText(element('session-count'), stats?.sessions ?? 0);
  setText(element('minute-count'), stats?.minutes ?? 0);

  const endless = !membership && personalMode === 'endless';
  element('focus-card').classList.toggle('clock-only', endless);
  element('clock').hidden = endless;
  element('phases').inert = endless;
  element('timer-tray').inert = endless;
  element('timer').setAttribute('aria-label', endless ? 'Local time' : 'Time remaining');
  element('pomodoro-mode').setAttribute('aria-pressed', String(!endless));
  element('endless-mode').setAttribute('aria-pressed', String(endless));
  element('pomodoro-mode').disabled = Boolean(membership);
  element('endless-mode').disabled = Boolean(membership || local.timer.deadline !== null);
  if (endless) {
    element('timer-ring').style.setProperty('--progress', '0turn');
    setText(element('timer'), secondsClock.format(now));
    return;
  }

  const timerNow = room ? now + clockOffset : now;
  const active = room ? settleTimer(room.timer, timerNow) : local.timer;
  const left = remainingTime(active, timerNow);
  if (room?.timer.deadline && room.timer.deadline <= timerNow && lastSharedDeadline !== room.timer.deadline) {
    lastSharedDeadline = room.timer.deadline;
    playChime();
  }
  setText(element('timer'), countdownText(Math.ceil(left / 1000)));
  element('timer-ring').style.setProperty('--progress', `${1 - left / active.total}turn`);

  const running = Boolean(active.deadline && left > 0);
  const inCycle = Boolean(active.plan && left > 0);
  const cycleComplete = Boolean(active.plan && left === 0);
  const atStart = left === active.total && !inCycle;
  const cycleLabel = inCycle
    ? `Pomodoro ${active.phase === 'focus' ? active.completed + 1 : active.completed} of ${active.plan.cycles}`
    : '';
  let status = running ? 'Timer running' : left === 0 ? 'Time is up' : atStart ? 'Ready to start' : 'Paused';
  if (cycleComplete) status = 'Cycle complete';
  if (inCycle) status = running ? cycleLabel : `Paused · ${cycleLabel}`;
  setText(element('timer-status'), status);
  const canControl = !membership || Boolean(room?.host && connected);
  for (const button of commandButtons) {
    const phaseButton = Object.hasOwn(phases, button.dataset.command);
    button.disabled = !canControl || timerBusy || (phaseButton && (running || inCycle));
    if (phaseButton) button.setAttribute('aria-pressed', String(active.phase === button.dataset.command));
  }
  startButton.dataset.command = running ? 'pause' : left === 0 && !cycleComplete ? 'next' : 'start';
  setText(startButton, running ? 'Pause' : cycleComplete ? 'Start again' : left === 0 ? 'Continue' : atStart ? 'Start' : 'Resume');
}

function inviteUrl(id) {
  const url = new URL('/', location.origin);
  url.searchParams.set('room', id);
  return url.href;
}

function roomId(value) {
  try {
    const url = new URL(value.trim(), location.origin);
    const id = url.searchParams.get('room');
    if (url.origin === location.origin && /^[\w-]{24}$/.test(id ?? '')) return id;
  } catch {
    // The form shows the same message for malformed links.
  }
  return null;
}

async function request(path, { data, token } = {}) {
  const headers = {};
  if (data) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(path, {
      method: data ? 'POST' : 'GET',
      headers,
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    throw new Error('Could not connect. Try again.');
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function displayRoom() {
  element('room-entry').hidden = Boolean(membership);
  element('room-active').hidden = !membership;
  if (membership) {
    setText(element('room-title'), room?.title ?? 'Study room');
    let status = 'Connecting…';
    if (connectionFailed) status = 'Connection lost. Reconnecting…';
    if (room && connected) status = room.host ? 'You are hosting' : 'The host controls the timer';
    setText(element('room-status'), status);
    const people = (room?.people ?? []).map(({ name, host, self }) => {
      const row = document.createElement('li');
      const labels = [self ? 'you' : '', host ? 'host' : ''].filter(Boolean).join(', ');
      row.append(document.createTextNode(name));
      if (labels) {
        const role = document.createElement('small');
        role.textContent = ` · ${labels}`;
        row.append(role);
      }
      return row;
    });
    element('people').replaceChildren(...people);
  }
  render();
}

function applyRoom(data, started) {
  if (room && (data.revision < room.revision || data.serverTime < room.serverTime)) return;
  const previousDeadline = room?.timer.deadline;
  if (previousDeadline && previousDeadline <= data.serverTime && data.timer.deadline !== previousDeadline &&
      lastSharedDeadline !== previousDeadline) {
    lastSharedDeadline = previousDeadline;
    playChime();
  }
  room = data;
  clockOffset = data.serverTime - (started + Date.now()) / 2;
  connected = true;
  connectionFailed = false;
  displayRoom();
}

function enterRoom(id, token) {
  membership = { id, token };
  room = null;
  connected = false;
  connectionFailed = false;
  lastSharedDeadline = null;
  writeStored(sessionStorage, roomKey, membership);
  history.replaceState(null, '', inviteUrl(id));
  notice('room-notice');
  displayRoom();
}

function refreshRoom() {
  if (!membership || pendingRefresh) return pendingRefresh;
  const current = membership;
  const started = Date.now();
  pendingRefresh = request(`/api/rooms/${current.id}`, current).then((data) => {
    if (membership === current) applyRoom(data, started);
  }).catch((error) => {
    if (membership !== current) return;
    if ([401, 404].includes(error.status)) {
      exitRoom();
      notice('room-notice', error.message);
    } else {
      connected = false;
      connectionFailed = true;
      displayRoom();
    }
  }).finally(() => {
    pendingRefresh = null;
  });
  return pendingRefresh;
}

function exitRoom() {
  membership = null;
  room = null;
  connected = false;
  connectionFailed = false;
  history.replaceState(null, '', '/');
  element('invite-field').hidden = true;
  notice('room-notice');
  displayRoom();
}

async function runCommand(command) {
  if (!membership) {
    const now = Date.now();
    settleLocal(now);
    if (command === 'start' && (local.timer.remaining === 0 ||
        (!local.timer.plan && local.timer.remaining === local.timer.total))) {
      local.timerOwner = account.user();
    }
    local.timer = changeTimer(local.timer, local.durations, command, now);
    writeStored(localStorage, localKey, local);
    render();
    return;
  }
  if (!room?.host || timerBusy || !connected) return;
  const current = membership;
  const started = Date.now();
  timerBusy = true;
  notice('room-notice');
  render();
  try {
    const data = await request(`/api/rooms/${current.id}/timer`, {
      token: current.token,
      data: { command, revision: room.revision },
    });
    if (membership === current) applyRoom(data, started);
  } catch (error) {
    if (membership === current) {
      notice('room-notice', error.message);
      await refreshRoom();
    }
  } finally {
    timerBusy = false;
    render();
  }
}

for (const button of commandButtons) {
  button.addEventListener('click', () => {
    enableChime();
    void runCommand(button.dataset.command);
  });
}

element('pomodoro-mode').addEventListener('click', () => {
  if (membership) return;
  personalMode = 'pomodoro';
  render();
});

element('endless-mode').addEventListener('click', () => {
  if (local.timer.deadline !== null || membership) return;
  personalMode = 'endless';
  render();
});

element('settings-open').addEventListener('click', () => {
  for (const field of Object.keys(defaults)) settingsForm.elements[field].value = local.durations[field];
  element('settings').showModal();
});

settingsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const durations = Object.fromEntries([...new FormData(settingsForm)].map(([phase, value]) => [phase, Number(value)]));
  if (!validDurations(durations)) return;
  settleLocal(Date.now());
  const timer = local.timer;
  if (!timer.plan && timer.deadline === null && timer.remaining === timer.total) {
    local.timer = newTimer(durations, timer.phase, timer.completed);
  }
  local.durations = durations;
  writeStored(localStorage, localKey, local);
  element('settings').close();
  render();
});

function openRoomForm(mode, invite = '') {
  formMode = mode;
  const creating = mode === 'create';
  setText(element('room-dialog-title'), creating ? 'Create a room' : 'Join a room');
  setText(roomSubmit, creating ? 'Create room' : 'Join');
  element('title-label').hidden = !creating;
  element('link-label').hidden = creating;
  roomForm.elements.title.required = creating;
  roomForm.elements.link.required = !creating;
  roomForm.elements.link.value = invite;
  if (!roomForm.elements.name.value && account.user()) roomForm.elements.name.value = account.user();
  notice('dialog-notice');
  element('room-dialog').showModal();
  roomForm.elements.name.focus();
}

element('create-open').addEventListener('click', () => openRoomForm('create'));
element('join-open').addEventListener('click', () => openRoomForm('join'));

roomForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (roomBusy) return;
  enableChime();
  const input = Object.fromEntries(new FormData(roomForm));
  const creating = formMode === 'create';
  const id = creating ? null : roomId(input.link);
  if (!creating && !id) {
    notice('dialog-notice', 'Enter an Ora invite link.');
    return;
  }
  roomBusy = true;
  roomSubmit.disabled = true;
  notice('dialog-notice');
  try {
    const started = Date.now();
    const saved = readStored(sessionStorage, roomKey);
    let data;
    if (creating) {
      data = await request('/api/rooms', { data: { name: input.name, title: input.title, durations: local.durations } });
    } else if (saved?.id === id && saved.token) {
      try {
        data = await request(`/api/rooms/${id}`, { token: saved.token });
        data.token = saved.token;
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    }
    data ??= await request(`/api/rooms/${id}/join`, { data: { name: input.name } });
    const { token, ...snapshot } = data;
    enterRoom(snapshot.id, token);
    applyRoom(snapshot, started);
    element('room-dialog').close();
  } catch (error) {
    notice('dialog-notice', error.message);
  } finally {
    roomSubmit.disabled = false;
    roomBusy = false;
  }
});

element('copy-invite').addEventListener('click', async () => {
  if (!membership) return;
  const url = inviteUrl(membership.id);
  try {
    await navigator.clipboard.writeText(url);
    notice('room-notice', 'Invite link copied.');
  } catch {
    const input = element('invite-link');
    input.value = url;
    element('invite-field').hidden = false;
    input.focus();
    input.select();
  }
});

element('leave').addEventListener('click', async () => {
  if (!membership) return;
  const current = membership;
  exitRoom();
  await pendingRefresh;
  if (membership?.id === current.id) return;
  try {
    await request(`/api/rooms/${current.id}/leave`, { token: current.token, data: {} });
  } catch {
    // The server drops stale presence after one minute.
  }
});

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

const workspaceButton = element('workspace-open');
const workspaceMenu = element('workspace-menu');
workspaceButton.addEventListener('click', () => {
  if (workspaceMenu.open) return;
  workspaceMenu.showModal();
  // Apply the off-screen layout before starting the slide.
  workspaceMenu.getBoundingClientRect();
  workspaceMenu.classList.add('is-visible');
  workspaceButton.setAttribute('aria-expanded', 'true');
});

async function closeWorkspaceMenu() {
  if (!workspaceMenu.classList.contains('is-visible')) return;
  workspaceMenu.classList.remove('is-visible');
  const slide = workspaceMenu.getAnimations().find((animation) => animation.transitionProperty === 'transform');
  if (slide) await slide.finished.catch(() => {});
  workspaceMenu.close();
}

element('workspace-close').addEventListener('click', closeWorkspaceMenu);
workspaceMenu.addEventListener('cancel', (event) => {
  event.preventDefault();
  void closeWorkspaceMenu();
});
workspaceMenu.addEventListener('close', () => workspaceButton.setAttribute('aria-expanded', 'false'));
workspaceMenu.addEventListener('click', (event) => {
  if (event.target !== workspaceMenu) return;
  const { top, right, bottom, left } = workspaceMenu.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
    void closeWorkspaceMenu();
  }
});

window.addEventListener('storage', (event) => {
  if (event.key === localKey) {
    local = readLocal();
    render();
    account.drawStats();
  }
});

let installPrompt;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  element('install').hidden = false;
});
element('install').addEventListener('click', async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  element('install').hidden = true;
  await prompt.prompt();
});
window.addEventListener('appinstalled', () => { element('install').hidden = true; });

if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const localTools = {
  element, notice,
  read: (key) => readStored(localStorage, key),
  write: (key, value) => writeStored(localStorage, key, value),
};
const account = setupAccount({ ...localTools, request, guestDays: () => local.days, onChange: render });
const { loadTracks } = setupTools(localTools);
setupQuotes(localTools);
void account.restore();

const requestedRoom = roomId(location.href);
const savedRoom = readStored(sessionStorage, roomKey);
if (requestedRoom && savedRoom?.id === requestedRoom && savedRoom.token) {
  enterRoom(savedRoom.id, savedRoom.token);
  void refreshRoom();
} else if (requestedRoom) {
  openRoomForm('join', location.href);
}
setupQuietFocus({
  ...localTools, loadTracks,
  readSession: (key) => readStored(sessionStorage, key),
  writeSession: (key, value) => writeStored(sessionStorage, key, value),
});
render();
setInterval(render, 250);
setInterval(refreshRoom, 2500);
window.addEventListener('online', refreshRoom);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    render();
    void refreshRoom();
  }
});
