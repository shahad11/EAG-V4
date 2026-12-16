# Meeting Room Tracker

A lightweight internal Chrome extension (Manifest V3) for one shared meeting room.
Employees see whether the room is free, book it for a scheduled slot or for 5 minutes right now,
cancel their own bookings, and end meetings early. Everything runs over the internet through
Supabase, so no office network is needed.

- **Timezone:** Asia/Riyadh for all rules and display.
- **Hours:** 08:00–19:00. Bookings are for today only. Durations: 5, 10, 15, 20 minutes.
- **Stack:** TypeScript, React, Vite, Supabase PostgreSQL + RPC + Realtime, chrome.storage, chrome.alarms, chrome.notifications.

```
meeting-room-tracker/
├── README.md                  ← you are here
├── TESTING.md                 ← test checklist (SQL + two-profile manual tests)
├── supabase/
│   ├── migrations/
│   │   ├── 001_schema.sql            tables, constraints, indexes
│   │   ├── 002_security.sql          Row Level Security and privileges
│   │   ├── 003_booking_functions.sql RPCs: register, book, quick book, cancel, release
│   │   ├── 004_realtime.sql          Realtime publication for bookings
│   │   ├── 005_rules_v2.sql          Rules: no buffer, 3-min gap minimum, 3-min Book Now
│   │   └── 006_cooldown_last_user.sql  Cooldown applies only to the most recent user
│   ├── seed.sql                      creates "Main Meeting Room"
│   └── tests/booking_rules.sql       automated rule checks (run in SQL Editor)
└── extension/
    ├── manifest.json, popup.html, dashboard.html
    ├── .env.example                  copy to .env and fill in
    ├── vite.config.ts, package.json, tsconfig.json
    ├── scripts/make-icons.mjs        generates the toolbar icons
    └── src/
        ├── popup/        popup UI (380–420 px)
        ├── dashboard/    full dashboard page
        ├── background/   service worker, reminder alarms, notifications
        ├── components/   shared UI pieces
        ├── services/     supabase client, identity, booking RPC calls
        ├── hooks/        data loading, realtime, booking actions
        ├── utils/        Saudi time, name normalisation, availability rules
        ├── types/        shared TypeScript types
        └── styles/       global.css
```

---

## 1. Create the Supabase project

1. Go to <https://supabase.com>, sign in, and click **New project**.
2. Choose a name (for example `meeting-room-tracker`), set a database password (store it safely), pick the region closest to Saudi Arabia, and create it. Wait until it finishes provisioning.
3. Open **Project Settings → API Keys** and copy two values:
   - **Project URL** (looks like `https://abcdwxyz.supabase.co`)
   - **Publishable key** (`sb_publishable_…`, or the legacy `anon` key if your project still shows it)

   > Never copy or paste the **secret / service_role** key anywhere in this project. The extension must only contain the publishable key.

## 2. Run the SQL (in order)

Open **SQL Editor → New query** for each file below, paste the entire file, and click **Run**. Run them in this exact order:

1. `supabase/migrations/001_schema.sql`
2. `supabase/migrations/002_security.sql`
3. `supabase/migrations/003_booking_functions.sql`
4. `supabase/migrations/004_realtime.sql`
5. `supabase/migrations/005_rules_v2.sql`
6. `supabase/migrations/006_cooldown_last_user.sql`
7. `supabase/seed.sql`

Each file is safe to run again. Then optionally run `supabase/tests/booking_rules.sql`. It finishes with a results table where every row should begin with `PASS`. See [TESTING.md](TESTING.md).

Confirm the room exists: **Table Editor → rooms** should show *Main Meeting Room*.

## 3. Configure the extension

```powershell
cd extension
copy .env.example .env
notepad .env
```

Fill in:

```dotenv
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
VITE_ROOM_ID=6f1c0a52-8d7e-4b1e-9a3c-2f5d7e9b0001
```

`VITE_ROOM_ID` must match the id in `seed.sql`. The build uses `VITE_SUPABASE_URL` to limit the extension's host permission to that one Supabase project.

## 4. Install dependencies

