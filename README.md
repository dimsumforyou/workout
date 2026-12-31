# Iron Log — Pure Bodybuilding U/L Tracker

Single-file, mobile-first tracker for Jeff Nippard's Pure Bodybuilding Upper/Lower program, pre-loaded with your Weeks 1–10 logs from the Google Sheet.

## Host on GitHub Pages (2 min)

1. Create a repo (e.g. `iron-log`) and drop `index.html` in the root.
2. Repo → **Settings → Pages** → Source: `Deploy from a branch` → branch `main`, folder `/ (root)` → Save.
3. Your app is live at `https://<username>.github.io/iron-log/`.
4. On your phone, open it in Safari/Chrome → **Add to Home Screen**. It runs full-screen like a native app.

## Cloud sync via Google Sheet (optional, recommended)

Makes your logs live across phone + laptop, with the Google Sheet as your personal backend. One-time setup (~3 min):

1. Create a new Google Sheet (e.g. "Iron Log Data").
2. **Extensions → Apps Script** → delete the sample code → paste in `Code.gs` from this repo.
3. Change `SECRET` in the script to your own random string.
4. **Deploy → New deployment → Web app** → Execute as: **Me** · Who has access: **Anyone** → Deploy, authorize, copy the URL ending in `/exec`.
5. In Iron Log → person icon (**Settings**) → **Google Sheet sync → Set up sync**: paste the URL and your secret → **Connect**. This just saves your credentials — it doesn't upload or download anything by itself. Two buttons then appear: **Download** (gets new workouts from the sheet and keeps the ones you logged on this device) and **Upload** (replaces the sheet's workouts with this device's; it asks first if the sheet has something different). On a new device, tap **Download**.

From then on: every logged set auto-uploads to the sheet in the background (2.5s debounce), the app auto-downloads on open and whenever you return to the tab, and the app always reads the sheet before it writes to it. If the sheet and the device both have new workouts, both are kept. If both changed the same exercise on the same day, the newer copy wins, but on a device that has not downloaded yet, the sheet wins. Looking at another week or day uploads nothing. The script manages two workout tabs automatically: **data** (raw state, chunked across rows to stay under Sheets' 50k-per-cell limit — years of logs are fine; don't hand-edit) and **log** (human-readable mirror: one row per exercise per session with cycle, week, day, sets, top set, and notes — regenerated on every sync).

### If you edit the script later

Saving the script in the Apps Script editor does **not** update the live `/exec` URL. Any time you change `Code.gs` (a new `SECRET`, a bug fix, whatever), you must push a new version to the *existing* deployment:

**Deploy → Manage deployments → pencil icon → Version: New version → Deploy.**

This keeps the same `/exec` URL, so you don't need to update anything in the app. Using **Deploy → New deployment** instead creates a brand-new, different URL — if you do that, you'll need to paste the new URL into the app's Cloud sync field again.

### Troubleshooting

- **Status shows "error" with a message like `bad token`:** the secret pasted into the app doesn't match `SECRET` in the deployed script exactly. Re-copy it — special characters (`&`, `*`, etc.) are fine, the app handles them for you.
- **Status shows "error" with `read failed: ...`:** something non-JSON ended up in the `data` tab (a stray label, a manually typed cell). Select all the content in that tab and delete it, then tap **Upload** — the next successful upload will repopulate it correctly.
- **Want to check the backend directly, bypassing the app?** Visit `your-exec-url?token=your-secret` in a browser (URL-encode special characters in the secret, e.g. `&` → `%26`, `*` → `%2A`). You'll get the raw JSON response: `{"state": null}` means nothing's synced yet, `{"state": {...}}` means it's working, `{"error": "bad token"}` means the token doesn't match.
- **Double-check you're editing the right script.** Opening `script.google.com` directly lists all your Apps Script projects — container-bound scripts show up there too, but a brand-new "Untitled project" you accidentally created isn't connected to your Sheet at all. Open Apps Script *from inside the actual Sheet* (Extensions → Apps Script) to be sure you're editing the one that's actually deployed.

