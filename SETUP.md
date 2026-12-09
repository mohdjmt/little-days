# Little Days: private accounts and Coach setup (one time)

Until this is done, the app keeps working as before, with everything saved on each phone. Once it's done, the app asks for a username, Coach appears, and each account's data is saved to your private repository.

**Never paste keys or tokens into a chat or a file in this repository.** They only go into Cloudflare (step D).

A computer makes these steps much easier than a phone.

---

## A. Create the private data repository (1 min)
1. Open https://github.com/new
2. Name: `little-days-data`
3. Choose **Private**
4. Tick **Add a README file**
5. Tap **Create repository**

Each account will be saved there as `users/<username>.json`.

## B. Create a GitHub token for the server (2 min)
This token can only read and write that one private repository.
1. Open https://github.com/settings/personal-access-tokens/new
2. **Token name:** `Little Days server`. Set **Expiration** to 1 year, or to your preference.
3. **Repository access:** choose **Only select repositories**, then pick `little-days-data`.
4. **Permissions:** under **Repository permissions**, set **Contents** to **Read and write**.
5. Tap **Generate token** and copy it (it starts with `github_pat_`). Keep it for step D.

## C. Create an AI key for Coach (3 min)
Use **one** of these. If you already have OpenAI (GPT) API credits, use option 1.

**Option 1: OpenAI (GPT)**
1. Open https://platform.openai.com and sign in.
2. Check that you have API credit under **Settings → Billing**. API credit is separate from a ChatGPT subscription, though some ChatGPT plans include monthly API credits you can claim. Set a monthly budget under **Limits**.
3. Go to **API keys** and choose **Create new secret key**. Name it `Little Days` and copy it (it starts with `sk-`). Keep it for step D.

**Option 2: Anthropic (Claude)**
1. Open https://console.anthropic.com, add some credit under **Billing**, and set a monthly limit under **Limits**.
2. Under **API keys**, choose **Create key**, name it `Little Days`, and copy it (it starts with `sk-ant-`).

## D. Create the Cloudflare Worker, the private server (5 min, free)
1. Sign up at https://dash.cloudflare.com/sign-up (the free plan is enough).
2. Go to **Workers & Pages → Create → Create Worker**, name it `little-days-api`, then tap **Deploy**.
3. Tap **Edit code**. Delete everything in the editor and paste the full contents of
   https://github.com/mohdjmt/little-days/blob/main/server/worker.js
   (the "Copy raw file" button on that page copies it). Tap **Deploy**.
4. Go back to the worker. Open **Settings → Variables and Secrets** and add these five:

   | Name | Type | Value |
   |---|---|---|
   | `USERS` | Text | `Gozeee` |
   | `DATA_REPO` | Text | `mohdjmt/little-days-data` |
   | `ALLOWED_ORIGIN` | Text | `https://mohdjmt.github.io` |
   | `GITHUB_TOKEN` | Secret | the token from step B |
   | `OPENAI_API_KEY` | Secret | your OpenAI key from step C (or `ANTHROPIC_API_KEY` if you chose Claude) |

   Save and deploy.
5. Copy the worker's address. It looks like `https://little-days-api.<something>.workers.dev`.
   Open `<that address>/api/health`: every item under "configured" should say `true`, and "coach" should say `openai` (or `anthropic`).
   Optional: add `OPENAI_MODEL` (Text) to choose a different GPT model. The default is `gpt-6.2-sol`.
6. Send that address to Claude (it isn't secret). It goes into `config.js` and turns on accounts and Coach.

## Free stand-in for Coach (no key)
Until the OpenAI key is added, Coach can run on Cloudflare's built-in AI, which is free up to a daily allowance:
1. In Cloudflare, open **little-days-api → Settings → Bindings → + Add → Workers AI**. Set the **Variable name** to `AI`, then tap **Deploy**.
2. Open **Edit code**, replace everything with the latest
   https://github.com/mohdjmt/little-days/blob/main/server/worker.js and tap **Deploy**.
3. `/api/health` should now show `"coach":"cloudflare"`.

When you later add `OPENAI_API_KEY`, Coach switches to GPT automatically. You can leave the `AI` binding in place.

---

## Day to day
- **Add a person:** edit `USERS`, for example `Gozeee, Sara-2026, Amina-mum`, then save. Give them their username.
- **Remove a person:** delete their name from `USERS` and save. Their file stays in the data repository.
- **See someone's records:** open `little-days-data/users/<username>.json` on GitHub.
- **Usernames work like passwords.** Anyone who knows one can open that account, so pick ones that are hard to guess.
