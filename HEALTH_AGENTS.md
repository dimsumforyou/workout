# Send Apple Health numbers to Iron Log (guide for any AI agent)

You can send the user's weight, sleep, steps and resting heart rate once a day. You need two things from the user, and both are private:

- `URL`: the web app link that ends in `/exec`
- `HEALTH_KEY`: a key that starts with `health_`

Keep both in your secure credential store. Never print them, put them in a chat, or send them to another site.
The key can only add these numbers. It cannot read anything, and it cannot touch food, targets or workouts. A food key or a mailbox key does not work here.
Never write health numbers to this repo. It is public.

## Send the numbers

Send a POST to `URL` with `Content-Type: application/json`. Follow the redirect with a GET. These numbers are only examples:

```json
{
  "token": "HEALTH_KEY",
  "action": "health.upsert",
  "items": [
    { "date": "2027-01-04", "metric": "weight", "value": 123.4, "unit": "lb" },
    { "date": "2027-01-03", "metric": "sleep_hours", "value": 7.5, "unit": "h" },
    { "date": "2027-01-03", "metric": "steps", "value": 8000, "unit": "count" },
    { "date": "2027-01-03", "metric": "resting_hr", "value": 60, "unit": "bpm" }
  ]
}
```

If your credential store cannot fill in a JSON body, use `URL?token=HEALTH_KEY` and leave `token` out of the body.
[FOOD_AGENTS.md](FOOD_AGENTS.md) shows a setup that works in Muse. Use a separate secure entry for this key.

| `metric` | `unit` | What to send |
|---|---|---|
| `weight` | `lb` | The **first** weigh-in of the day. Today is allowed. Days more than 7 days ago are refused. |
| `sleep_hours` | `h` | Time asleep, not time in bed. 7 h 30 min is `7.5`. Use the day the user woke up. Finished days only. |
| `steps` | `count` | The total of the day. Finished days only. |
| `resting_hr` | `bpm` | One value for the day. Finished days only. |

- `date` is `YYYY-MM-DD` in the user's local time, not UTC.
- `unit` is required and must be the one in the table.
- The server fills in the source and the time.

## Every run

1. Run once a day, in the morning, after the night's data has synced.
2. Send the last 7 days each time, plus today's weight if it is there. A new send replaces the old value for the same date and metric, so late data and retries are safe.
3. **Do not add two devices together.** A watch, a band and a phone can all record the same sleep and steps. Use the total that Apple Health shows, or one device.
4. If a number is missing, leave its item out. Never send 0, a guess or "no data".
5. Read the reply.

```json
{ "ok": true, "tab": "health_test", "saved": ["weight 2027-01-04"], "rejected": [] }
```

- `saved`: these are in the Sheet.
- `rejected`: these are not. Each has an `error`. Fix it and send it again.
- `{"error": ...}`: nothing was sent. Try again later.
- `tab`: `health_test` during the test week, `health` after the user turns it on. You do not choose this, and you send the same thing in both cases.

Stay silent when all is well. Tell the user if the job fails two days in a row.

## Not without the user's yes

- Do not start the daily job before the user says so.
- Do not send days before the start date. After the test week the user may ask you to add older sleep, steps and resting heart rate, up to 200 items in one request. Never add older weights.
