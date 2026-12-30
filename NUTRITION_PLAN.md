# Iron Log: food, health and coach plan

For: Claude Code, working in `github.com/dimsumforyou/workout`
Written: 2026-12-30, after a read of `index.html`, `Code.gs` and `README.md`

## Goal

Make Iron Log the one home for training, food, weight and Apple Health data.
Follow the general flow of MyFitnessPal. Keep the Iron Log look.

The user can:

1. Log food with calories, protein, carbs and fat.
2. Search a food database.
3. Send a photo of a label or package to an AI, say how much they ate, and have it logged.
4. See Apple Health and smart scale data.
5. See trends over time.
6. Ask any AI with access to the Sheet, "Am I on track?"

## What exists now

- `index.html`: the whole app. Plain JS, no build step. Hosted on GitHub Pages.
- `Code.gs`: Apps Script web app, bound to the user's Google Sheet. `SECRET` guards it.
- Workout state is ONE JSON blob in the `data` tab. Each push replaces the whole blob. The newest `updatedAt` wins.
- The `log` tab is a readable copy. Every push clears and rebuilds it.
- Bottom nav: Train, Progress, Program, Data.

## Main design rule

**Do not put food or health data in the workout blob (`S`).**

The blob is replaced whole on every push. If an AI adds a meal while the phone holds an older copy, the phone would erase the meal. Food and health get their own tabs, one row per item, each with an ID.

```
Food form / search ---> Apps Script --+
AI reads photo ------> Sheets access --+--> Google Sheet --> Iron Log screens
iPhone Shortcut -----> Apps Script --+              +-----> AI coach reads it
Smart scale -> Apple Health -> Shortcut
```

## New Sheet tabs

Format date, time, ID and barcode columns as plain text. Otherwise Sheets changes dates and drops leading zeros from barcodes.

**`food`** (one row per item eaten)
`id, date, time, meal, name, brand, amount, unit, grams, kcal, protein_g, carbs_g, fat_g, sat_fat_g, fiber_g, sugar_g, sodium_mg, source, source_id, confidence, notes, updated_at, deleted`

- `date` is `YYYY-MM-DD` in the user's local time.
- `meal` is `breakfast`, `lunch`, `dinner` or `snack`.
- Nutrition values are for the amount eaten, not per serving.
- `source` is `manual`, `usda`, `off`, `ai_label`, `ai_package` or `ai_estimate`.
- `confidence` is `high`, `medium` or `low`.
- To delete, set `deleted` to `TRUE`. Do not remove the row.

**`my_foods`** (saved foods, for one-tap logging)
`id, name, brand, barcode, serving_amount, serving_unit, serving_grams, kcal, protein_g, carbs_g, fat_g, sat_fat_g, fiber_g, sugar_g, sodium_mg, source, last_used`

**`health`** (one row per day and metric)
`date, metric, value, unit, source, updated_at`

- Unique key: `date + metric`. A new send replaces the old value.
- Start with `weight`, `steps`, `active_energy`, `resting_hr`, `sleep_hours`.

**`targets`** (one row per change, so old days keep their old target)
`start_date, kcal, protein_g, carbs_g, fat_g, goal_weight, weight_unit`

**`daily`** (one row per day, for the dashboard and the coach)
Food totals, targets, weight, 7-day average weight, steps, sleep, workout done.
Use Sheet formulas such as `SUMIFS`, and skip deleted rows. Then rows an AI adds directly count at once.

## Changes to `Code.gs`

- Keep the current GET and POST behavior when there is no `action`. The live app depends on it.
- Add POST actions: `food.upsert`, `food.delete`, `myfoods.upsert`, `targets.set`, `health.upsert`, `foods.search`, `foods.barcode`.
- Add GET action `nutrition` with `from` and `to` dates.
- Check `SECRET` on every action. Hold the script lock on every write.
- Upsert by ID, so a retry does not make a duplicate.
- Check input: real date, numbers not below zero, known `meal`, sensible limits. Store text that starts with `=` as text, not as a formula.
- Keep the USDA key in Apps Script **Script Properties**. Never commit it.

## Build order

Ship each part alone. Each part must work before the next one starts.

### Part 0: Safety
- Export a backup from the Data tab.
- Copy the Google Sheet and its script. Test against the copy.
- **Done when:** the test copy syncs workouts just like the live one.