Requires **Node.js 20 or newer** (https://nodejs.org, LTS).

```powershell
cd extension
npm install
```

## 5. Build

```powershell
npm run build
```

This type-checks the code and writes the extension to `extension/dist`. Run it again after any change to `.env` or the source files.

## 6. Load the extension into Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the folder `extension\dist` (not `extension`).
4. Pin **Meeting Room Tracker** from the puzzle-piece menu if you want it visible.

After every rebuild, click the reload icon on the extension card.

## 7. First use

1. Click the extension icon. Enter your name once, then click **Continue**.
2. You land on the booking screen. Try **Book Now – 3 Min** or schedule a booking.
3. Click **Open Full Dashboard** for the larger view.

Names are unique. If yours is taken, add your surname or an initial (for example `Ahamed S`).

## 8. Testing with two Chrome profiles

Use two profiles so each one is a different employee. Chrome profile menu → **Add** → create a second profile, then load the same `dist` folder in both (`chrome://extensions` in each profile). Register a different name in each. Then follow [TESTING.md](TESTING.md).

---

## Rules implemented (and how they are enforced)

| Rule | Where it is enforced |
|---|---|
| Today only, Saudi time, no past starts | `_book_core` in 003 (uses the server clock, after taking the lock) |
| Operating hours 08:00–19:00 | `_book_core` (values read from `rooms`) |
| Durations 5/10/15/20 only | `_book_core` (and a `CHECK` on the table) |
| Back-to-back bookings allowed (no buffer) | `_book_core`, a booking may start the moment the previous one ends |
| No 1–2 minute gaps between bookings (0 or 3+ minutes only) | `_book_core`, checked against the nearest booking on each side |
| Book Now lasts 3 minutes; starts now if the room is free | `_book_core` (`c_quick_minutes`) |
| Book Now while occupied starts 5 minutes after the back-to-back chain that is running | `_book_core` (`c_quick_wait_minutes`, chain followed through live bookings) |
| 20-minute cooldown for the most recent user only (anti-chaining) | `_book_core` (migration 006): the booking that started last, up to now, blocks its own user until 20 minutes after its scheduled end; cancelled bookings ignored |
| Concurrency | `pg_advisory_xact_lock` per room + Saudi date, plus an exclusion constraint |
| Cancel own future booking only | `_cancel_core` (ownership checked from device credentials) |
| End / release own active booking only | `_release_core` (ownership checked from device credentials) |
| Device secret never stored raw | `register_user` stores SHA-256 only |
| Anonymous users cannot write or read secrets | RLS and grants in 002; `users` has no grants at all |

### Decisions I made where the spec allowed more than one reading

- **Gaps:** two bookings may touch (0 minutes) or leave 3 or more minutes free. Free time of 1–2 minutes is never allowed, because nobody could book it. Example: 10:00–10:10 and 10:12–10:22 is rejected. 10:00–10:10 and 10:10–10:20 is accepted.
- **Book Now:** 3 minutes. If the room is free it starts at the current minute. If a meeting is running, it starts 5 minutes after the last booking in the back-to-back chain that is running, and it is rejected if that would leave a 1–2 minute gap.
- **Cancelling an active meeting:** `cancel_booking` refuses once a booking has started and says to use *End / Release* instead. Future bookings must be cancelled, and active ones must be released.
- **Cooldown applies only to the most recent user of the room.** The booking that started last (up to now) blocks its own employee from booking again until 20 minutes after it ends. Everyone else can book immediately. This replaces the original spec's per-employee cooldown, which blocked an employee's bookings on either side of any of their own meetings. Side effect: an employee can still book several future slots at once, because the rule looks only at the room's current or last user.
- **Book Now start** is the current minute (seconds dropped) when the room is free. When a meeting is running, the start is 5 minutes after the end of that back-to-back chain.
- **Dashboard summary:** "Total bookings" counts all rows in the 10-day window. "Scheduled minutes" excludes cancelled bookings.

## Architecture notes

- **Single source of truth:** the database. The popup and dashboard disable buttons and show explanations early, but every booking is re-checked in PostgreSQL.
- **Derived statuses:** only `booked`, `cancelled`, and `released` are stored. *Active* and *Completed* come from the clock, which the UI updates every second.
- **Realtime + refetch:** the app subscribes to `bookings` INSERT/UPDATE for the room, refetches on focus, after its own actions, and when the popup or dashboard opens. Realtime makes updates faster but is never required for correct data.
- **Reminders:** `chrome.alarms` named `booking:<id>:start` / `booking:<id>:end`. The worker rebuilds them on install, update, and browser startup, and after every change made in this browser. Each alarm re-checks the booking before it shows a notification.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Popup says **Setup needed** | `extension/.env` is missing or empty. Fill it in and run `npm run build` again. |
| *Internet unavailable…* | Check the connection. Also check that `VITE_SUPABASE_URL` is correct and that you rebuilt after changing it. |
| *not authorised…* | The publishable key is wrong or was copied with extra spaces. |
| SQL error *relation "bookings" does not exist* | Migrations were skipped or run out of order. Run them from `001` to `006` again. |
| SQL error about `btree_gist` | In SQL Editor run `create extension if not exists btree_gist;` and then run `001_schema.sql` again. |
| *Could not verify your device identity* | The local identity was cleared or edited. Use **Reset and register again** on the error screen. |
| *This name is already registered* | Add your surname or an initial, for example `Ahamed S`. |
| No reminders appear | Check Chrome notifications are allowed for the OS and the browser (Settings → System → Notifications). Reminders are scheduled from the Chrome profile where you registered. Open the popup once after booking so the extension re-syncs its reminders. |
| Changes do not appear live | Realtime may be offline. The data refreshes when you click the window or reopen the popup. |
| Extension does not update after a change | Run `npm run build`, then click reload on `chrome://extensions`. |

## Production build

```powershell
cd extension
npm run build
```

The output in `extension/dist` is what you load into Chrome or pack for distribution (**Pack extension** on `chrome://extensions`, using the `dist` folder).

## Version 1 security limitation

Employee identity is based on trust at registration: anyone who registers a name can claim it. After registration, the device secret protects ownership, so nobody else can cancel or release that employee's bookings. Treat this as an internally distributed company tool until employee email login is added.
