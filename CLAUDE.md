# AwakeN (minimal): Claude Code Spec

**How to use**
1. Make an empty folder, open a terminal in it, and run `claude`.
2. Save this file in the folder as `CLAUDE.md` (Claude Code reads it every session).
3. Paste the **Kickoff Prompt** at the bottom. Build one phase at a time and test each before the next.

---

## 1. What we're building

A small, quiet app with just two things. It must be a real installed app on both **Windows** and
**Android**, not a webpage. Desktop comes first (Phases 1-8), then Android (Phases 9-10).

1. **Habit tracker**: define habits, tick them off each day, see streaks and a simple history.
2. **Calendar**: day/week/month views for events and dated tasks, **synced with Google Calendar** so reminders reach my phone through Google's own notifications.

That's the whole app. No notes, no XP, no ranks, no AI chatbot. Those can come later; do not build ahead.

## 2. Tech stack

- Electron + Vite + React + TypeScript
- SQLite via `better-sqlite3`, accessed only in the main process; renderer uses typed IPC
- `date-fns` for dates; `googleapis` for Google Calendar
- Plain CSS with custom properties (no Tailwind, no component library)
- Vitest for the logic in `/src/core`
- Android (Phase 9 onwards): Capacitor, reusing the React UI and `/src/core`. Installed as an APK; UI files are bundled in the app, so it opens offline.
- Keep habit, streak, and recurrence logic in `/src/core` with no React or Electron imports, so the Android app can reuse it

Every table uses UUID primary keys plus `createdAt`, `updatedAt`, and `deletedAt` (soft delete).

## 3. Design: the hexagon (final, decided 2026-12-24)

This replaces the first "quiet notebook" design. The look is settled: don't restyle it unless I ask.

- **Pages:** Core (the first page), Habits, Calendar, Stats, Settings. Separate floating buttons with
  the nav in the middle; at 700px wide or less it all moves to the bottom.
- **Core:** a hexagon of six parts of life: Gym, Mind, Studies, Coding, AI, Career
  (`src/core/areas.ts`). Dust fills each part up to its score. Picking a part tips the hexagon back
  and projects that part's card above it as a hologram. The middle opens Stats.
- **Colours:** a theme is five colours (background, highlight, buttons, spark, text).
  `src/core/theme.ts` works out every other colour and keeps text readable, so never hard-code a
  colour in CSS: use the variables in `styles/tokens.css`. Colour profiles are saved in Settings.
- Dark by default; light and "System" work too.
- **Habits take their part's colour** (`habitColor()`), not one of their own.
- Fonts: Inter, and JetBrains Mono for keys and colour codes. Both are bundled, so nothing loads
  from the internet. Icons are Remix Icon shapes in `components/Icon.tsx`.
- Frosted glass cards, a moving dotted background and the dust can each be switched off.
- Fully keyboard-usable; respect `prefers-reduced-motion`.
- **Times are always 12-hour with AM/PM** ("5:00 PM").
- **Speed rules for the animations:** draw many small things on a WebGL canvas, not as elements;
  animate only `transform` and `opacity`; don't read sizes from the page mid-animation; no live blur
  on phones.

## 4. Data model

```
Habit      { id, name, area?: 'gym' | 'mind' | 'studies' | 'coding' | 'ai' | 'career', frequency: 'daily' | 'weekdays' | 'weekly', weekdays?: number[], archivedAt? }
HabitLog   { id, habitId, date (YYYY-MM-DD), completedAt }     // one row per habit per day
Event      { id, title, description?, startAt, endAt, allDay, kind: 'event' | 'task',
             completedAt?, reminderMinutes: number[], recurrenceRule?,
             googleEventId?, googleEtag?, syncState: 'local' | 'synced' | 'pending' | 'error' }
Setting    { key, value }          // e.g. google calendar id, sync token, theme
```

Streaks are derived from `HabitLog`, never stored.

## 5. Feature 1: Habit tracker

- Add, rename, archive habits. Each has a name and a frequency (daily, chosen weekdays, or weekly).
- **Today** view: list of habits due today with a single click/tap to complete or undo.
- **Week grid**: habits as rows, the last 7 days as columns, click any cell to toggle (so I can backfill a missed day).
- Streak per habit: consecutive scheduled days completed (weekly habits count weeks). Show current and best streak as plain numbers.
- Missing a day just resets the current streak; it never deletes any history.
- Simple history: a small GitHub-style heatmap per habit (last ~6 months) using shades of the single accent colour.