### Security — who can touch your data

- **The web app URL alone is useless without the secret.** Every read and write requires `token` to match `SECRET` in the script; wrong or missing token gets `{error: 'bad token'}` and nothing else. "Anyone has access" in the deploy settings just means Google doesn't require a sign-in — your secret is the actual lock.
- **Never commit the secret to the repo.** It lives only in the script (your Google account) and in your browser's storage after you hit Connect. The `Code.gs` in a public repo should keep the placeholder value.
- **The GitHub Pages site being public is fine** — anyone who finds it just gets a blank copy of the app writing to their own browser storage. They can't see or touch your logs without your `/exec` URL *and* secret.
- The Google Sheet itself follows normal Drive sharing — keep it private (default) and only you can open it.
- If you ever suspect the secret leaked: change `SECRET` in the script, redeploy (new version), and update it in the app. Old token stops working instantly.

Site updates are separate from data — pushing a new `index.html` to GitHub never touches your logs.

## Food log

The **Today** screen shows the day: calories left, protein, carbs, fat, meals and the next workout. The **Food** screen lists each food.

- **Targets:** tap **Set a target** (later **Change target**) on Today. Each target has a start date, so older days keep their old target.
- **Add food:** tap **+** in a meal. Tap **+** next to each food you ate, then tap the orange button to add them all. Tap a food's name to change the amount first. Tap **Type it in** for a new food.
- **Same as yesterday:** tap **Copy yesterday** in an empty meal, or **Yesterday** on the add page.
- **Offline:** food is saved on the phone first and sent to the Sheet when there is a connection. The line at the bottom of the Food screen says what is still waiting.
- **Food is not part of the workout backup.** "Save a workout backup", "Load a workout backup" and "Reset workouts" only touch workouts. Food lives in the Sheet.

The script makes these tabs in your Sheet the first time the app asks for food:

| Tab | What is in it |
|---|---|
| `food` | One row per item eaten. Deleted items stay, marked `TRUE` in `deleted`. |
| `my_foods` | Saved foods. To remove one, delete its row here. |
| `targets` | One row per target change. |
| `health` | Weight and other health numbers, one row per day and metric. |
| `health_test` | The same columns, for the test week of an AI agent. Nothing reads this tab. |
| `daily` | Totals per day, made by formulas. Do not type in it. A blank day means nothing was logged. |

You can add your own columns to these tabs, but do not rename the existing ones.

**Updating from an older version:** put the new `Code.gs` in your script (keep your own `SECRET`) and deploy a **new version** *before* you use the new app. Until then the Food screen keeps food on the phone and tells you the Sheet has the old script.

## Let an AI log food and set targets for you

Any AI agent that can call a web API can add food and set your daily targets. It gets its own key, which works for food and targets only. It cannot see or change workouts or weight. Agents that open this repo find their start page in [AGENTS.md](AGENTS.md).

Access to GitHub is not enough, because your data is in your Sheet and not in this repo. Each agent needs the link and the key.

1. In Apps Script, pick `newFoodKey` in the toolbar and click **Run**. Copy the key from the **Execution log**.
2. Give the agent this guide: `https://raw.githubusercontent.com/dimsumforyou/workout/main/FOOD_AGENTS.md`
3. Give it your `/exec` URL and the food key through its secure credential prompt, not in the chat.

To stop an agent, run `removeFoodKey`. The key stops working at once. You do not need to redeploy. To make a new key, run `removeFoodKey` and then `newFoodKey`. While a key exists, `newFoodKey` changes nothing.

### Let AI agents leave notes for Claude

An agent can leave a note in the `mailbox` tab, and Claude writes the answer in the same row. Each agent has its own key, so it reads only its own notes. The food key does not open the mailbox.

