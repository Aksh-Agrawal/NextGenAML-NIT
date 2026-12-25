# Customer app and bank console: plan

**Status:** waiting for approval. No code written.
**Goal:** one codebase, one address, two separate experiences, with the server deciding every permission.
**Baseline (25 Dec 2026):** 60 backend tests pass, `tsc --noEmit` is clean. The production build was not run.

## 1. How it fits together

- FastAPI serves the exported frontend and the API from one address. All API routes move under `/api`. This also removes a clash: today the API's `/dashboard` hides the old dashboard page.
- One access check is attached to the whole app, covering HTTP and WebSocket. It looks at the path and denies anything it does not recognise, so a forgotten route is private.
- SQLite is the source of truth for money and history. The graph, the ML model and the live statistics stay in memory. On start, settled payments are loaded from SQLite back into the graph and the risk history.
- Existing ML, graph, voice-matching and preset code is kept. `SimulatorService` keeps its pipeline; only its wallet, history and held-payment storage change.

New Python packages: `SQLAlchemy 2.1`, `alembic 1.20`, `pwdlib[argon2] 0.4`. All install on this project's Python 3.14 from ready-made wheels (checked with a dry run). New frontend development package: `@playwright/test`, using the installed Chrome.

## 2. Data model

File: `data/nextgen.db` (ignored by git). Money is whole paise in integer columns. `data/voiceprints.db` and `VOICEPRINT_KEY` stay exactly as they are.

| Table | Main columns | Notes |
|---|---|---|
| `accounts` | `account_id`, name, mobile (unique), upi_id (unique, empty until KYC), `balance_paise` (never below 0), base_risk, kyc_status, frozen, voice_failures, voice_locked_until, is_demo | The wallet is a column here, not a second table |
| `users` | id, role, `login_id` (unique), password_hash, account_id | `account_id` is empty for the bank admin |
| `sessions` | `token_hash`, user_id, expires_at | Only the SHA-256 of the token is stored |
| `transactions` | id, sender, receiver, `amount_paise`, status, `simulated`, remark, idempotency_key, risk details, voice challenge + expiry, mismatches, voice score, timestamps | A held payment is a transaction with a waiting status. Unique on (sender, idempotency_key) |
| `alerts` | id, transaction_id, severity, reason, created_at | Bank only |
| `reviews` | transaction_id (unique), decision, note, decided_by, decided_at | Unique, so there can be only one decision |
| `voice_changes` | account_id, status, requested_at, decided_by, expires_at | requested, approved, used, rejected |
| `reports` | id, account_id, text, created_by, created_at | Only drafts that were really generated |
| `audit_log` | at, actor, action, target, detail | Append only. No secrets, audio or voiceprints |
| `rate_hits` | hashed key, at | Sign-in, signup and payee lookup limits |

### Payment states

```text
customer pays -> pending_voice -> voice matches -> low risk  -> success
                      |                         -> high risk -> under_review -> bank approves -> success
                      |                                                      -> bank rejects  -> rejected
                      -> cancelled / expired / stopped (3 mismatches)
simulated     -> success, failed, or under_review when risky (no voice step)
```

Settlement is one `BEGIN IMMEDIATE` database transaction: move the payment out of its waiting status only if it is still in it, recheck KYC, freeze and balance, debit, credit, save. If any part fails, nothing changes. A second approval finds no waiting payment and moves nothing. Money is not reserved while a payment waits; the balance is rechecked instead.

## 3. Permissions

| Path | Signed out | Customer | Bank admin |
|---|---|---|---|
| `/api/health`, `/api/auth/signup`, `/api/auth/sign-in`, pages and static files | yes | yes | yes |
| `/api/auth/me`, `/sign-out`, `/password` | 401 | yes | yes |
| `/api/customer/*` | 401 | own data only, otherwise 404 | 403 |
| `/api/bank/*` | 401 | 403 | yes |
| `/ws/live` | refused | own events, safe fields | everything |
| Anything else under `/api` | 401 | 403 | 403 |