## 6. Feature 2: Calendar with Google Calendar sync

**Calendar UI**
- Day, week, and month views. Today is highlighted; a "now" line on the day/week views.
- Create, edit, and delete events by clicking a time slot. Fields: title, start, end, all-day, description, reminders, simple repeat (none, daily, weekly, weekdays).
- `kind: 'task'` items are dated to-dos that show on the calendar with a checkbox; completing one marks it done (and updates Google).
- Habits do not appear on the calendar.

**Google sync: start with one-way (app to Google), then add pull**
- Auth: OAuth 2.0 using the **Desktop app** client type, loopback redirect (`http://127.0.0.1:<random port>`), with PKCE. Scope: `https://www.googleapis.com/auth/calendar.events` only.
- Tokens are stored with Electron `safeStorage`, never in the database or source. The client ID/secret come from a local `.env` that is git-ignored, with a `.env.example` committed.
- **Push:** creating, editing, or deleting a local event creates, updates, or deletes the matching Google event. Store `googleEventId` and `etag`. Reminders from `reminderMinutes` are sent as the Google event's `reminders.overrides` (popup), so Google Calendar notifies me on phone and web.
- **Pull:** "Sync now" button plus automatic sync every 10 minutes and on app start, using Google's incremental `syncToken`. Import new or changed events from my primary calendar into local events. If the token expires (410), do a full re-sync.
- **Conflicts:** last write wins by `updated` timestamp. Never silently delete local data; if unsure, mark `syncState: 'error'` and show it.
- **Offline:** work fully offline; queue changes as `syncState: 'pending'` and push when back online.
- Settings shows connection status, the connected Google account, a "Sync now" button, and "Disconnect" (removes tokens; leaves local events in place).
- Reminders always come from Google Calendar. No separate in-app notification system for now.

## 7. Settings (small)
- Google connect/disconnect and sync status
- Theme (system, light, dark), colours and colour profiles, effects, week starts on (Mon/Sun)
- Export all data as JSON; show the database file location

## 8. Non-goals (do not build)
Notes, XP/levels/ranks, AI assistant, accounts or cloud backend, multi-user, iPhone app, Play Store release, analytics, plugins, sharing/inviting attendees, multiple Google accounts.

## 9. Build phases (stop and wait for me after each)

**Status, 26 Dec 2026:** Phases 1-7, the final UI (section 3), and all of Phase 8 are done and on `main`.
The Windows app is finished. Next: release 1.0, then 9 and 10 (Android, after my finals). New work branches off `main`.

1. **Foundation:** scaffold Electron + Vite + React + TS, SQLite schema + migrations, typed IPC, Vitest. Prove a row can be written and read back. Blank window only.
2. **Core logic:** in `/src/core`, habit scheduling ("is this habit due on date X"), streak calculation, recurrence expansion. Unit tests, no UI.
3. **Shell and Habits UI:** theme tokens, sidebar, Today view, week grid, add/archive, streaks, heatmap.
4. **Calendar UI (local only):** day/week/month views, event and task CRUD, recurrence, reminders field.
5. **Google auth:** OAuth loopback + PKCE, token storage, connect/disconnect in Settings, show connected account.
6. **Google push sync:** create/update/delete to Google, reminders as overrides, sync state per event.
7. **Google pull sync:** syncToken incremental sync, 410 handling, conflict rules, offline queue.
   - 7a. Done: pull, conflicts, read-only invitations, account switch guard.
   - 7b. Done: one-day changes to repeating events. Design: `docs/phase-7b.md`.
   - 7c. Done: task ticks synced, sync details in Settings.
8. **Polish:** stop after each part.
   - 8a. Done. Speed: the desktop items in section 13. The final UI added two more places that load events
     (App and search), so include them in "reload only when events changed".
   - 8b. Done. Empty states, error messages, JSON export, database location in Settings, keyboard shortcuts.
   - 8c. Done. Tray icon and launch-at-login; closing the window keeps reminders and sync running.
   - 8d. Done. Windows installer with `electron-builder`.
