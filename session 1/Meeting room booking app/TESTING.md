# Testing guide

Work through this list in order. Part A checks the database rules automatically. Parts B–E need two Chrome profiles.

---

## A. Automated database rule checks (no UI needed)

1. Supabase dashboard → **SQL Editor** → **New query**.
2. Paste the whole of `supabase/tests/booking_rules.sql` and click **Run**.
3. The result table has one row per check. Every row must start with `PASS`. Any `FAIL` row is a bug.

The checks use a fixed Saudi clock (2030-01-15), so they do not depend on today's date. Each accepted row shows the stored start, end, length and type. Test data (users and rooms prefixed `zz`) is deleted at the end.

| Rule | Check label in results (starts with) |
|---|---|
| Back-to-back normal bookings allowed | *u02 10:10 for 10 min, starts exactly when u01 ends* → accepted |
| 2-minute gap rejected (10:00–10:10, then 10:12) | *u04 10:12 leaves a 2-minute gap* → rejected |
| 3-minute gap allowed | *u05 10:13 leaves a 3-minute gap* → accepted |
| 2-minute gap before a future booking rejected | *u07 10:48 … leaves a 2-minute gap before 11:00* → rejected |
| Overlap rejected | *u08 10:55 … overlaps 11:00* → rejected |
| Back-to-back before a future booking allowed | *u09 10:50 … ends exactly at 11:00* → accepted |
| 25-minute booking rejected | *25-minute normal booking* → rejected |
| Ends exactly at 19:00 allowed | *u11 18:50 …* → accepted |
| Ends after 19:00 rejected | *u12 18:45 for 20 min* → rejected |
| Past start rejected | *start 13:30 booked at 14:00* → rejected |
| Tomorrow rejected | *booking for tomorrow* → rejected |
| Before 08:00 rejected | *start 07:30* → rejected |
| Book Now in a free room starts now, 3 min | *Book Now, room free* → accepted, stored 10:00–10:03, 3 min, quick |
| Book Now leaving a 1-minute gap rejected | *Book Now at 10:00 leaves a 1-minute gap* → rejected |
| Book Now with exactly 3 free minutes allowed | *Book Now at 10:00 with 3 free minutes* → accepted |
| Book Now back-to-back with the next booking allowed | *Book Now at 10:00 ends exactly when 10:03 starts* → accepted |
| Book Now while occupied starts 5 min after the meeting | *Book Now at 10:05 while occupied* → accepted, stored 10:15–10:18 |
| Book Now leaving 2 minutes before the next booking rejected | *Book Now at 10:05 would leave 2 minutes* → rejected |
| Book Now with 5 free minutes before the next booking allowed | *Book Now at 10:05 with 5 free minutes* → accepted |
| Book Now after a back-to-back chain starts after the whole chain | *Book Now at 10:05 after a 2-booking chain* → accepted, stored 10:25–10:28 |
| Book Now that would overlap the next booking rejected | *Book Now at 10:05 after chain would overlap* → rejected |
| Book Now ending exactly at 19:00 allowed | *Book Now at 18:57* → accepted |
| Book Now ending after 19:00 rejected | *Book Now at 18:58* → rejected |
| Cooldown for the most recent user only (20 min after their meeting) | *u01 (most recent user) Book Now at 10:05* and *u01 schedules 10:25* → rejected |
| Someone else can book right after that meeting | *u02 Book Now at 10:05* → accepted, starts 10:15 |
| Earlier user is no longer blocked once someone else has used the room | *u04 books 10:45 at 10:40* → accepted |
| Cooldown is over 20 minutes after the meeting | *u06 Book Now at 10:40* → accepted |
| Cancel someone else's booking | *u42 cancels u41 booking* → rejected |
| Cancel own future booking; slot free at once | *u41 cancels own future booking* and *Slot free after cancel* → accepted |
| Release a future booking | *Release a future booking* → rejected |
| Release someone else's active booking | *u45 releases u44 active booking* → rejected |
| Release own active booking; room free at once | *u44 releases own active booking* and *Room free after release* → accepted |
| Duplicate name (case and spaces ignored) | *Register "zz test name"* → rejected |
| Wrong device secret | *create_booking with a wrong device secret* → rejected |

The anonymous role's permissions (no reading `users`, no direct writes to `bookings` or `rooms`) are not part of this file. Check them in the SQL Editor with `set role anon; select * from public.users;`, which should fail with *permission denied*, then `reset role;`.

---

## B. Concurrency (two profiles, same moment)

Profile A and Profile B both have the extension loaded and registered.