Page files are public because the frontend is static. They contain no data.

Every state-changing request must carry an `Origin` header that is on the allowed list; the WebSocket has the same check. `/docs` and `/openapi.json` are off unless `API_DOCS=true` on a local machine.

Limits, per 15 minutes: 5 failed sign-ins per ID and address, 20 per address, 5 signups per address. Sessions last 8 hours.

## 4. Routes

**Customer API** (`/api/customer`): `GET summary`, `GET payees`, `GET payees/lookup`, `POST payments`, `GET transactions`, `GET transactions/{id}`, `POST payments/{id}/challenge`, `POST payments/{id}/verify`, `GET payments/{id}/audio`, `POST payments/{id}/cancel`, `GET kyc`, `POST kyc/voice`, `POST voice-change`, `POST voice-change/recording`.

**Bank API** (`/api/bank`): every existing analysis, simulator, upload and report route, plus `GET reviews`, `POST reviews/{id}/approve`, `POST reviews/{id}/reject`, `GET customers`, `GET customers/{id}`, `POST customers/{id}/freeze`, `POST customers/{id}/unfreeze`, `GET voice-changes`, `POST voice-changes/{id}/approve`, `POST voice-changes/{id}/reject`, `GET audit`.

**Pages:** `/` · `/signin` · `/signup` · `/bank-signin` · `/app`, `/app/kyc`, `/app/pay`, `/app/transactions`, `/app/profile` · `/bank`, `/bank/alerts`, `/bank/customers`, `/bank/fund-flow`, `/bank/patterns`, `/bank/behavioral`, `/bank/monitor`, `/bank/reports`, `/bank/simulator`.

**Redirects:** `/dashboard` to `/bank`; `/alerts`, `/fund-flow`, `/patterns`, `/behavioral`, `/monitor` and `/simulator` to the same name under `/bank`; `/sar-report` to `/bank/reports`. The query string is kept. FastAPI does this, so redirects do not work in `next dev`.

## 5. Decisions to check

1. **Voice first, then the bank.** Today a very risky payment goes to review without any voice check, so approving it would settle a payment nobody confirmed by voice. In the plan, the voice must match before a payment can reach the bank. A stopped payment never does.
2. **Generated traffic uses demo accounts only.** Today it draws from everyone, so it would spend Aksh's balance. It will skip every account with a login. The money-laundering preset names `AKSH` directly and will use another demo account. Risky generated payments go to the review queue, marked "Simulated".
3. **Real customer payments will rarely reach review.** Risk is half account risk and half payment signals, so a normal customer stays below about 60 and review starts at 80. The thresholds stay as they are. Review is demonstrated with generated traffic; customer payments under review are proved by tests that set the risk.
4. **Aksh starts `active` if his voiceprint already exists,** otherwise `kyc_pending`. One was enrolled on this machine on 25 December. His balance and risk are set only when the seed first creates him.
5. **Voice change:** the customer enters the password and requests it, the bank approves, then the customer enters the password again and records within 24 hours, once. The old voice works until then. Waiting payments are cancelled when the voice changes.
6. **Voice lock:** 5 mismatches in a row, across payments, lock voice payments for 15 minutes. A match resets the count.
7. **Twilio code is deleted, not disabled.** Nothing reaches it, and unsigned callbacks could settle payments. The operator token goes too.
8. **Jay gets a new demo mobile number.** He and Aksh share one today, and pay-by-mobile needs unique numbers.
9. **Old JSONL history is not imported.** It holds payments made with the old huge balances. The app stops writing those files; they stay in the repository until you decide.
10. **One cookie per browser.** Use a private window to be signed in as a customer and as the bank together.
11. **What the customer is told:** the spoken prompt loses its "possible money laundering" wording, a frozen account sees "Payments from this account are paused. Contact your bank.", and voice scores are shown to the bank only. A receiver hears about a payment only once it settles.

## 6. Files

