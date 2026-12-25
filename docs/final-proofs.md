# Final proofs

What each check proves, and what it does not. Last run: 25 December 2026, on Windows with Python 3.14 and Chrome.

**Stand-ins.** Every automated check uses stand-ins for the voice model, Sarvam and the microphone. Server tests use tones of different pitch as different voices. In the browser tests every recording counts as the same voice, and Chrome's test microphone beeps. So these checks prove the rules around the voice check, not how well a real voice is recognised.

| "Finished means" item | Proof |
|---|---|
| Signed out: pages redirect, APIs return 401 | `test_signed_out_is_401_on_every_private_route` tries every registered route. Browser: "signed-out visitors go to the right sign-in page" opens all 16 private pages |
| A customer gets 403 on any bank API | `test_customer_is_403_on_every_bank_route` tries every bank route. `test_a_forgotten_new_route_is_private` covers routes added later |
| Customer A cannot touch customer B's things | `test_customer_b_cannot_touch_customer_a` (challenge, audio, confirm, cancel), `test_payment_reaches_both_people_and_nobody_else` (reading), `test_the_browser_cannot_choose_the_payer`, `test_live_feed_is_private_and_carries_no_risk_data` (live feed) |
| Signup works, but no payment before voice KYC | `test_signup_creates_a_customer_who_still_needs_kyc`, `test_payment_needs_kyc_then_a_matching_voice` |
| A matching voice pays; both balances and histories are right | Browser: "a customer pays by voice, and both people see it". `test_payment_reaches_both_people_and_nobody_else` |
| A different voice is stopped after 3 tries, no money moves | `test_wrong_voice_is_stopped_after_three_attempts` |
| Sent twice or approved twice moves money once | `test_double_click_makes_one_payment`, `test_simultaneous_responses_settle_once`, `test_many_voice_matches_at_once_move_money_once`, `test_many_decisions_at_once_count_once` |
| Balances, history and waiting payments survive a restart | `test_restart_keeps_balances_history_and_waiting_payments`. Also run by hand: the server process was killed and started again, and both balances, both histories and the waiting payment were the same |
| Customers never receive AML information | `test_live_feed_is_private_and_carries_no_risk_data`, `test_spoken_prompt_uses_sarvam_and_never_mentions_risk`, `test_rejecting_moves_nothing_and_stays_neutral`. The browser payment test searches every screen and live message for AML words |
| The bank approves and rejects, and both are in the audit log | Browser: "bank staff approve and reject held payments, and the log shows both". `test_risky_customer_payment_is_approved_by_the_bank`, `test_rejecting_moves_nothing_and_stays_neutral` |
| The seed creates only two logins and can run again | `test_seed_creates_exactly_two_logins`, `test_seeding_again_changes_nothing`, `test_command_reads_passwords_from_the_environment_and_never_prints_them` |
| Tests, type check and production build pass | `pytest tests`: 175 passed. `npm run test:e2e`: 11 passed. `npx tsc --noEmit` and `npm run build`: no errors |

Not checked: Docker (not installed on this computer), a real deployment, and phones.

## Check the real microphone by hand

You need `SARVAM_API_KEY` and `VOICEPRINT_KEY` in `.env`, the voice model, and a second person. Allow about 15 minutes. Start the server and open http://127.0.0.1:8089.

1. [ ] Open an account at `/signup` and sign in. "Send money" is not possible yet.
2. [ ] Do the voice setup in a quiet room. The page says it can hear you, and accepts your recording.
3. [ ] The home page shows ₹10,000 and your UPI ID.
4. [ ] Pay ₹10 to `priya@demo`. The sentence is read aloud clearly and matches the screen.
5. [ ] Say the sentence. The payment completes and your balance goes down by ₹10.
6. [ ] Pay again, but say different words. It asks you to try again, and no money moves.
7. [ ] Pay again and let the **second person** say the sentence 3 times. The payment is stopped and your balance is the same.
8. [ ] Pay again yourself with some background noise. Note whether it still recognises you.
9. [ ] Pay again and play a phone recording of your own voice. It may be **accepted**: this app does not detect recordings.
10. [ ] Repeat steps 4 and 5 five times. If you are refused often, lower `VOICE_MATCH_THRESHOLD` a little. If step 7 let the other person through, raise it. Restart after each change.
