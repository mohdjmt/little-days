# Little Days

A newborn companion web app for mums. You can install it on your phone, and it works offline.

**Open and install:** https://mohdjmt.github.io/little-days/

- **Today:** baby's day of life, a quick log for feeds, diapers and tummy time, today's focus and what's coming next
- **Duties:** a daily checklist that changes with baby's age, plus a day-by-day timeline from Day 1 to 2 years
- **Milestones:** movement, language, social, learning, feeding, sleep and senses, shown as levels with what comes next
- **Baby's world:** how baby sees you at each stage, hearing, tummy size, fun facts, play ideas and tips
- **Tips:** when to call the doctor, plus tips you can filter by topic and age

Everything is saved privately on the phone. Nothing is sent anywhere.

## Accounts and Coach (optional)
With the private server switched on, the app asks for a username (no password). It adds **Coach**, an AI baby-care assistant that answers questions and keeps a record of weights, temperatures, visits and firsts. Each account is saved as `users/<username>.json` in a private data repository. Setup steps: [SETUP.md](SETUP.md). Server code: [`server/worker.js`](server/worker.js).

## Installing
- **Android (Chrome):** tap **Install** in the bar at the top of the app.
- **iPhone (Safari):** tap Share, then **Add to Home Screen**, then **Add**.

## Updating
Edit the files and push to `main`. Bump `VERSION` in `sw.js` (e.g. `little-days-v2`) so installed apps pick up the change.

General guidance only. It doesn't replace your pediatrician.