| Area | New | Changed | Removed |
|---|---|---|---|
| Backend base | `api/db.py`, `api/models.py`, `api/security.py`, `api/audit.py`, `alembic.ini`, `migrations/`, `scripts/seed_users.py` | `api/main.py`, `api/config.py`, `requirements.txt` | |
| API routes | `api/routers/auth.py`, `customer.py`, `bank.py` | `simulator.py`, `reports.py`, `model_info.py`, `health.py`, `upload.py`, `alerts.py` | `voice_auth.py` (moves into `customer.py`) |
| Payments | | `simulator/service.py`, `seed_accounts.py`, `alert_registry.py`, `presets.py`, `api/voice_auth_service.py` | `simulator/ledger.py`, Twilio code |
| Frontend | `src/app/app/*`, `src/app/bank/*`, `signin`, `signup`, `bank-signin`, `components/customer/*`, `components/SessionGuard.tsx` | `lib/api.ts`, `useLiveTransactions.ts`, `WorkspaceNav.tsx`, `VoiceEnrollment.tsx`, `VoiceConfirmation.tsx`, landing components, all old internal links | old page folders (moved), `UpiPhone.tsx`, `VoiceAuthDashboard.tsx` once replaced |
| Tests | `tests/test_auth.py`, `test_route_access.py`, `test_customer.py`, `test_settlement.py`, `test_bank.py`, `test_seed.py`, `nextgen-frontend/e2e/` | `conftest.py` (temporary database), existing simulator and voice tests | |
| Docs and setup | | `README.md`, `.env.example`, `.gitignore`, `Dockerfile.api`, `start.bat` | |

## 7. Phases

Each phase is test-first and ends with the full tests, a code review, a ponytail review, a commit, and a stop.

| Phase | Work | Proof |
|---|---|---|
| 0. Your existing work | Create `feature/customer-bank-split`, then commit the current changes there in groups | `git status` clean except the files left out |
| 1. Foundation | **First:** fix the file-reading hole in the static page route. Then database, migration, seed, sign-in, sessions, CSRF, limits, access check, `/api` paths | Route test over every registered route; seed run twice changes nothing; private files cannot be read |
| 2. Separation | Two layouts, moved pages, sign-in and signup pages, redirects, session cookie in all requests | Browser: signed-out pages redirect; no cross-links |
| 3. Onboarding | Signup, customer ID, voice KYC with microphone check, wallet of ₹10,000, retry on failure | Payment refused before KYC; a customer can enrol only their own voice |
| 4. Payments | Database settlement, pay, voice, receipt, home, transactions, safe live feed | Double send, simultaneous settle, restart, 3 mismatches, voice lock, no AML words in any customer response |
| 5. Bank console | Reviews, customers, freeze, voice changes, audit log, real monitor feed | Approve and reject are both audited; two approvals at once move money once |
| 6. Clean-up | Fake output removed or marked "Not measured", landing claims corrected, docs, full run | Every "Finished means" item with its proof, and a real-microphone checklist |

The old UI cannot sign in between phases 1 and 2, so the frontend is unusable until phase 2 is done.

## 8. Cases the tests must also cover

- Amounts such as `0.001`, negatives, more than two decimals and very large values are refused.
- Mobile numbers typed with `+91`, spaces or a leading zero find the same account.
- The payer is frozen, or spends the money elsewhere, while a payment waits: approval moves nothing and says why.
- The session expires or the user signs out while the live feed is open: events stop.
- The same idempotency key with a different amount is refused, not treated as the first payment.

## 9. Known limits

- The current Render setup has no permanent disk, so SQLite and voiceprints would be lost on each deploy there. A disk is a paid option. Nothing on Render changes in this work.
- The graph is in memory, so the app must run as one server process.
- Existing ML defects from the audit (section 5) are not fixed here unless a phase needs it. The saved model still loads without its account index.
- Voice matching compares voices. It does not detect a good recording or a cloned voice; the one-time sentence only makes that harder.
