# AwakeN

A habit tracker and calendar for my desktop.

The idea started with the System from Solo Leveling: daily quests, streaks, something that keeps
you honest. This first version leaves out the levels and ranks. Right now I just want something
plain that I'll actually open every day:

- **Habits**: tick them off, keep a streak going, look back over the year. A habit can have a
  reminder time, and the app shows a desktop notification if it isn't done yet.
- **Calendar**: events and dated to-dos that sync with Google Calendar, so event reminders reach
  my phone through Google's own notifications.

Everything is stored locally in SQLite. There's no account and no server.

## Where it's at

Early. I’m building it in phases. The first seven are done; Phase 8 (polish and the Windows installer) is under way.

- [x] **1. Foundation**: Electron + React + TypeScript, the SQLite schema, and IPC between the
      window and the database
- [x] **2. Core logic**: when habits are due, streaks, repeating events
- [x] **3. Habits screen**, in four steps:
  - [x] 3a. Database and IPC: habit colour, reminder time and start day; completing, undoing
        and backfilling days; every request checked in the main process
  - [x] 3b. App layout and the Today view, the New/Edit habit dialog, theme settings
  - [x] 3c. Month and Year views: a habit × day grid with monthly rates, and a heatmap for
        all habits plus one per habit
  - [x] 3d. Habit reminders as desktop notifications, once per habit per day, while the app
        is open
- [x] **4. Calendar (local only)**, in three steps:
  - [x] 4a. Database and IPC for events and tasks, repeats stored as Google-style RRULE text,
        per-day ticks for repeating tasks
  - [x] 4b. Week and Day views and the event dialog
  - [x] 4c. Month view, keyboard shortcuts, sample data for development, empty state
- [x] **5. Google sign-in**: connect and disconnect in Settings, the sign-in kept encrypted on
      this computer, a clear "sign-in expired" state with Reconnect. No events are synced yet.
- [x] **6. Push events to Google Calendar**: new, changed and deleted events and tasks go to my
      primary calendar with their reminders; works offline and catches up later
- [x] **7. Pull changes back from Google**, in three steps:
  - [x] 7a. Pull from my primary calendar (incremental, with a full re-sync when Google asks),
        conflicts settled by the newer change with a note, invitations read-only, and a guard
        against switching Google accounts
  - [x] 7b. One-day changes to repeating events
  - [x] 7c. Task ticks synced, sync details in Settings
