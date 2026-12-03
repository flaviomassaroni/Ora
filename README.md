# Ora

Ora is a minimal, installable study dashboard with a clock, automatic Pomodoro cycles, and a black-screen focus mode. It runs locally on Node.js and stores server data in SQLite.

## Getting started

Install Node.js 22.13 or later. Ora uses built-in Node.js modules and has no npm dependencies.

```sh
git clone https://github.com/flaviomassaroni/ora.git
cd ora
node server.mjs
```

Open [localhost:3000](http://localhost:3000). Install Ora from the Chrome or Chromium menu if you want to open it as a standalone app. After the first online visit, the clock and personal timer also work offline.

## Features

- **Endless** shows the local time with seconds in the same dial as Pomodoro.
- **Pomodoro** alternates focus blocks and short breaks automatically, with a final long break. A cycle contains four Pomodoros by default. Change the count and phase durations in **Settings**. Pause and resume keep your place, and stop ends the cycle.
- **Focus mode** shows a black screen for 5 to 180 minutes with optional local music. The dashboard returns when time is up. Press **Esc** or tap twice to leave early.
- **Tasks, Notes, and Quotes** are saved in the current browser. Check off tasks, keep notes with a word count, and choose a preset quote, write your own, or hide it.
- **Music** plays audio files from your device. **Repeat when finished** loops a track or playlist. The selection lasts until you close or reload the page.
- **Accounts and statistics** sync session counts, focus minutes, and break minutes across browsers signed in to the same account. View today, the last 7 days, or the last 30 days. Offline sessions sync when your browser reconnects.

## Shared study rooms

Open **Menu** and select **Study rooms** to create or join a room. The host controls the Pomodoro cycle, and guests can join from a browser using an invite link. For sharing across networks, see [connect.md](connect.md) for the free Cloudflare Quick Tunnel setup and the full host and guest flow.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Address the server listens on |
| `PORT` | `3000` | HTTP port |
| `ORA_DATABASE` | `data/ora.sqlite` | SQLite database for accounts, synced statistics, and rooms |
| `ORA_SECURE_COOKIES` | Unset | Set to `1` to mark account session cookies Secure when serving Ora behind HTTPS |

## Tests

```sh
node --test
```
