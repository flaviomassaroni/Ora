export function setupTools({ element, read, write, notice }) {
  const tasksKey = 'ora-tasks';
  const notesKey = 'ora-notes';
  const taskForm = element('task-form');
  const list = element('task-list');
  const editor = element('notes');
  const audio = element('audio');
  const trackSelect = element('music-tracks');
  const loop = element('music-loop');
  let tasks = read(tasksKey) ?? [];
  let tracks = [];
  let currentTrack = 0;
  let sourceUrl;

  function updateProgress() {
    const done = tasks.filter((task) => task.done).length;
    const counter = element('task-count');
    counter.textContent = tasks.length - done;
    counter.hidden = !tasks.length || done === tasks.length;
    element('task-summary').textContent = `${done} of ${tasks.length} completed`;
    element('task-progress').hidden = !tasks.length;
    element('task-meter').max = tasks.length || 1;
    element('task-meter').value = done;
  }

  function saveTasks() {
    write(tasksKey, tasks);
    updateProgress();
  }

  function renderTasks() {
    list.replaceChildren(...tasks.map((task) => {
      const row = document.createElement('li');
      row.classList.toggle('task-done', task.done);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = task.done;
      box.setAttribute('aria-label', `Mark ${task.label} as complete`);
      box.addEventListener('change', () => {
        task.done = box.checked;
        row.classList.toggle('task-done', task.done);
        saveTasks();
      });
      const field = document.createElement('input');
      field.value = task.label;
      field.maxLength = 120;
      field.setAttribute('aria-label', 'Task name');
      field.addEventListener('change', () => {
        const title = field.value.trim();
        if (title) task.label = title;
        field.value = task.label;
        box.setAttribute('aria-label', `Mark ${task.label} as complete`);
        saveTasks();
      });
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') field.blur();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'close-button';
      remove.setAttribute('aria-label', `Delete ${task.label}`);
      remove.textContent = '×';
      field.addEventListener('change', () => remove.setAttribute('aria-label', `Delete ${task.label}`));
      remove.addEventListener('click', () => {
        tasks = tasks.filter((item) => item !== task);
        row.remove();
        saveTasks();
        taskForm.elements.label.focus();
      });
      row.append(box, field, remove);
      return row;
    }));
    updateProgress();
  }

  taskForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const field = taskForm.elements.label;
    const label = field.value.trim();
    if (!label) return;
    tasks.push({ label, done: false });
    saveTasks();
    renderTasks();
    field.value = '';
    field.focus();
  });

  function noteCount() {
    const words = editor.value.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    const characters = [...editor.value].length;
    element('note-count').textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${characters} ${characters === 1 ? 'character' : 'characters'}`;
  }

  editor.value = read(notesKey) ?? '';
  editor.addEventListener('input', () => {
    const saved = write(notesKey, editor.value);
    element('note-save-status').textContent = saved ? 'Saved in this browser' : 'Could not save your notes';
    noteCount();
  });

  function applyLoop() {
    audio.loop = loop.checked && tracks.length === 1;
  }

  function loadTrack(index, autoplay) {
    currentTrack = index;
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    sourceUrl = URL.createObjectURL(tracks[index]);
    audio.src = sourceUrl;
    trackSelect.value = String(index);
    applyLoop();
    notice('music-notice');
    if (autoplay) {
      void audio.play().catch(() => notice('music-notice', 'Press Play to start the track.'));
    }
  }

  function loadTracks(files, autoplay) {
    if (!files.length) return false;
    tracks = files;
    trackSelect.replaceChildren(...tracks.map((file, index) => new Option(file.name, index)));
    element('music-player').hidden = false;
    loadTrack(0, autoplay);
    return true;
  }
  element('music-files').addEventListener('change', (event) => {
    loadTracks([...event.target.files], true);
  });
  trackSelect.addEventListener('change', () => loadTrack(Number(trackSelect.value), !audio.paused));
  loop.addEventListener('change', applyLoop);
  audio.addEventListener('ended', () => {
    if (currentTrack + 1 < tracks.length) loadTrack(currentTrack + 1, true);
    else if (loop.checked) loadTrack(0, true);
  });
  audio.addEventListener('error', () => notice('music-notice', 'Your browser cannot play this file.'));

  const fullscreen = element('fullscreen');
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // The browser may refuse fullscreen in embedded previews.
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const enabled = Boolean(document.fullscreenElement);
    fullscreen.setAttribute('aria-pressed', String(enabled));
    fullscreen.setAttribute('aria-label', enabled ? 'Exit full screen' : 'Full screen');
  });

  window.addEventListener('storage', (event) => {
    if (event.key === tasksKey) {
      tasks = read(tasksKey) ?? [];
      renderTasks();
    }
    if (event.key === notesKey && document.activeElement !== editor) {
      editor.value = read(notesKey) ?? '';
      noteCount();
    }
  });

  renderTasks();
  noteCount();
  return { loadTracks };
}