- [ ] **8. Polish and installers**, in four steps:
  - [x] 8a. Speed (numbers [below](#speed))
  - [x] 8b. Empty states, error messages, JSON export, keyboard shortcuts
  - [x] 8c. Tray icon, launch at login, reminder sound
  - [ ] 8d. Windows installer (built, being tried out)

The final look is in too (24 December 2026), across every screen.

If you run it now, it opens on **Core**: a hexagon with six parts (Gym, Mind, Studies, Coding, AI
and Career). Each fills with dust up to how much of it you've done this week, month or year. Click a
part and its habits are projected above the hexagon, where you can tick them off, add one, or move
to the next part with the arrows. The middle opens **Stats**, with charts for the same period.
Habits made before the hexagon show up under "Sort them" at the bottom.

`Ctrl+K` searches habits, events, pages and colour profiles. `1` to `5` open the pages, and `?` lists
every shortcut.

The Habits page has three tabs:

- **Today**: tick habits off, backfill the last 7 days, see current and best streaks.
- **Month**: every habit against every day of the month; click a past day to toggle it.
- **Year**: a heatmap for all habits together and one per habit, with % done, days done and
  best streak.

The **Calendar** page has Day, Week and Month views. Click an empty slot (or the all-day row) to
add an event there, click an item to edit or delete it. In Month, click a date (or use the arrow
keys and Enter) to open that day. Tasks get a tick box. Repeats can be every
day, every week or every weekday; a repeat set somewhere else (say, monthly in Google Calendar)
is shown on every date it falls on and kept as it is when you edit the event. Reminders are sent to Google Calendar with the event,
and Google notifies my phone.

Keyboard shortcuts on the Calendar page: `T` today, `J`/`K` (or ←/→) next and previous, `D` `W`
`M` to switch views, `N` for a new event. They're ignored while you're typing or a dialog is open.

If a habit has a reminder time and isn't done by then, a desktop notification shows up
(within the hour, once a day). Clicking it opens Today. It only works while AwakeN is running.
It plays the normal Windows sound, which Settings can turn off. If Windows couldn't show it, AwakeN tries
again every 5 minutes within that hour. If nothing pops up, check Do not disturb in Windows Settings.

Settings has the theme (system, light, dark), which day the week starts on, and a switch for
reminder notifications. It also has colour profiles: pick five colours (or paste a Coolors link),
save them under a name and switch any time. The moving background, the dust and the frosted glass
can each be turned off.

Settings also has a **Google Calendar** section. **Connect Google Calendar** opens Google's
sign-in page in your normal browser; once you allow access, the tab says you can close it and
Settings shows the connected account and how syncing is going: when changes were last sent and last
fetched, what's waiting, and what needs a look, with **Sync now**. **Disconnect** revokes AwakeN's access with Google and
forgets the sign-in. Your events in AwakeN stay as they are. If Google stops accepting the
sign-in (you removed access, or the Google project is in Testing mode, where sign-ins expire
after about 7 days), Settings says "Google sign-in expired" and offers **Reconnect**.

### Syncing with Google Calendar

While Google is connected, AwakeN and your **primary** Google calendar stay in step both ways:
every event and task you create, edit or delete in AwakeN is sent to Google, and changes made in
Google (on your phone, say) come back.

- **What's sent**: title, description, start and end (timed events in the Asia/Kolkata time zone,
  all-day events as dates), the repeat rule (including a custom one set in Google), and each
  reminder as a popup notification instead of the calendar's default reminders (Google allows 5).
  Tasks become normal Google events with a hidden `awakenKind = task` tag.
- **Ticks**: Google events have no "done", so a ticked task has `✓ ` in front of its title in Google.
  Adding or removing the ✓ there ticks or unticks it in AwakeN. For a repeating task only that day
  gets it, and ticks stay when the whole series is renamed or moved. A task with a repeat AwakeN
  can't show keeps its tick in AwakeN only.
- **When**: a moment after each change, when the app starts, and every 2 minutes.
- **Status**: the Calendar toolbar says "Synced 2 min ago", "3 changes waiting" or
  "1 event failed to sync". Click the last one for the list of failed events, each with the
  reason and a **Retry** button. Failed events also show a small warning triangle in every view.
- **Offline**: everything keeps working. Changes wait and go up once the internet is back (it
  retries after 15 s, 30 s, 1 min, then every 2 min).
- **Safe by default**: AwakeN only changes or deletes a Google event if it's still the version
  AwakeN last saw there. A delete is kept in AwakeN's database until Google confirms it.

**Coming back from Google** (Phase 7a):

- **When**: at start-up, every 10 minutes, when the computer wakes, and with **Sync now** next to
  the toolbar status. Each sync fetches Google's changes first, then sends AwakeN's.
- **What**: the first sync fetches everything from a year ago onward; after that only what
  changed (Google's sync token). If Google says the token has expired, AwakeN does a full sync
  again. Nothing in AwakeN is wiped for that; events are updated in place.
- **New, changed, deleted**: new Google events appear in AwakeN, changes replace AwakeN's copy,
  and events deleted in Google are deleted here (kept in the database, as with any delete).
  Google's default reminders show as **Google default** in the event dialog, and AwakeN tasks
  come back as tasks.
- **Invitations** (events someone else organizes, and Google's special events such as birthdays)
  are shown read-only: change them or reply in Google Calendar. AwakeN never sends them back.
- **Changed in both places**: the newer change wins (Google's last-changed time against yours).
  The other version isn't lost silently: the event keeps a short note saying what was overwritten,
  the toolbar shows "1 sync conflict", and the list has a **Dismiss** button for each note.
  Edited here but deleted in Google: it's never dropped. It's marked failed, and **Retry** puts it
  back in Google (or delete it in AwakeN).
- **One-day changes to repeating events** (Phase 7b) sync both ways. Opening a repeating item asks
  **This day only** or **Every repeat**; editing and deleting follow the answer. A new title,
  description or reminders for every repeat leaves changed days alone, and a day keeps its own. A new
  date, time or repeat puts changed and deleted days back to normal, here and in Google, after a
  warning that says how many. If Google's repeat no longer has a day you changed here, your change is
  kept and marked failed.
- **Repeats AwakeN can't show** (a few rare rules from other apps): only the first date appears, and
  the event says so.
- **Updating to 7b**: the first start saves a copy of the database next to it, as
  `awaken-backup-before-7b.db`, and the next sync is a full one.
- **A different Google account**: if you connect an account other than the one your events are
  linked to, syncing pauses and AwakeN asks: **Unlink all events** (they stay in AwakeN, local
  only, nothing changes in either Google account; then the usual upload offer) or **Cancel**
  (disconnects the new account).
- **Connecting with events already in AwakeN**: it asks once, "Upload N existing events to
  Google Calendar?" With **Not now** they stay on this computer; Settings has an **Upload to
  Google** button for later. Nothing syncs while Google isn't connected.
- If the sign-in expires, syncing pauses ("Needs reconnect" in the toolbar) and changes wait
  until you reconnect.

## Installing it (Windows)

Run `AwakeN-Setup-1.0.0.exe`. It installs for your Windows user only, needs no administrator rights, adds
AwakeN to the Start menu and opens it.

**"Windows protected your PC"**: Windows shows this because the installer isn't signed. A signing
certificate costs money, and this is a personal project. It means Windows doesn't know who made the file, not
that it found something wrong. If you got it from this repository, click **More info**, then **Run anyway**.
If you'd rather not, you can build it yourself (below).

- **Updating**: run the newer installer. If AwakeN is in the tray, it's asked to quit first, and opens again
  afterwards.
- **Your data** is in `%APPDATA%\awaken`, apart from the app. Updating and uninstalling leave it there;
  delete that folder yourself if you want it gone. Uninstalling also removes AwakeN from Windows startup.
- **The first time** the installed app opens a database that already exists, it saves a copy next to it as
  `awaken-backup-before-install.db`.
- **Google sync** isn't set up in the installer, because it needs your own Google keys. Everything else works
  without it. To add them, follow [Google sign-in setup](#google-sign-in-setup), save the file as
  `%APPDATA%\awaken\.env`, then quit AwakeN from the tray and open it again.

## Running it from the code

You need Node 20 or newer (I'm on 24).

```bash
npm install
npm run dev
```

The development version (`npm run dev` and `npm run preview`) is called **AwakeN Dev** in its title and tray.
It keeps its own data in `%APPDATA%\awaken-dev`, so it can run next to the installed app and can't touch your
real habits. Leave Google disconnected there unless you're testing sync: it would use your real calendar.
Windows lists its notifications under "Electron".

In development, Settings has an **Add sample data** button. It fills an *empty* database with
four habits (about four months of ticks) and a week of events and tasks, and refuses if any
habit or event already exists. It isn't in packaged builds.

### Google sign-in setup

Google sign-in needs your own OAuth client from Google Cloud Console (a **Desktop app** client,
with the Google Calendar API enabled and yourself added as a test user). Copy `.env.example` to
`.env` and fill in the two values:

```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

`.env` is git-ignored. Restart `npm run dev` after changing it. Without it, Settings says sign-in
isn't set up and everything else works as normal.

How it works: AwakeN opens the sign-in page with PKCE (S256) and a random `state`, and waits for
Google's reply on a one-off server at `http://127.0.0.1:<random port>`. That server stops after
one reply, after 5 minutes, or when you press Cancel. It asks for `openid` and `email` (only to
show which account is connected) and `calendar.events`, nothing else. The refresh token is
encrypted with Electron's `safeStorage` (Windows DPAPI) in `google-account.bin` next to the
database, never in SQLite or the window. The access token is kept in memory only. In
development, Settings also has a **Test connection** button that reads your next event.

Other scripts:

```bash
npm test           # vitest
npm run typecheck  # tsc on main, renderer and core
npm run build      # production build into out/
npm run check:native  # confirms better-sqlite3 loads in both Node and Electron
npm run dist       # builds the installer into release/, then checks what's inside it
npm run check:package  # only the check: no .env, Google keys, databases or personal data
```

There's no rebuild step for `better-sqlite3`. It's a Node-API module and ships prebuilt
binaries, so the same file works in plain Node (the tests) and in Electron (the app). The
project `.npmrc` sets `ignore-scripts=true`, because otherwise npm tries to compile
`better-sqlite3` with node-gyp on a fresh install, which needs Visual Studio on Windows. Electron
downloads its own binary the first time it runs. If a future upgrade breaks this,
`npm run check:native` will say which runtime failed.

The installed app's database is `%APPDATA%\awaken\awaken.db`; the development one is in `awaken-dev`.
Settings shows the exact place and opens the folder.

**In the tray:** closing the window leaves AwakeN running as a hexagon in the tray, so reminders and sync
keep going. Click it to open the window; right-click for Open AwakeN, Sync now and Quit. Settings can make
closing quit instead. Only one copy of each version runs at a time. Starting with
Windows is off until you switch it on, and only works in the installed app.

**Export as JSON** in Settings saves habits (archived ones too), ticks, calendar items and settings to
one file. Deleted things, the Google account and its sync details are left out. There's no import yet.

## Speed

Phase 8a, measured on 25 December 2026 on my own laptop: production builds, a test database with 12
habits, 2,252 ticks and 208 events. Times are medians, and vary by a third or so from run to run.

| | Before | After |
| --- | --- | --- |
| Tick a habit until it shows | 117 ms | 34 ms |
| Database requests per tick | 4 | 1 |
| Calendar reloads in an hour of syncing with nothing new (Calendar open) | 84 | 0 |
| Reminder checks a day | 2,880 | about 50 |
| JavaScript loaded at start | 972 KB | 369 KB |
| Window's code ready after opening | 247 ms | 143 ms |
| Open Calendar the first time | 51 ms | 30 ms |
| Main process code | 150 KB | 76 KB |
| Save a tick in the database | 0.13 ms | 0.04 ms |
| Read the settings | 0.05 ms | 0.02 ms |
| Start the app until Core shows | 0.9 s | 0.9 s |

- **Ticks** show at once and are saved after; if saving fails, the tick is undone and the error shown.
- **The calendar** reloads only when an event really changed (`src/main/db/eventChanges.ts`).
- **Reminders** use one timer for the next one. It also looks at least every 30 minutes, in case the
  computer's clock is changed.
- **Calendar and Settings** load when they're first opened. The styles stay in one file in the same
  order, so nothing looks different.
- **SQL statements** are prepared once and reused.
- SQLite's `synchronous = NORMAL` needed no change: better-sqlite3 already uses it with WAL.

## How it's laid out

```
src/
  core/      habit, streak and recurrence logic, no Electron or React in here
  main/      Electron main process and all the SQLite access
  preload/   exposes window.api to the renderer
  renderer/  the React UI
  shared/    IPC channel names and types used by both sides
migrations/  SQL files, run in order on startup
```

The renderer never touches the database directly. It goes through `window.api`, which is typed
in `src/shared/ipc.ts` from one map of channels to arguments and results. The main process
checks every argument (`src/main/validation.ts`) before it reaches SQLite. I kept `src/core` free of Electron and React so I can reuse it if I ever
build a phone version.

Built with Electron, Vite, React, TypeScript, better-sqlite3, google-auth-library and Vitest.
Fonts are Inter and JetBrains Mono (SIL Open Font License); icons are from Remix Icon.