### Part 1: Food log
- Add the new tabs and the food, saved food and target actions.
- Add a **Food** tab to the nav: date switcher, calories left, macro bars, four meals, add/edit/delete.
- Add recent foods, saved foods and "copy yesterday's meal."
- Save on the phone first. Queue unsent items in `localStorage` under a new key. Send when online.
- **Done when:** a meal logged offline reaches the Sheet once, and a workout sync does not change it.

### Part 2: Photo logging with an AI
- Add `COACH.md` with the logging rules below. Any AI can follow it.
- The AI adds a row to `food` through its Google Sheets access. The app shows it on next open or refresh.
- The app marks `low` confidence rows so the user can check them.
- **Done when:** a real label photo plus "I ate half" makes one correct row.

### Part 3: Food search
- Use USDA FoodData Central for plain foods and Open Food Facts for packaged foods.
- USDA needs a free key. Default limit: 1,000 requests per hour per IP.
- Open Food Facts limits: 10 searches and 15 product reads per minute per IP. Search on a button tap, not on each key press.
- Open Food Facts asks for a custom User-Agent, so call it from Apps Script. Apps Script uses shared Google IPs, so test for limit errors early.
- Cache results. Save each picked food to `my_foods`.
- Open Food Facts does not promise accurate data. Always let the user edit values. Credit both sources in the app.
- **Done when:** the user can find a plain food and a packaged food, set the amount, and log both.

### Part 4: Apple Health and scale
- A web page cannot read Apple Health. An iPhone Shortcut sends the data to `health.upsert`.
- First check that the scale's app writes weight to Apple Health. Some scale apps do so only when opened.
- An iPhone can block Health reads while it is locked. Do not run the Shortcut at night. Use a trigger that happens with the phone unlocked, such as closing the scale app.
- Send the last 7 days each time. Missed days then fill in by themselves.
- **Done when:** weight and steps arrive for 7 days in a row, with no duplicates.

### Part 5: Dashboard and coach
- Add a **Today** screen as the home screen: calories left, protein, weight trend, steps, sleep, today's workout.
- Add trends for 7, 30 and 90 days: 7-day average weight, calories against target, protein, training volume.
- Show active calories, but do not add them to the food budget by default. Watch estimates can be wrong.
- Extend `COACH.md` with the coach rules below.
- **Done when:** "Am I on track?" gets an answer that matches the numbers in the app.

### Part 6: Barcode scan (later)
- Do not rely on the browser's `BarcodeDetector` in iPhone Safari. Test a JS scanner library on the user's phone.

## Rules for `COACH.md`

**Logging**
1. If a label is visible, use the label. Do not guess.
2. If only the package is visible, look up the exact product. Name the source in `notes`.
3. If there is no label or match, estimate, and set `confidence` to `low`.
4. If the amount eaten is missing, ask. Do not assume one serving.
5. Check the math: `4 x protein + 4 x carbs + 9 x fat` should be near the calories. Fiber and alcohol can explain a gap.
6. Append one row with a new ID. Never edit the `data`, `log` or `daily` tabs.
7. Tell the user what you logged, in one line.

**Coaching**
1. Read `daily` first, then `food` for detail, then `log` for training.
2. Judge weight by the 7-day average, not by one day.
3. Say when days are missing. Do not treat a missing day as zero calories.
4. Watch strength as well as weight.
5. Do not change targets unless the user asks.
6. Do not suggest crash diets. Send medical questions to a doctor.

## Do not break

- Existing workout data, sync and the current `/exec` URL.
- "Reset all data" must not erase food or health data.
- The repo is public. Never commit the secret, the `/exec` URL, the USDA key, or health data.
- After each `Code.gs` change: **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The food search step also needs a new Google permission approval.

## Still open (ask the user when the part starts)

- Part 1: daily calorie and macro targets.
- Part 4: scale brand, and pounds or kilograms.

## Not checked yet

- The live Sheet and live script. Only the repo was read, so the live script may differ from `Code.gs`.
- The Shortcut and the scale on the user's phone.

## Sources

- USDA API guide: https://fdc.nal.usda.gov/api-guide
- Open Food Facts API: https://openfoodfacts.github.io/openfoodfacts-server/api
- Shortcut and scale example: https://dev.to/yukihirokimura/i-automated-my-weight-logging-into-notion-and-gave-myself-a-new-daily-chore-2coa
