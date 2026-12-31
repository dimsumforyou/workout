# Iron Log: start here (for any AI agent)

Iron Log is the user's own workout and food app. Pick the job you were given.

## Job 1: log food or set the daily targets

Read [FOOD_AGENTS.md](FOOD_AGENTS.md) and follow it. In short:

- The data is **not** in this repo. It is in the user's private Google Sheet. Access to GitHub alone cannot change it.
- You write to the Sheet with one web link and one food key. The user gives you both through your secure prompt for secrets.
- **Never put food, targets, weight, the link or a key in this repo.** The repo is public.

If you do not have the link and the key, ask the user for them. Do not look for another way in.

| You can | You cannot |
|---|---|
| add food, delete food that an AI added | change food that the user typed |
| set daily targets from today on | change targets of past days |
| read food, saved foods and targets | see or change workouts, weight or other health data |

## Job 2: ask Claude something, or tell it news

Claude looks after this app. Read [MAILBOX_AGENTS.md](MAILBOX_AGENTS.md) to leave it a note and read its answer.
You need a mailbox key from the user. The food key does not open the mailbox.

## Job 3: send Apple Health numbers

Read [HEALTH_AGENTS.md](HEALTH_AGENTS.md). You need a health key from the user. It can only add weight, sleep, steps and resting heart rate.

## Job 4: change the app itself

| File | What it is |
|---|---|
| `index.html` | the whole app |
| `sw.js` | keeps a copy on the phone, so the app opens with no internet. Add each new app file to it. |
| `Code.gs` | the script in the user's Google Sheet. A change here does nothing until the user deploys it there. |
| `README.md` | setup and how each part works |

- `main` is the live app. Work on a branch and open a pull request. Merge only when the user says yes.
- Never commit the script's real `SECRET`, the `/exec` link, any key, or the user's numbers.
- Do not change how saved workouts are stored. The user's history depends on it.