9. **Android app:** see section 12. Stop after each part.
   - 9a. Capacitor project, app icon, and phone layouts (mostly done: the UI already switches at 700px). Installs and opens on my phone; no real data yet.
   - 9b. Local SQLite on the phone and everything offline: habits, streaks, history, calendar.
   - 9c. Habit reminders as Android notifications.
   - 9d. Google sign-in and calendar sync on the phone.
   - 9e. Signed release APK, with steps for installing and updating it.
10. **Habit sync between PC and phone:** through the hidden app data folder in my own Google Drive.
   - 10a. Prove both apps can read and write the same file there. Test data only.
   - 10b. The real merge and sync.

**Done means, for every phase:** it builds with no TypeScript errors, tests pass, and I can run the app and see the feature work. End each phase with the exact commands to run and what to manually test.

## 10. Working rules
- Don't build ahead of the current phase.
- Ask before adding any dependency not listed above.
- Keep `/src/core` free of Electron and React imports.
- Never hardcode or log secrets or tokens.
- Small, clear commits.
- When I say 'wrap up the day': run the typecheck, tests and build; check for secrets; make small commits with clear messages; push the current branch. Merge into main only when I've said the phase works, then push main. Update the README's status list when a phase is done. Never force-push. Finish with 3 lines: what was pushed, what's left, what I should test.

## 11. Decisions
- **No install scripts (`.npmrc`: `ignore-scripts=true`), decided 2026-11-08.** When npm 11
  installs from `package-lock.json` it ignores better-sqlite3's `"gypfile": false` and runs
  `node-gyp rebuild`, which fails on Windows without Visual Studio. Nothing needs it:
  better-sqlite3 13 is a Node-API module with prebuilt binaries that load in both Node (Vitest)
  and Electron (the app), and Electron 45 downloads its own binary on first use. So there's no
  `@electron/rebuild` and Vitest runs under plain Node. `npm run check:native` loads the module
  in both runtimes and should be run after upgrading better-sqlite3 or Electron.
  **Phase 8 caveat:** this also blocks our own `pre*`/`post*` hooks and any dependency install
  hooks. If `electron-builder` needs one (for example `postinstall: electron-builder
  install-app-deps`), run it as an explicit script instead, or revisit this setting.
- Habit reminders use Electron desktop notifications (decided in Phase 3); calendar event
  reminders still come from Google Calendar.
- Using google-auth-library instead of googleapis (0.8 MB vs 246 MB); Calendar calls
  go through client.request() with our own small types. (Decided in Phase 5, 2026-11-20.)
- **Final UI (2026-12-24):** section 3 above. `habits.area` (migration 0006) says which part a habit
  is in; NULL means not sorted yet, and Core offers to sort those. The old per-habit colour is still
  stored but no longer shown. The whole look (colours, profiles, effects) is one JSON setting, `look`.
- Android is in scope, as an installed app and not a webpage (decided 2026-12-23). My phone is
  Android. Capacitor was chosen over React Native because it reuses the existing React screens.

- **Ticks in Google (Phase 7c, 2026-12-25):** a ticked task gets "✓ " in front of its title in Google,
  because Google events have no "done". A ticked day of a repeating task is a one-day change there
  (`isTickOnly()`), and doesn't count in the "days will be reset" warning.

- **Speed (Phase 8a, 2026-12-25):** numbers are in the README. `synchronous = NORMAL` was already
  better-sqlite3's default with WAL, so nothing was changed there. The reminder timer waits at most
  30 minutes, so a changed computer clock can't make it miss one. A new stylesheet used only by
  Calendar or Settings must also be imported in `App.tsx`, so the order of the styles stays fixed.

- **Shortcuts (Phase 8b, 2026-12-25):** single keys through `useShortcuts`; `?` lists them. A new one
  also goes in the list in `ShortcutsDialog.tsx`.

- **Reminders (Phase 8c, 2026-12-26):** a reminder is saved as shown only on Electron's `show` event; on
  `failed` it's sent again after 5 minutes (`reminderDelivery.ts`). Sound is the `reminderSound` setting.

- **Tray (Phase 8c, 2026-12-25):** closing the window destroys it; main keeps running. One copy per user
  data folder. Launch at login is read from Windows, not our settings, and is refused unless
  `app.isPackaged`.

