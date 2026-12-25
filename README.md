# NextGenAML

A demo bank in two separate parts:

- **Customer app** (`/app`): open an account, set up your voice, and send demo money by speaking a sentence.
- **Bank console** (`/bank`): watch payments, review the risky ones, freeze accounts, look for money-laundering patterns and read the audit log.

It is a prototype with demo money. Do not use it for real payments (see [Known limits](#known-limits)).

## Run it on Windows

You need Python 3.11 or newer and Node.js 20 or newer.

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env
.venv\Scripts\python scripts/setup_voice_match.py
.venv\Scripts\python -m scripts.seed_users
cd nextgen-frontend
npm ci
npm run build
cd ..
.venv\Scripts\python -m uvicorn api.main:app --host 127.0.0.1 --port 8089
```

Then open http://127.0.0.1:8089. After the first setup, `start.bat` does the last steps for you.

- `setup_voice_match.py` downloads the voice model (about 30 MB) and prints the lines to add to `.env`. You add your own `SARVAM_API_KEY`; Sarvam reads the sentences aloud and turns speech into text.
- `seed_users` creates two logins, `bankadmin` and Aksh, and asks for their passwords without showing them. Running it again changes nothing. There are no default passwords.
- Database updates run by themselves when the server starts.

| Who | Sign in at | With |
|---|---|---|
| Customer | `/signin` | Customer ID (shown at signup, or printed by `seed_users` for Aksh) |
| Bank staff | `/bank-signin` | `bankadmin` |

A browser holds one sign-in at a time. To use both sides at once, open one of them in a private window.

### Working on the frontend

`npm run dev` in `nextgen-frontend` serves the pages on port 3000 and calls the API at `http://localhost:8089`. Use `localhost` for both, because the sign-in cookie belongs to one host name.

### Docker

`docker compose up --build` builds the pages and starts the server and Memgraph. Compose keeps the database in a volume. Create the logins with `docker compose exec api python -m scripts.seed_users`.

## How a payment works

1. A new customer records their voice (Voice KYC, demo). This opens a wallet with ₹10,000 and a UPI ID.
2. For each payment the server shows a new sentence. It can be used once and expires after a minute.
3. The words and the voice must both match. Three mismatches stop the payment. Five in a row lock voice payments for 15 minutes.
4. A risky payment (score 80 or more) then waits for bank staff, who approve or reject it with a note. The customer only sees "This payment is being reviewed by your bank."
5. When the money would move, the server checks the balance, the account status and freezes again. The debit, the credit and the record are saved together or not at all.

Customers never receive risk scores, alerts or reasons. Bank staff cannot pay as a customer, play a customer's voice or override a failed voice match.

## Risk scoring

The score combines three things: a model, pattern rules (loops of 3–6 accounts, transfers just below a round limit, accounts that wake up after 30 days) and unusual activity (payments minutes apart, high totals, many receivers).

The model is a scikit-learn boosted-trees classifier. A graph neural network is used instead only if you install PyTorch and PyTorch Geometric, which are not in `requirements.txt`. The console shows what is really scoring at the top right (on a small screen, point at the green dot). The model's accuracy, AUC and speed have **not been measured**.

SAR reports are drafts made from an account's own data. They are not filed anywhere, and the XML is not the official FIU-IND format.

## Settings

Copy `.env.example` to `.env`. Never commit `.env`.

| Setting | Default | Meaning |
|---|---|---|
| `APP_ENV` | empty | `production` makes the sign-in cookie HTTPS-only and hides `/docs` |
| `DATABASE_PATH` | `data/nextgen.db` | Accounts, payments, reviews and the audit log |
| `SESSION_HOURS` | `8` | How long a sign-in lasts |
| `FRONTEND_ORIGINS` | port 3000 on this computer | Other addresses that may call the API |
| `VOICEPRINT_KEY` | none | Encrypts voiceprints. If you lose it, everyone must record again |
| `SARVAM_API_KEY` | none | Your Sarvam key |
| `VOICE_MATCH_THRESHOLD` | `0.6` | Similarity needed. A starting value: tune it with real voices |
| `VOICE_MATCH_MAX_ATTEMPTS` | `3` | Mismatches before a payment is stopped |
| `VOICE_AUTH_MANUAL_REVIEW_THRESHOLD` | `80` | Risk score at which the bank must review a payment |

## Tests

```powershell
.venv\Scripts\python -m pytest tests
cd nextgen-frontend
npx tsc --noEmit
npm run build
npm run test:e2e
```

The browser tests need Google Chrome. They start their own server on port 8099 with a temporary database. All tests use stand-ins for the voice model, Sarvam and the microphone. [docs/final-proofs.md](docs/final-proofs.md) lists what each test proves, and how to check the real microphone by hand.

## Deploying

The server must serve the built pages itself (build `nextgen-frontend`, then start uvicorn), so pages and sign-in cookie share one address. Behind a proxy, start uvicorn with `--forwarded-allow-ips` set to the proxy's address, or the sign-in limits count every visitor as one.

**`render.yaml` still describes the old setup** with two separate addresses. The new sign-in does not work that way, and Render's normal disk is wiped on every deploy, which would delete all accounts and payments. Change it to one service with a permanent disk before you deploy this version.

## Known limits

- The model learns from the `label` column of the transaction file, and an account's own labels also raise its score. High scores for labelled accounts are therefore no proof of accuracy.
- The search for loops of accounts stops after 50 loops, and which 50 it finds can change at each start. Some risk scores therefore change after a restart, even with the same data.
- If you install PyTorch, its model scores nothing after a restart, and the console then shows "Scoring: Rules only".
- Voice matching does not detect recordings or cloned voices, and there is no second factor.
- One server process only: SQLite, live updates and the simulator are not built for several.
- The Monitor's live counters start at zero after a restart. Balances, history and waiting payments do not.
- After a restart the network graph is rebuilt from the newest 20,000 completed payments.

## Folders

| Folder | What is in it |
|---|---|
| `api/` | The server: sign-in, permissions, customer and bank routes |
| `simulator/` | Payments, and the generated demo traffic |
| `ml/`, `graph_db/` | Risk scoring and the transfer network |
| `migrations/` | Database updates |
| `nextgen-frontend/` | The pages, and the browser tests in `e2e/` |
| `tests/` | Server tests |

The other `.md` files in the main folder and in `reports/` were written before the customer app and bank console were separated. Where they differ, this README is right.
