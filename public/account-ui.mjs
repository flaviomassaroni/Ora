const accountKey = 'ora-account';
const deviceKey = 'ora-device';
const profileKey = (user) => `ora-stats:${user}`;
const emptyDay = () => ({ sessions: 0, minutes: 0, breaks: 0 });

export function dayKey(timestamp) {
  const date = new Date(timestamp);
  const two = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function dayAt(days, key) {
  const legacy = key.split('-').map(Number).join('-');
  return { ...emptyDay(), ...(days[key] ?? days[legacy]) };
}

function addDays(first, second) {
  return {
    sessions: first.sessions + second.sessions,
    minutes: first.minutes + second.minutes,
    breaks: first.breaks + second.breaks,
  };
}

function fingerprint(day) {
  return [day.sessions, day.minutes, day.breaks].join('/');
}

export function setupAccount({ element, request, notice, read, write, guestDays, onChange }) {
  const form = element('account-form');
  const accountDialog = element('account-dialog');
  const statsDialog = element('stats-dialog');
  const logout = element('account-logout');
  const submit = element('account-submit');
  const importButton = element('stats-import');
  const periods = [...statsDialog.querySelectorAll('[data-period]')];
  const formatDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  let user = read(accountKey);
  let profile = readProfile(user);
  let period = 1;
  let registering = false;
  let syncing = false;
  let authBusy = false;
  let syncMessage = '';
  let browserId = read(deviceKey);

  function readProfile(owner) {
    return (owner && read(profileKey(owner))) ?? { days: {}, remote: {}, sent: {}, imported: false };
  }

  function deviceId() {
    browserId = read(deviceKey) ?? browserId;
    if (browserId) return browserId;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    browserId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    write(deviceKey, browserId);
    return browserId;
  }

  function getDay(key) {
    if (!user) return dayAt(guestDays(), key);
    return addDays(dayAt(profile.days, key), dayAt(profile.remote, key));
  }

  function drawAccount() {
    form.hidden = Boolean(user);
    element('account-profile').hidden = !user;
    element('account-user').textContent = user ?? '';
    element('account-open').textContent = user ?? 'Account';
    element('account-open').setAttribute('aria-label', user ? `Account for ${user}` : 'Account');
    element('sync-status').textContent = syncMessage;
    importButton.hidden = !user || profile.imported || !Object.keys(guestDays()).length;
    logout.disabled = authBusy;
    submit.disabled = authBusy;
  }

  function drawStats() {
    if (!statsDialog.open) return;
    const days = [];
    const today = new Date();
    for (let offset = period - 1; offset >= 0; offset--) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      days.push({ date, ...getDay(dayKey(date)) });
    }
    const totals = days.reduce(addDays, emptyDay());
    element('period-sessions').textContent = totals.sessions;
    element('period-focus').textContent = totals.minutes;
    element('period-breaks').textContent = totals.breaks;
    const chart = element('stats-trend');
    chart.hidden = period === 1;
    const peak = Math.max(1, ...days.map((day) => day.minutes));
    chart.replaceChildren(...days.map(({ date, minutes }) => {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = formatDay.format(date);
      const track = document.createElement('span');
      track.className = 'stat-track';
      const bar = document.createElement('i');
      bar.style.width = `${minutes / peak * 100}%`;
      track.append(bar);
      const value = document.createElement('span');
      value.textContent = `${minutes} min`;
      row.append(label, track, value);
      return row;
    }));
    element('stats-source').textContent = user
      ? `Account ${user} · ${syncMessage || 'Syncing…'}`
      : 'Statistics from this browser';
  }

  function changed() {
    drawAccount();
    drawStats();
    onChange();
  }

  function setUser(next) {
    if (next === user) return;
    user = next;
    profile = readProfile(user);
    syncMessage = '';
    write(accountKey, user);
    changed();
  }

  async function restore() {
    if (authBusy) return;
    const before = user;
    try {
      const result = await request('/api/account');
      if (!authBusy && user === before) setUser(result.user);
    } catch {
      syncMessage = 'Sync will resume when you reconnect';
      changed();
    }
    void sync();
  }

  async function sync() {
    if (!user || syncing || authBusy) return;
    const owner = user;
    syncing = true;
    try {
      while (user === owner && !authBusy) {
        const saved = readProfile(owner);
        const batch = Object.entries(saved.days)
          .filter(([key, day]) => saved.sent[key] !== fingerprint(day)).slice(0, 30);
        const days = batch.map(([day, value]) => ({
          day, sessions: value.sessions, minutes: value.minutes, breaks: value.breaks,
        }));
        const result = await request('/api/account/stats', { data: { user: owner, device: deviceId(), days } });
        const latest = readProfile(owner);
        latest.remote = result.days;
        for (const [day, value] of batch) latest.sent[day] = fingerprint(value);
        const persisted = write(profileKey(owner), latest);
        if (user === owner) {
          profile = latest;
          syncMessage = 'Statistics synced';
          changed();
        }
        if (!persisted || batch.length < 30) break;
      }
    } catch (error) {
      if (user === owner) {
        if (error.status === 401) {
          try {
            const result = await request('/api/account');
            if (user === owner && !authBusy) setUser(result.user);
          } catch {
            // Keep the cached profile when the server cannot be reached.
          }
        }
        if (user === owner) {
          syncMessage = error.status === 401 ? error.message : 'Sync will resume when you reconnect';
          changed();
        }
      }
    } finally {
      syncing = false;
    }
  }

  function record({ deadline, phase, total }, owner) {
    const day = dayKey(deadline);
    const minutes = Math.floor(total / 60_000);
    const increment = phase === 'focus' ? { sessions: 1, minutes, breaks: 0 } : { sessions: 0, minutes: 0, breaks: minutes };
    const saved = owner ? readProfile(owner) : null;
    const days = saved?.days ?? guestDays();
    const previous = dayAt(days, day);
    if (previous.lastEnd === deadline) return;
    days[day] = { ...addDays(previous, increment), lastEnd: deadline };
    if (owner) {
      write(profileKey(owner), saved);
      if (owner === user) profile = saved;
    }
    drawStats();
    if (owner && owner === user) void sync();
  }

  element('account-open').addEventListener('click', () => {
    notice('account-notice');
    drawAccount();
    accountDialog.showModal();
    void restore();
  });

  element('account-mode').addEventListener('click', () => {
    registering = !registering;
    submit.textContent = registering ? 'Create account' : 'Sign in';
    element('account-mode').textContent = registering ? 'I already have an account' : 'Create an account';
    form.elements.password.autocomplete = registering ? 'new-password' : 'current-password';
    notice('account-notice');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (authBusy) return;
    authBusy = true;
    drawAccount();
    notice('account-notice');
    try {
      const input = Object.fromEntries(new FormData(form));
      const result = await request(`/api/account/${registering ? 'register' : 'login'}`, { data: input });
      form.reset();
      setUser(result.user);
    } catch (error) {
      notice('account-notice', error.message);
    } finally {
      authBusy = false;
      registering = false;
      submit.textContent = 'Sign in';
      element('account-mode').textContent = 'Create an account';
      form.elements.password.autocomplete = 'current-password';
      drawAccount();
      void sync();
    }
  });

  logout.addEventListener('click', async () => {
    if (authBusy) return;
    authBusy = true;
    drawAccount();
    notice('account-notice');
    try {
      await request('/api/account/logout', { data: {} });
      setUser(null);
    } catch (error) {
      notice('account-notice', error.message);
    } finally {
      authBusy = false;
      drawAccount();
    }
  });

  importButton.addEventListener('click', () => {
    if (!user) return;
    const saved = readProfile(user);
    if (saved.imported) return;
    for (const [key, stats] of Object.entries(guestDays())) {
      const day = key.split('-').map((part, index) => index ? part.padStart(2, '0') : part).join('-');
      const previous = dayAt(saved.days, day);
      saved.days[day] = { ...addDays(previous, { ...emptyDay(), ...stats }), lastEnd: previous.lastEnd };
    }
    saved.imported = true;
    write(profileKey(user), saved);
    profile = saved;
    changed();
    void sync();
  });

  element('stats-open').addEventListener('click', () => {
    statsDialog.showModal();
    drawStats();
    void sync();
  });

  for (const button of periods) {
    button.addEventListener('click', () => {
      period = Number(button.dataset.period);
      for (const option of periods) option.setAttribute('aria-pressed', String(option === button));
      drawStats();
    });
  }

  window.addEventListener('storage', (event) => {
    if (event.key === accountKey) void restore();
    if (event.key === deviceKey) browserId = read(deviceKey);
    if (user && event.key === profileKey(user)) {
      profile = readProfile(user);
      changed();
    }
  });
  window.addEventListener('online', restore);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void restore(); });
  setInterval(sync, 30_000);

  return { user: () => user, getDay, record, restore, drawStats };
}