1. In Apps Script, put the agent's name in `MAIL_AGENT` (small letters), save, pick `newMailKey` and click **Run**. Copy the key from the log.
2. Give the agent this guide: `https://raw.githubusercontent.com/dimsumforyou/workout/main/MAILBOX_AGENTS.md`
3. Give it your `/exec` URL and the mailbox key through its secure credential prompt, not in the chat.

To stop an agent, run `removeMailKey` with its name in `MAIL_AGENT`.

## No internet (at the gym)

The app opens with no internet after you opened it one time with internet. `sw.js` keeps a copy of the page on the phone. With internet you always get the newest page. On slow internet it opens the saved copy after 3 seconds, and you get the newest page the next time.

Workouts are saved on the phone. If a set did not reach the Sheet, the app sends it the next time you open the app with internet.

`sw.js` must be in the same folder as `index.html`. It never saves anything from your Sheet. If the app gets more files, add them to `sw.js`.

## Apple Health from an AI agent

An agent that can read your Apple Health (for example Muse on an iPhone) can send weight, sleep, steps and resting heart rate. It gets its own key, which can only add these numbers. It cannot read anything.

1. In Apps Script, pick `newHealthKey` and click **Run**. Copy the key from the log.
2. Give the agent this guide: `https://raw.githubusercontent.com/dimsumforyou/workout/main/HEALTH_AGENTS.md`
3. Give it your `/exec` URL and the health key through its secure credential prompt, not in the chat.

At first the numbers go to the `health_test` tab, which nothing else uses. Compare it with the `health` tab for a week. Then run `healthGoLive`, and the numbers go to `health`. `healthBackToTest` turns that around. You do not need to redeploy for these.

To stop the agent, run `removeHealthKey`.

## Apple Health (iPhone Shortcut)

A web page cannot read Apple Health, but a Shortcut can send it. The Shortcut sends a POST to your `/exec` URL with this JSON, and the script keeps one row per day and metric in the `health` tab:

| Key | Value |
|---|---|
| `token` | your secret |
| `action` | `health.upsert` |
| `text` | one line per value: `metric\|YYYY-MM-DD\|value\|unit`, for example `weight\|2027-01-04\|154.2\|lb` |

Metrics: `weight`, `steps`, `active_energy`, `resting_hr`, `sleep_hours`. Send the last 7 days each time: a new value replaces the old one, so missed days fill in. Do not share the Shortcut, because your secret is in it.

## Swapping an exercise (machine taken, equipment broken, etc.)

Open a lift on the Train screen and tap **Swap lift**:

- **Sub options** — pulled straight from Nippard's own substitution list for that slot, so you're always picking something built for the same target/purpose.
- **New lift** — type in anything not listed (e.g. a home-gym stand-in). It's saved permanently to that slot's dropdown, so it's there to pick again in any future week without retyping.
- The sets/reps/RPE/rest prescription stays the same as the slot calls for — only the movement changes.
- The swap applies to that specific week's session only; other weeks keep showing the default (or whatever you separately picked for them). A "Swapped" tag marks any session where you're off the default, and tapping the original name again resets it.
- Progress is tracked per-movement, so a substitute builds its own chart in the Progress tab rather than muddying the main lift's history — pick the swapped name from the exercise picker there to see it.

## Dark mode

The app is dark. To change it, tap the person icon → **Dark mode** → **Off**, or **Same as phone** to follow the phone's setting. Each device keeps its own choice.

## How data works

- Logs save automatically to the browser's local storage on your phone — no backend, nothing leaves your device.
- **Settings → Save a workout backup** downloads a JSON snapshot. Do this occasionally; clearing browser data or switching phones wipes local storage. **Load a workout backup** restores it.
- **Start next cycle** rolls the program back to Week 1 as Cycle 2 without touching history — charts and "Last time" lines run continuously across cycles. No more new sheets.

## Notes

- Week 1 and Week 6 render as intro/deload weeks (RPE ~7–9, fewer working sets), matching the program.
- Tapping the rest time or checking off a set starts a rest countdown (with vibration on finish, where supported).
- Program content © Jeff Nippard — this is a personal tracking tool for your own purchased copy.
