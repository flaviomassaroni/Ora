export function setupQuotes({ element, read, write, notice }) {
  const key = 'ora-quote';
  const form = element('quote-form');
  const choice = element('quote-choice');
  const custom = element('custom-quote');
  const output = element('dashboard-quote');

  function updateField() {
    const editingCustom = choice.value === 'custom';
    element('custom-quote-field').hidden = !editingCustom;
    custom.required = editingCustom;
  }

  function showQuote() {
    const saved = read(key);
    const option = [...choice.options].find(({ value }) => value === saved?.choice) ?? choice.options[0];
    const text = option.value === 'custom' ? saved?.custom : option.value === 'off' ? '' : option.textContent;
    output.hidden = !text;
    output.textContent = text ?? '';
  }

  element('settings-open').addEventListener('click', () => {
    const saved = read(key);
    choice.value = saved?.choice ?? '0';
    if (!choice.value) choice.value = '0';
    custom.value = saved?.custom ?? '';
    notice('quote-notice');
    updateField();
  });
  choice.addEventListener('change', updateField);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = custom.value.trim();
    if (choice.value === 'custom' && !text) {
      notice('quote-notice', 'Enter a quote.');
      custom.focus();
      return;
    }
    if (!write(key, { choice: choice.value, custom: text })) {
      notice('quote-notice', 'Could not save your quote.');
      return;
    }
    showQuote();
    element('settings').close();
  });
  window.addEventListener('storage', (event) => { if (event.key === key) showQuote(); });
  showQuote();
}

export function setupQuietFocus({ element, read, write, readSession, writeSession, loadTracks }) {
  const sessionKey = 'ora-quiet-focus';
  const durationKey = 'ora-quiet-duration';
  const setup = element('quiet-setup');
  const form = element('quiet-form');
  const screen = element('quiet-screen');
  const audio = element('audio');
  const music = element('quiet-music');
  const audioOptions = element('quiet-audio');
  const theme = document.querySelector('meta[name="theme-color"]');
  const dashboardTheme = theme.content;

  let deadline = 0;
  let timeout;
  let lastTap = 0;
  let sawFullscreen = false;
  let ownsFullscreen = false;
  let wasPlaying;

  function finish() {
    if (!screen.open) return;
    clearTimeout(timeout);
    writeSession(sessionKey, null);
    screen.close();
    theme.content = dashboardTheme;
    if (ownsFullscreen && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (wasPlaying === true && audio.paused) void audio.play().catch(() => {});
    if (wasPlaying === false && !audio.paused) audio.pause();
    ownsFullscreen = false;
    wasPlaying = undefined;
    element('quiet-open').focus();
  }

  function checkDeadline() {
    clearTimeout(timeout);
    const remaining = deadline - Date.now();
    if (remaining <= 0) finish();
    else timeout = setTimeout(checkDeadline, remaining);
  }

  function showScreen(endsAt, fullscreen) {
    deadline = endsAt;
    lastTap = 0;
    sawFullscreen = Boolean(document.fullscreenElement);
    theme.content = '#000000';
    screen.showModal();
    if (fullscreen && document.fullscreenEnabled && !sawFullscreen) {
      void document.documentElement.requestFullscreen().then(() => {
        if (screen.open) ownsFullscreen = true;
        else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      }).catch(() => {});
    }
    checkDeadline();
  }

  element('quiet-open').addEventListener('click', () => {
    form.elements.duration.value = read(durationKey) ?? 5;
    music.disabled = !audio.getAttribute('src');
    music.checked = !audio.paused;
    audioOptions.open = music.checked;
    setup.showModal();
  });

  element('quiet-files').addEventListener('change', (event) => {
    if (!loadTracks([...event.target.files], false)) return;
    music.disabled = false;
    music.checked = true;
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const minutes = form.elements.duration.valueAsNumber;
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 180) return;
    const endsAt = Date.now() + minutes * 60_000;
    write(durationKey, minutes);
    writeSession(sessionKey, endsAt);
    wasPlaying = !audio.paused;
    if (music.checked) void audio.play().catch(() => {});
    else audio.pause();
    setup.close();
    showScreen(endsAt, true);
  });

  screen.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish();
  });
  const exit = element('quiet-exit');
  exit.addEventListener('pointerup', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const now = performance.now();
    if (lastTap && now - lastTap < 450) finish();
    else lastTap = now;
  });
  exit.addEventListener('click', (event) => { if (event.detail === 0) finish(); });
  document.addEventListener('fullscreenchange', () => {
    if (!screen.open) return;
    if (document.fullscreenElement) sawFullscreen = true;
    else if (sawFullscreen) finish();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && screen.open) checkDeadline(); });

  const previousDeadline = readSession(sessionKey);
  if (Number.isFinite(previousDeadline) && previousDeadline > Date.now()) showScreen(previousDeadline, false);
  else if (previousDeadline) writeSession(sessionKey, null);
}