1. Both open the popup and set the start time to the same future minute (for example 14:00) and duration 20 min.
2. Click **Book Meeting Room** in Profile A and in Profile B within about one second.
3. **Expected:** one succeeds with *Booking confirmed*. The other shows *This slot is unavailable.* or a gap message.
4. Refresh both: the schedule shows exactly one booking for that time.

## C. Realtime

1. Profile B: open the **Full Dashboard** and leave it open.
2. Profile A: book the room (Book Now – 3 Min).
3. **Expected:** Profile B's room status and schedule update within a few seconds, with no refresh. The header shows **Live**.
4. Profile A: click **End / Release**.
5. **Expected:** Profile B shows the room as **Vacant** almost immediately.

## D. Booking rules in the UI

| Action | Expected |
|---|---|
| Book Now in a free room | Button enabled; the booking runs from the current minute for 3 minutes |
| Book Now while a meeting is running | Button enabled; hint says the room is in use and shows the start and end (5 minutes after the meeting ends, 3 minutes long) |
| Book Now while a meeting is running, and the next booking would be 1–2 minutes later | Button disabled, reason explains the 3-minute rule |
| Book Now starting after 18:55 (room closes at 19:00) | Button disabled, reason about closing time |
| Scheduled booking that leaves a 1–2 minute gap | Rejected with the gap message |
| Scheduled booking that starts exactly when the previous one ends | Accepted |
| You were the most recent user (your meeting is running, or ended less than 20 min ago) | Book Now disabled and scheduled bookings rejected, with the time you can book again |
| Another employee after that meeting | Book Now and scheduled bookings allowed immediately |
| Cancel your own upcoming booking | Works; the row shows *Cancelled* (dashboard, struck through) |
| Another employee's booking | No Cancel or End button shown |
| Double-click *Book Now* | Only one booking created (button disabled while working) |
| Browser offline, then click Book | *Internet unavailable…* message, nothing silently fails |

## E. Notifications and recovery

Use a booking that starts about 7 minutes from now, so the reminders fire quickly.

| Test | Steps | Expected |
|---|---|---|
| Scheduled reminders | Schedule a 10-minute booking starting in 7 minutes (created at least 5 min before start) | Notification *Your meeting starts in 5 minutes* 2 minutes after you book, and *Your booking ends in 2 minutes* 8 minutes after it starts. Keep Chrome running. |
| Book Now reminders | Book Now – 3 Min in a free room | No start reminder. *Your booking ends in 2 minutes* about 1 minute after it starts (2 minutes before its 3-minute end). |
| Short-notice booking | Schedule a booking starting in 3 minutes | No start reminder (created less than 5 min before). End reminder still shows. |
| Cancel removes reminders | Schedule, then Cancel before the reminder | No notification appears. |
| Release removes reminders | Release an active booking | No *ends in 2 minutes* notification. |
| Restart recovery | Schedule a booking 20 minutes ahead, fully quit Chrome, reopen | Reminders still fire at the right times. |
| Passed reminders | Create a booking 4 minutes before its start | Only the end reminder is scheduled. Passed reminder times never fire late. |

## F. Identity and first run

| Test | Steps | Expected |
|---|---|---|
| First run | Fresh profile, open popup | *Welcome to Meeting Room Tracker* screen |
| Duplicate name | Register `Ahamed`, then in a new profile `  AHAMED ` | *This name is already registered. Please add your surname or initial.* |
| Name normalisation | Register `  Ahamed    S  ` | Saved as `Ahamed S` |
| Corrupt identity | In the DevTools console of the popup: `chrome.storage.local.set({mrt_identity: {bad: true}})`, reopen popup | *Local identity problem* screen with reset option |
| Reset | Click *Reset and register again* | Registration screen shows again |

## G. Visual checks

- Popup is about 400 px wide. Status card is green when vacant, red when occupied.
- Dashboard timeline runs 08:00 to 19:00. Bookings are placed by real start and end time. 10:07–10:17 starts at a visibly different spot from 10:00.
- Cancelled bookings are struck through in the dashboard and muted in history.
- History filter: *All*, *Completed*, *Cancelled*, *Released* each change the rows.
- Summary cards show total bookings, scheduled minutes, cancelled count, released-early count.

---

## Build checks

```powershell
cd extension
npm run build
```

Expected: the type check passes and `dist/` contains `popup.html`, `dashboard.html`, `manifest.json`, `service-worker.js`, and `icons/`.

## Results log

| Section | Date | Tester | Pass / Fail | Notes |
|---|---|---|---|---|
| A. SQL rule checks | | | | |
| B. Concurrency | | | | |
| C. Realtime | | | | |
| D. UI rules | | | | |
| E. Notifications | | | | |
| F. Identity | | | | |
| G. Visual | | | | |