- **Installer (Phase 8d, 2026-12-26):** `npm run dist`. `src/main/profile.ts` decides which AwakeN this is:
  only a copy with the uninstaller next to it is "installed" and may use `%APPDATA%\awaken`; dev, preview and
  `release/win-unpacked` use `awaken-dev` and the ID `com.neel.awaken.dev`. Use `profile.installed`, never
  `app.isPackaged`, for that. Google keys are never packaged: the installed app reads
  `%APPDATA%\awaken\.env`. The installer closes a running copy with `--quit` (`build/installer.nsh`).
  `scripts/check-package.mjs` must pass before an installer is shared. Unsigned is fine for 1.0. Electron
  makes an "Electron" Start menu shortcut for the dev version by itself; it has the dev ID, so it's harmless.
  Don't start `release/win-unpacked` by hand: Electron would point the "AwakeN" shortcut at it.
  `react`, `react-dom` and `date-fns` are devDependencies because they're bundled.

## 12. Android notes (Phases 9 and 10)
Don't start or scaffold any of this before Phase 8 is done. Ask before adding each plugin.

- **The seam is `window.api`** (typed in `src/shared/ipc.ts`). The React code already reaches data
  only through it, so Android provides its own implementation of the same API. Don't fork the screens.
- **Main-process code doesn't run on Android.** `better-sqlite3`, `node:*`, `safeStorage`, the
  loopback sign-in and Electron notifications all need Android replacements.
- **Synchronous vs async database.** `better-sqlite3` is synchronous; Capacitor SQLite plugins are
  async. The repositories and the sync queue are written synchronously, so before 9b propose how to
  share them (for example an async database interface) and wait for my OK. Don't copy the sync rules
  into a second version.
- **Google sign-in:** use Google's Android authorization API (AuthorizationClient) with an
  **Android** OAuth client (package name + SHA-1) in the same Google Cloud project. Don't use a
  custom URI scheme redirect or a sign-in page inside the WebView. No client secret in the APK.
- **Calendar reminders** still come from Google Calendar. Don't notify twice.
- **Habit sync (Phase 10):** needs the extra `drive.appdata` scope, so I'll have to reconnect
  Google. First prove that the desktop and Android clients can both see the same app data file.
  Merge row by row using `updatedAt` and `deletedAt`. Match habit logs by habit + date, not by id,
  because both devices can tick the same day. Never overwrite the whole database.
- **Signing key:** keep it out of git and backed up. Losing it means uninstalling to update.
- **OneDrive:** Android builds create many small files. Move the repo to e.g. `C:\dev\AwakeN`
  before 9a.

## 13. Speed
Measure before and after, and drop a change that doesn't help. Keep the code readable.
We're staying on Electron + TypeScript, not Rust/Tauri (decided 2026-12-23).

**Desktop (8a)**
- Minify the renderer and main builds.
- Load the Calendar and Settings pages only when they're opened.
- Tick habits on screen at once, then save; undo the tick and show the error if saving fails.
- Reload the calendar only when events changed, not on every sync status update.
- Set one timer for the next due reminder instead of checking every 30 seconds. Recalculate it when
  habits or settings change, at midnight and on wake, and never miss or repeat a reminder.
- Reuse prepared SQL statements; set SQLite `synchronous = NORMAL` (safe with WAL).

**Tray (8c):** destroy the window when it closes to the tray and recreate it on open, so its memory
is freed. Reminders and sync live in main and keep running.

**Installer (8d):** package only what's needed. Move `react` and `react-dom` to devDependencies
(they're already bundled) and keep only the English Electron locale.

**Android (Phase 9):** let Android schedule reminders; sync on open, on resume and after a change,
with no background polling; group database calls; judge speed on the release APK, not a debug build.

---

## Google setup I need to do before Phase 5 (guide me through it when we get there)
1. Create a project in Google Cloud Console and enable the **Google Calendar API**.
2. Configure the OAuth consent screen (External, Testing mode) and add my own Google account as a **test user**.
3. Create an OAuth client ID of type **Desktop app** and put the client ID/secret in `.env`.

---

## Kickoff Prompt (paste into Claude Code)

> Read `CLAUDE.md` fully. We're building the minimal AwakeN app following its phases. Start with **Phase 1: Foundation** only. Scaffold Electron + Vite + React + TypeScript, set up `better-sqlite3` with the schema in section 4 (UUID keys, createdAt/updatedAt/deletedAt on every table), a typed IPC layer between main and renderer, and Vitest. Prove it works with a test that writes and reads back one Habit row. No UI beyond a blank window. When done, give me the exact commands to run and test it, then wait for my go-ahead for Phase 2.
