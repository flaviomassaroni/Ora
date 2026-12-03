# Ora

An English-language PWA with a local clock, Pomodoro sessions, tasks, notes, local music, and shared study rooms.

## Local setup

Ora requires Node.js 22.13 or later with the built-in `node:sqlite` module. There are no npm dependencies.

```sh
node server.mjs
```

Open [localhost:3000](http://localhost:3000). Install Ora from the Chrome or Chromium menu. After the first online visit, the clock and personal timer also work offline.

Run the test suite with `node --test`.

## Personal workspace

- **Endless** opens directly to the local clock with seconds. Choose **Pomodoro** in the bottom bar and press **Start** to run a full cycle. Focus blocks and short breaks alternate automatically, and the cycle stops after its final long break. Settings lets you change the Pomodoros per cycle (four by default) and each phase duration. **Pause** and **Resume** keep your place in the cycle. **Stop** ends it. Reopening the dashboard restores a running or paused cycle.
- **Focus mode** opens a black screen for 5 minutes or a custom duration up to 180 minutes. You can play local music during the session. The screen returns to the dashboard when time is up. Press Esc or tap twice to leave early.
- **Quotes** in Settings lets you choose a preset, save your own quote, or hide the dashboard quote. Quotes are saved in the current browser.
- **Account** supports registration and sign-in with a username and password. Sign in to the same account on the same server from multiple browsers to sync statistics. Offline sessions sync when your browser reconnects. You can import guest statistics collected on the current browser.
- **Statistics**, in the top-left workspace menu, shows sessions, focus minutes, and break minutes for today, the last 7 days, or the last 30 days.
- **Tasks** and **Notes** are saved in the current browser. The task list counts open tasks and shows completion progress. The notepad counts words and characters.
- **Music** plays audio files selected from your device. **Repeat when finished** loops either the track or the playlist. The files stay on your device. The selection lasts until you close or reload the page.

## Testing with two browsers

1. Open the top-left workspace menu, create a room, and open its invite link in another browser profile.
2. Join with a different name. Both participants should appear in the room.
3. Start the timer from the first profile. The second profile receives the new countdown on its next update, within 2.5 seconds. Try pausing and resuming it.

To test on the same local network, run `HOST=0.0.0.0 node server.mjs` and open Ora using the computer's LAN address on both devices. Invite links use the address you open Ora with. Installation and offline use outside localhost require HTTPS. Internet rooms require an instance both devices can reach.

## Implementation

- **Personal timer.** The browser saves preferences and the current Pomodoro countdown.
- **Study rooms.** Links let people join as guests. The host controls the shared Pomodoro timer. SQLite stores room state and participants. Clients use the server's deadline to keep countdowns in sync.
- **PWA.** A service worker caches the dashboard files. Accounts, syncing, invitations, and rooms use the online API.
- **Configuration.** Set `HOST`, `PORT`, or `ORA_DATABASE` to change the address, port, or database path. The default database is `data/ora.sqlite`. For a future deployment behind HTTPS, set `ORA_SECURE_COOKIES=1` for session cookies.
