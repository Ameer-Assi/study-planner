# Study planner

A phone app for planning the study week around goals. On Saturday you list what you want done next week, then put each goal on the days you'll work on it. A goal can sit on several days, which splits it into parts, and each part can carry a note such as "questions 1–3".

- **Plan:** a strip shows the week at a glance, with a dot per goal (tap a day to go to it). "Pick a day" lists only what still needs one, with a button per day, and homework due in the next two weeks that you could start. Then the days from today on. Hold a goal and drag it to move it to another day. Goals marked "Every week" come back each week, ready to place. Earlier days fold into one row. The grid button shows the whole week as a timetable, with classes and goals by the hour, and a strip of what has no time yet.
- **Today:** classes and goals in one list by time, with a tick box for each goal. Unticked parts from earlier days fold into one "behind" bar, with "Move all to today". "Needs you" lists what waits on you (homework to hand in, goals with no day), each with the button that settles it. The clock button shows the day by the hour.
- **Adding:** the + button on Today, Plan and Homework opens one sheet for goals and homework. Pick the course, tap the suggested next name (HW 9 after HW 8) or type one, and pick the days right there, with a time if you like. Homework gets its due date from a small calendar that shows what's already due, starts from the question count of the last one, and spreads its questions over the days you pick. Skip the days and it waits in Homework or in your goals list. "+ Another" adds it and keeps the sheet open.
- **Homework** (its own tab): add homework when it's published, with its due date and, if you like, how many questions it has. It stays open until you mark it handed in, grouped by how soon it's due; handed-in homework folds away. If the course sets no due date, tick “No due date”: you keep the question checklist and weeks, without the due-date warnings and reminders. Tap it to pick the days you'll work on it, this week or next; ticking a day means you worked on it. Tick questions off right on its card. Its name, course and dates are under Edit. Warnings show when a day is after the due date, nothing is planned before it's due, or too many questions are left. Reminders mention homework due today or tomorrow, and on Saturday any due soon that isn't in next week.
- **Copy a week:** on Next week, "Copy this week" puts every goal on the same days, at the same times and lengths, with nothing ticked.
- **Move to next week:** tap a goal or homework of this week, then "Move to next week". Unticked days keep their weekday, time, note and questions; ticked days stay in this week as done. Homework due before next week can't move until its due date changes, and for homework due during next week, days after the due date go on the due date instead.
- **Times:** a goal's part can have a start time and a length, both optional. In a timeline, hold a part and drag it into a free gap, drag the bar at its bottom to change the length, or set both in the goal's sheet. Classes have a length too. In the week grid, hold a class to move it, hold the bar at its bottom to change its length (both in half hours), or tap it to edit it; the same can be done in Settings. Classes are one timetable shared by every week.
- **Appearance:** light, dark, or the same as the phone (Settings).
- **Reminders:** a morning summary and an evening nudge. On Saturday they also say if next week isn't planned.

Works offline and syncs between devices.

Runs free on Cloudflare: a Worker serves the app and the API, D1 stores your data, and a cron trigger sends reminders over Web Push.

## Setup

1. **Cloudflare Worker.** Workers & Pages → Create → Import a repository → pick `study-planner`. Keep the project name `study-planner` and the default build settings. It deploys on every push to `main`.
2. **Open the app** at the `*.workers.dev` address Cloudflare shows, on your phone in Safari.
3. **Generate keys** on the setup screen. Add the three values as **Secrets** in the Worker: Settings → Variables and Secrets → Add. Names: `APP_KEY`, `VAPID_PUBLIC`, `VAPID_PRIVATE`. Then deploy.
4. Back in the app, tap **I've added them**.
5. **Install it:** Share → Add to Home Screen. Open it from the Home Screen icon.
6. **Reminders:** Settings → Turn on reminders → Send a test. On iPhone this needs iOS 16.4 or later and the app opened from the Home Screen.

The database tables are created automatically on the first request.

## Claude connector (optional)

Lets Claude, and Home Screen widgets made with Claude, read the plan, tick goals and homework questions, add goals and homework, put them on days, remove goals, and change due dates and a homework's number of questions. In Claude, add a custom connector with the address `https://<your worker>.workers.dev/api/mcp`, then type your `APP_KEY` on the page that opens (Settings → Copy app key, on a device that's already connected). Claude gets its own tokens and never sees the key. To disconnect it, remove the connector in Claude; changing `APP_KEY` also signs it out.

## Files

- `public/` — the app (plain HTML, CSS and JS; no build step). `shared.js` holds the plan format, the goal logic and the dates, and is also used by the server.
- `src/worker.js` — API (`/api/state`, `/api/sync`, push subscribe), and the scheduled reminder job.
- `src/connector.js` — the Claude connector's tools (MCP), at `/api/mcp`.
- `src/oauth.js` — sign-in for the connector.
- `src/push.js` — Web Push (VAPID + aes128gcm) with WebCrypto only.
- `wrangler.jsonc` — Worker config: D1 binding, static assets, cron every 15 minutes.
- `scripts/preview.mjs` — builds a single-file preview that runs without a server: `node scripts/preview.mjs preview.html`.

Plans saved by the first version (fixed targets on each day) are converted to goals the first time the server loads them. The old plan is kept in the database under the key `plan-v1`.

## Local development

```
npm install
printf 'APP_KEY=dev\nVAPID_PUBLIC=...\nVAPID_PRIVATE=...\n' > .dev.vars
npm run dev
```

After changing files in `public/`, bump `CACHE` in `public/sw.js`: phones only pick up a new version when it changes, and then download all of its files together, so the page and its scripts always match.
