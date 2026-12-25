# NextGenAML: feature and workflow audit

**Reviewed:** 16 December 2026  
**Scope:** the current `C:\folder\NextGenAML` working folder, including its uncommitted changes.  
**Purpose:** distinguish features that do useful work from partial workflows, demonstrations, and unsupported claims.

## 1. Overall assessment

**NextGenAML is a functional AML analysis prototype with a working transaction simulator. It is not yet a complete operational AML platform.**

The strongest real capabilities are transaction CSV ingestion, transaction graph construction and exploration, chronological playback, account filtering, rule-based signals, behavioral history analysis, simulated wallet settlement, and WebSocket delivery. These capabilities execute code against supplied or generated transactions and produce useful results.

Several other features look more complete than their underlying workflow. The most significant examples are the randomly generated Monitor feed, synthetic dashboard network connections, the mislabeled AUC card, hardcoded model performance, predefined voice-match outcomes, a static report catalog, and unsupported claims about Gemini, KYC matching, and regulatory submission.

Some implemented components also have defects that prevent a reliable end-to-end claim. In particular, a saved classifier loads without rebuilding the account index, bulk dormant detection returns too early, and malformed CSV uploads can replace the saved dataset before validation finishes.

There are two important distinctions:

- **A simulation can have real engineering value.** The UPI simulator really changes its local wallets, updates the graph for successful payments, writes records, and broadcasts events. It does not move bank funds.
- **Implemented code may contribute little to the final result.** The adaptive fusion gate loaded successfully, but enabling it changed **0 of 525 final account scores** in the current dataset after fresh model initialization. Behavioral scores are computed, but they are not inputs to the main risk or payment-routing engines.

No feature is certified here as production ready. “Working” below means the stated local scope has an implementation and supporting evidence; browser interaction and live external services were not validated.

## 2. What was actually verified

| Check | Observed result | What this establishes |
|---|---|---|
| Existing automated suite | **42 passed**, one pytest warning | Existing wallet, simulator, graph insertion, voice orchestration, and behavioral tests pass. |
| Frontend production build | **Passed**, including TypeScript checks and static page generation | The current frontend compiles and exports. Linting is explicitly skipped by build configuration. |
| Read-only API probes | **31 routes returned HTTP 200** against a manually initialized local pipeline | Routes respond with the current dataset; this does not establish the correctness of every field. |
| Main transaction CSV upload | Valid four-row labeled CSV accepted; CSV and model saved to temporary paths | The upload-to-rebuild workflow executes successfully for a supported example. |
| Current configured dataset | **5,750 transactions, 525 accounts, 5,562 directed account pairs** | These are actual local dataset counts, not the landing page's scale claims. |
| Dataset labels and dates | 4,500 rows labeled `0`, 1,250 labeled `1`; January–May 2025 | Many displayed suspicious indicators can be derived from existing labels and historical data. |
| Available ML runtime | Python 3.14.5; scikit-learn available; **PyTorch and PyG absent** | This environment uses the gradient-boosted classifier fallback, not a running GNN. |
| Effective configuration before test overrides | Voice enabled; voice mock mode enabled; ledger replay disabled; adaptive fusion enabled | These are the folder's effective settings at audit time. |

Tests and probes redirected simulator ledgers and upload/model writes to temporary locations. No live payment, phone, Sarvam, Gemini, or Memgraph operation was performed. The full application lifespan was deliberately not invoked because it includes a Memgraph synchronization that clears and rebuilds database contents.

Evidence files:

- [Targeted probe results](C:/folder/NextGenAML/reports/feature_audit_evidence.json)
- [Existing test results](C:/folder/NextGenAML/reports/feature_audit_tests.txt)
- [Frontend build results](C:/folder/NextGenAML/reports/feature_audit_build.txt)
- [Probe execution log](C:/folder/NextGenAML/reports/feature_audit_probes.txt)
- [Reproducible local probe script](C:/folder/NextGenAML/reports/verify_feature_audit.py)

## 3. Feature inventory

Status meanings:

| Status | Meaning |
|---|---|
| **Working within scope** | A real local workflow exists; its stated scope has test or runtime support. |
| **Partial / mixed** | Real implementation exists, with a missing step, misleading output, or material limitation. |
| **Demo / showcase** | Output is illustrative, hardcoded, synthetic, or only changes local presentation. |
| **Conditional** | Integration code exists, but its live operation was not verified or its normal path does not reach it. |
| **Claim only** | No corresponding executable workflow was found in the reviewed application code. |

### Data, graph, and investigations

| Feature | Assessment | Actual workflow and value | Limitation |
|---|---|---|---|
| Transaction CSV upload | **Partial / mixed** | Upload → save CSV → rebuild graph/features → initialize classifier → save model → recompute scores. A valid example passed. | Validation is incomplete and occurs partly after replacement of the saved dataset; training and dormant-detection edge cases can fail. |
| Graph construction and pair aggregation | **Working within scope** | Builds a directed NetworkX graph and aggregates amounts/counts for repeated sender–receiver pairs. | Pair aggregation is not proof that the same funds traversed a complete laundering chain. Bulk suspicious-edge aggregation has a bug. |
| Account search, sorting, filtering, pagination | **Working within scope** | Accounts are scored from the loaded graph and filtered through real API routes; the UI consumes those routes. | Some status and volume labels imply more than the implementation supports. |
| Full graph and account neighborhood | **Working within scope** | API returns actual graph nodes and links; Fund Flow renders them with D3. | The overview requests a limited graph, not every account. Selection is based on label ratio before enrichment with composite risk. |
| Fund Flow playback | **Working within scope** | Fetches chronological transactions with pagination, then builds the displayed flow transaction by transaction. | It is replay of stored history, not an external bank feed. Browser controls were traced and build checked, not manually exercised. |
| Account timeline API | **Working within scope** | Reconstructs incoming/outgoing transactions from the loaded ledger with dates and amounts. | Alert/verified labels depend on input transaction labels. No separate full investigation case lifecycle is stored. |
| Account explanation | **Partial / mixed** | Returns model/rule signals, graph edges, and threshold-based recommendations for an account. | It is a rule summary, not learned attention, SHAP, or a causal explanation. Some Fund Flow side-panel bars are fabricated proxies. |
| Dashboard totals and volume trends | **Partial / mixed** | Transaction counts, volumes, and monthly aggregations are derived from real loaded records. | Suspicious volume, flagged counts, and risk distributions rely heavily on CSV labels and have aggregation issues. |
| Dashboard mini network | **Demo / showcase** | Uses real account IDs/risk values as nodes and provides navigation to Fund Flow. | Its connections and edge weights are invented in the browser. It does not establish actual relationships between those accounts. |
| Dashboard “Model AUC score” | **Demo / misleading metric** | Reads the average system risk, with a fallback of 82.4. | Neither value is a calculated ROC-AUC measurement. |

### Detection and machine learning

| Feature | Assessment | Actual workflow and value | Limitation |
|---|---|---|---|
| Circular flow detection | **Working within scope** | NetworkX cycle search finds directed cycles, normally 3–6 accounts; the Patterns page consumes real results. | No chronological or amount-preservation test establishes true round-tripping. Results are capped, normally at 50 cycles. |
| Structuring detection | **Partial / mixed** | Checks repeated payments at 90–100% of configured amount thresholds and tests their overall time span. | It does not scan rolling windows; an old matching payment can hide a recent suspicious cluster. |
| Dormant activation detection | **Partial / defective** | A targeted per-account helper really checks historical gaps. | The bulk detector returns after the first eligible account and can return `None`. Default is 30 days, unlike the landing page's 180-day claim. No large-reactivation-amount requirement is enforced. |
| Velocity, amount, fan-in/fan-out, layering, shared-device/IP, location signals | **Partial / mixed** | Concrete heuristic rules run in the risk/simulator code and affect scores when their inputs are available. | Several depend only on simulator session history or submitted metadata. They are not independently validated AML classifiers or trusted device/geolocation feeds. |
| Scikit-learn fraud classifier | **Partial / mixed** | A gradient-boosted classifier can train on labeled account features and contribute to scores. | Same-history labels are used in training and blended directly into predictions; reload and unlabeled-data behavior are defective. |
| GraphSAGE | **Conditional / incomplete lifecycle** | A three-layer `SAGEConv` model and training/inference branch exist. | PyTorch/PyG are absent locally and absent from the main requirements file. Training uses the whole graph; graph/tensor rebuild and unseen-node handling are incomplete. |
| LineMVGNN | **Partial implementation; overstated claim** | An optional two-layer SAGE model concatenates source and target embeddings to classify edges. | No actual line-graph transformation, distinct multi-view pipeline, or attention module appears in that implementation. It was not runnable in this environment. |
| Main composite risk scoring | **Partial / mixed** | Combines classifier, pattern, and anomaly signals into an account score and status. | Final scoring takes the maximum of fusion, static, and additive formulas. The score is not established as a calibrated probability. |
| Adaptive fusion gate | **Implemented; no observed final-score contribution** | Checkpoint loading and per-account weight prediction are real. | Enabled versus disabled produced identical rounded final scores for all 525 current accounts after fresh initialization. Its reported weights do not fully explain the final max-based score. |
| Attention weights and prediction confidence | **Demo / proxy outputs** | Endpoints return numerical fields with these names. | “Attention” is the same score repeated three times. Confidence is a formula based on distance from 0.5, not an estimated reliability measure. |
| Model accuracy / precision / recall / F1 / training date | **Demo / hardcoded outputs** | `/model/info` supplies fixed values according to installed-library availability. | Values do not come from evaluation of the currently loaded model or dataset. |
| KYC–transaction mismatch | **Claim only** | Present in landing text and selectable report typologies. | No customer KYC profile ingestion, identity/income/occupation comparison, or implemented mismatch detector was found. |

### Behavioral analysis

| Feature | Assessment | Actual workflow and value | Limitation |
|---|---|---|---|
| Behavioral history profiles | **Working within scope** | Computes sender-account EWMA baselines, amount deviations, inter-arrival changes, cross-bank/payment-format signals, tiers, and transaction timelines. | It is statistical/heuristic analysis; its output is not proof of laundering. Receive-only accounts do not get equivalent sender histories. |
| Independent behavioral CSV upload | **Working within scope** | Normalizes supported column variants, preserves string identifiers, validates data, stages file replacement, and refreshes profiles. Existing integration test covers upload, isolation, and reload. | This is a separate analysis dataset; uploading it does not replace the main transaction graph. |
| Behavioral enrichment of graph/accounts | **Working within scope** | Graph/account responses add profiles computed from the main graph history. | The independent behavioral upload may show different results from graph enrichment because the sources intentionally differ. |
| Behavioral effect on main risk/payment routing | **Not integrated** | Profiles add analyst context in responses and UI. | `RiskEngine` and simulator transaction routing do not consume the EWMA behavioral score. Changing only the behavioral upload does not change the main risk score. |
| Candidate behavioral transaction scoring | **Partial / backend capability** | API compares a candidate amount/bank/payment format against an existing baseline without settling a transaction. | No timestamp input supports genuine candidate frequency measurement; the candidate frequency term is an amount-based shortcut. The current behavioral page has no candidate scorer form. |

### Alerts, payments, and voice

| Feature | Assessment | Actual workflow and value | Limitation |
|---|---|---|---|
| Account alert queue | **Working within scope** | `/alert` filters scored accounts by threshold; the UI sorts and links to investigation/reporting. | These are account score snapshots, not persisted alert cases with assignees or decisions. |
| Clear selected alerts | **Demo / presentation only** | Hides selected account IDs in a React state set. | No backend decision is recorded. Clearing is lost when the component is remounted/reloaded. |
| Manual Monitor transaction scoring | **Partial / mixed** | API checks existing endpoint-account predictions and amount rules, returning a response. | Does not ingest, settle, persist, or create a real transaction alert. Probe left the ledger at 5,750 rows. |
| Monitor live feed and throughput | **Demo / showcase** | Browser periodically chooses account IDs from alerts and constructs display entries. | Amounts, peers, and throughput points are random; uptime is page-open time. It is not connected to `/ws/live`. |
| UPI phone and wallet payment | **Working within simulation** | Resolves seeded users → checks balance/risk → settles or holds → updates graph if successful → writes history/ledger → broadcasts. Existing tests cover balance movement and insufficient funds. | Eleven seeded accounts and in-memory balances; no UPI network, bank core, or external payment authorization. |
| Scenario presets and stream controls | **Working within simulation** | Nine scenario generators pass transactions into the same service; start/pause/resume/stop code exists. | Selected TPS is a target, not a measured throughput guarantee. Risk holds can prevent a generated pattern from reaching the settled graph. |
| WebSocket live transaction delivery | **Working within scope** | Real server events flow through `/ws/live`; a test checks ping/pong and payment push. Frontend has reconnect and HTTP catch-up logic. | Best-effort delivery with process-local state, not a durable event queue. |
| Simulator history, ledger, alerts, live stats | **Partial / mixed** | Session filters/pagination, JSONL append, alert records, and measured recent-attempt rate are implemented. | New service starts with empty history/alerts/stats and reset balances. File persistence alone does not restore the full session. |
| Hold and confirm/cancel payment | **Working within simulation** | Held payments leave balances unchanged; approval settles once, cancellation withdraws. Existing tests exercise these state transitions. | Pending confirmations/results are in memory. Fund “hold” is delayed settlement, not a reserved wallet balance. |
| Browser microphone + Sarvam warning/transcription | **Conditional** | Browser records microphone input; API sends TTS/STT requests; recognized words feed confirm/cancel classification. Provider request/response handling is tested with mocks. | No live provider or microphone run was performed. Keys, browser permissions, and successful external responses are required. |
| Speaker identity / voiceprint matching | **Demo / showcase** | `AKSH` is predefined as matched and `JAY` as mismatched; SVG waveforms illustrate the outcome. | No voice enrollment, speaker embedding, biometric comparison, or liveness workflow was found. |
| Automated Twilio phone verification | **Conditional / disconnected normal path** | Call creation, TwiML, callbacks, and retry helpers exist. | New holds default to browser transport; call initiation returns immediately for browser confirmations. Setting credentials alone does not connect the ordinary hold workflow to a phone call. |
| Manual review for very high-risk payments | **Partial / incomplete** | A score at or above the configured threshold holds the payment with `manual_review` status and creates an alert. | This branch creates no `VoiceConfirmation` and no analyst approve/reject settlement endpoint. A complete resolution workflow is absent. |

### Reports, presentation, and deployment

| Feature | Assessment | Actual workflow and value | Limitation |
|---|---|---|---|
| SAR narrative generation | **Working as a basic draft** | Backend inserts actual score/account totals into a deterministic text template. | No LLM is called; no saved report lifecycle, reviewer approval, or filing occurs. Unknown accounts are not rejected. |
| XML preview, copy, download | **Partial / mixed** | Browser builds an XML string from the draft and selected typologies, then downloads a real file. | Bank name/registration edits do not affect XML; typologies are manually chosen; no schema validation is implemented. |
| Report catalog and report statistics | **Demo / showcase** | API returns five predefined report entries and a constant verified-report count. | No corresponding stored report files/records are looked up. Generation does not add a catalog record. |
| Gemini / LangChain SAR workflow | **Claim only** | Configuration fields, documentation, and landing labels refer to these tools. | No corresponding inference/generation call was found in the application. An API key alone does not enable this advertised workflow. |
| FIU-ready regulatory submission | **Claim only** | XML is branded as FIU-IND and contains fixed reporting-entity values. | No demonstrated schema conformance, submission integration, acknowledgement, or approved filing workflow. Treat output as a draft XML export. |
| Landing page metrics and preview | **Demo / showcase** | Static sales content, canned alert examples, and animated visualizations. | Precision, latency, scale, stack, and compliance claims are not measurements from the running system. |
| Themes and navigation | **Implemented UI functionality** | Theme changes update the document and local storage; navigation links connect the actual pages. | These improve usability and presentation; they do not add detection evidence. |
| Health/status presentation | **Partial / inconsistent** | Health route returns counts and graph/model loaded booleans. | Overall status is always `healthy`; Topbar checks for `ok`, so it can remain “Checking system.” “GNN Model Ready” can label the sklearn fallback or an untrained loaded flag. |
| Memgraph integration | **Conditional** | Optional Neo4j-driver connection and full/incremental Cypher write synchronization exist. | Detection/query serving uses NetworkX. No live DB verification was done; main CSV replacement does not perform a full Memgraph resync. |
| Prometheus / GPU optimization claims | **Claim only in the active pipeline** | `/metrics` exists as a JSON endpoint. | No Prometheus exporter, NeighborLoader, AMP/FP16 training, GradScaler, or CUDA device placement was found in the active code. |
| Render deployment configuration | **Present; deployment unverified** | Separate API/static frontend build/start settings exist. | No live deployment was tested. The default API requirements select the fallback ML route and mutable files lack demonstrated durable hosting. |
| Docker and Windows start script | **Incomplete / stale** | Files provide deployment scaffolding. | Dockerfile omits the required `simulator` package; Windows launcher references a missing Streamlit dashboard. |

## 4. Real workflow boundaries

### A. Historical transaction analysis

```text
Transaction CSV
  -> main upload API
  -> saved transaction file
  -> NetworkX graph + account features
  -> classifier initialization + pattern rules
  -> composite account scores
  -> dashboard, account alerts, Fund Flow, explanations, SAR draft
```

This is a real implemented pipeline, with validation, model lifecycle, scoring, and aggregation defects described below. The “live” dashboard label does not make the historical CSV an external real-time feed.

### B. Behavioral workspace

```text
Main graph history OR independent behavioral CSV
  -> column normalization
  -> sender history baselines + deviation scoring
  -> behavioral tiers, factors, charts, profile API
```

This has useful standalone analysis value. Its output currently stops at analytical context. There is no downstream connection that makes its EWMA score change the main AML score or the payment hold decision. Graph enrichment always uses graph history; the behavioral workspace can use its independent upload.

### C. UPI simulation

```text
Manual demo payment / random generator / preset
  -> seeded local account resolution and balance check
  -> existing-account risk + transaction heuristics
  -> settle / browser voice hold / manual-review hold / failure
  -> successful settlements update wallets and graph
  -> history + JSONL records + WebSocket event
```

Browser confirmation can complete the held-payment branch. Manual-review holds currently have no equivalent completion path. All balances and transfers belong to the local simulator.

### D. Monitor page

```text
Account alert snapshots
  -> random browser selection of account pairs and amounts
  -> animated feed and random throughput chart
```

This is a display demonstration. It is separate from the functioning simulator WebSocket pipeline. The manual scorer on the same page is a real API call, but it does not ingest a payment.

### E. SAR export

```text
Account ID
  -> backend fetches actual account score and totals
  -> fixed narrative template
  -> browser adds manually selected typologies and fixed entity metadata
  -> XML preview / clipboard / file download
```

There is useful draft generation here. Gemini, report storage, regulatory schema validation, and submission are absent from this chain.

## 5. Confirmed defects and their effect on outputs

### 5.1 Saved-model reload silently removes classifier contributions

**Priority: highest.**

On startup, the application loads the graph, then prefers `saved_models/aml_model.pt`. In the sklearn load branch, the classifier is deserialized and marked loaded, but `build_features()` is not called to rebuild `_account_index`. `predict()` returns early for every unindexed account.

The audit loaded the existing checkpoint successfully. It reported `is_loaded = true`, **0 indexed accounts**, and **0 nonzero account predictions**. Fresh initialization indexed all 525 accounts and produced nonzero rounded predictions for 484 of them.

**Effect:** a first training/upload session and a restart can produce different risk behavior. A green model-ready indicator does not establish that classifier predictions are being used. Pattern and anomaly rules can still produce risk scores, masking the failure.

The optional torch load branch also does not reconstruct `_pyg_data`. The local executable failure was verified on the sklearn path.

Evidence: [model loading](C:/folder/NextGenAML/ml/inference.py:219), [prediction early return](C:/folder/NextGenAML/ml/inference.py:150), [startup](C:/folder/NextGenAML/api/main.py:61), probe key `saved_model_reload`.

### 5.2 Unlabeled data can look like a trained model

Missing transaction labels are filled with zero. When there are no positive account labels, the fallback classifier is not fitted. Nevertheless, initialization marks the model loaded and prediction returns seeded random probabilities before blending.

The unlabeled-upload probe returned HTTP 200 with **`model_loaded = true`, `model_fitted = false`**. A controlled unlabeled account still received a numerical prediction. Conversely, an all-positive training fixture raised a `ValueError` because the classifier needs two classes.

**Effect:** acceptance of an unlabeled CSV does not mean the system trained a fraud detector. Label availability and model capability need explicit states.

Evidence: [fallback initialization](C:/folder/NextGenAML/ml/inference.py:141), [unfitted predictions](C:/folder/NextGenAML/ml/model.py:99), probe keys `unlabeled_main_upload`, `unlabeled_training_probe`, `all_positive_training_probe`.

### 5.3 Bulk dormant detection is incomplete

The cache assignment and `return results` are inside the account loop. The function stops at the first account with sufficient transaction history. If all accounts have fewer than two transactions, it falls through and returns `None` instead of a list.

In a controlled fixture, **four accounts had 90-day gaps**. All four targeted helpers returned true; the bulk detector returned **one result**. A separate one-transaction fixture returned `None`.

**Effect:** the Patterns page and full pattern computation can miss dormant accounts; sparse datasets can also fail pattern iteration or response validation. Set iteration makes which account is considered first unstable.

Evidence: [bulk dormant detector](C:/folder/NextGenAML/graph_db/manager.py:584), [pattern integration](C:/folder/NextGenAML/ml/risk_engine.py:123), probe keys `dormant_multi_account_probe`, `dormant_no_repeat_history`.

### 5.4 Structuring is not a rolling-window detector

The detector gathers every historical transaction near a threshold, then compares the earliest and latest matching timestamps. It does not search for suspicious subgroups within the requested window.

A fixture had two payments of 9,500 one minute apart, plus an older payment of 9,500. For a 10,000 threshold and 60-minute window, **zero patterns were returned**.

**Effect:** an unrelated older payment can suppress a real recent cluster. Thresholds are hardcoded/configurable numerical rules; this audit does not establish their regulatory suitability.

Evidence: [bulk structuring](C:/folder/NextGenAML/graph_db/manager.py:539), [incremental helper](C:/folder/NextGenAML/graph_db/manager.py:335), probe key `structuring_rolling_window_probe`.

### 5.5 CSV replacement is not atomic and leaves stale account features

The main upload route validates headers, then writes the uploaded bytes to the configured dataset before timestamp/numeric parsing, model training, and pattern computation complete. An invalid timestamp produced **HTTP 500 and replaced the saved dataset with the invalid file** in the temporary-path probe.

Separately, `_compute_account_features()` does not clear old accounts. After replacing an A/B graph with an X/Y graph, there were **two graph accounts but four feature-cache entries**.

**Effect:** failed uploads can leave a bad dataset for the next restart. Removed accounts can remain in feature-derived counts and lookups. The independent behavioral upload has better staged replacement and should not be confused with the main route.

Evidence: [main upload](C:/folder/NextGenAML/api/routers/upload.py:19), [feature-cache update](C:/folder/NextGenAML/graph_db/manager.py:84), probe keys `invalid_timestamp_upload`, `csv_replacement_feature_cache_probe`.

### 5.6 Suspicious graph volume is not a reliable transaction-level total

During bulk graph construction, `is_suspicious` is set from the first transaction on an account pair. Later rows increase amount/count without updating that flag. Statistics then sum the full amount of flagged edges.

In the fixture, a normal payment of 100 followed by a suspicious payment of 200 on the same edge produced **suspicious volume 0**, although labeled suspicious volume was 200. If the first row is suspicious, benign payments on that edge can instead be included in the suspicious total. Incremental insertion uses an OR update, which differs from bulk loading.

**Effect:** suspicious-volume cards, edge filters, and explanations can disagree with transaction labels and with one another.

Evidence: [bulk edge aggregation](C:/folder/NextGenAML/graph_db/manager.py:58), [statistics](C:/folder/NextGenAML/graph_db/manager.py:615), probe key `mixed_label_edge_probe`.

### 5.7 New or unknown accounts can receive misleadingly safe results

An unindexed account returns zero from classifier inference. The public `/predict` route then constructs its own confidence field from the final score.

An unknown account received **HTTP 200, fraud probability 0, risk level low, confidence 0.95**. A newly inserted node also returned a zero classifier prediction before index refresh.

**Effect:** “unknown” can be presented as a confident low-risk finding. This does not implement the advertised zero-shot inference on unseen accounts.

Evidence: [inference early return](C:/folder/NextGenAML/ml/inference.py:150), [public prediction wrapper](C:/folder/NextGenAML/api/routers/predictions.py:15), probe keys `unknown_account_prediction`, `unseen_node_prediction_before_index_refresh`.

### 5.8 Simulator records survive on disk; the working session does not

Constructing a second service against the same ledger retained the file's one record but returned **zero history items and reset wallet balances**. Alert registries, stats, pending confirmations, and confirmation-result caches are also initialized in memory.

Optional startup replay inserts successful ledger records into the graph; it does not reconstruct all wallet, history, alert, and voice state. Replay is disabled in the current configuration.

**Effect:** this is an effective session-based simulator, not a durable financial ledger or complete restart recovery workflow. Stats record payment attempts, including failed/held ones; settlement after voice confirmation does not recompute all earlier traffic/risk statistics.

Evidence: [service initialization](C:/folder/NextGenAML/simulator/service.py:91), [replay](C:/folder/NextGenAML/simulator/service.py:224), [stats recording](C:/folder/NextGenAML/simulator/service.py:49), probe key `simulator_new_service_same_ledger`.

### 5.9 Manual review can hold payments indefinitely

The high-risk branch sets `manual_review` and creates an alert, but does not create an entry in the voice confirmation queue. The analyst UI only resolves confirmation IDs from that queue. No separate manual-review decision endpoint was found.

**Effect:** escalation is implemented; investigation-to-approval/rejection completion is missing.

Evidence: [risk routing](C:/folder/NextGenAML/simulator/service.py:355), [analyst queue](C:/folder/NextGenAML/nextgen-frontend/src/components/VoiceAuthDashboard.tsx:18), [voice endpoints](C:/folder/NextGenAML/api/routers/voice_auth.py).

### 5.10 Packaging and startup instructions do not match the application

`Dockerfile.api` copies `api`, `graph_db`, `ml`, ingestion, and training, but omits `simulator`; `api/main.py` imports that package unconditionally. The image also does not copy the configured `data/uploaded_transactions.csv`. These are source-level packaging gaps; no Docker build was run.

`start.bat` and README instructions still launch `dashboard/app.py` through Streamlit and refer to `ingestion/ingest_amlsim.py`. Those files are absent. The current frontend is Next.js, and the current ingestion module is `ingestion/ingest.py`.

The static export only pre-generates `/fund-flow/demo-account` for the dynamic account route. The query-string route `/fund-flow?account=...` is the practical general account route used by current navigation; arbitrary `/fund-flow/<id>` paths are not generally exported.

Evidence: [Dockerfile](C:/folder/NextGenAML/Dockerfile.api), [Windows startup](C:/folder/NextGenAML/start.bat), [dynamic route generation](C:/folder/NextGenAML/nextgen-frontend/src/app/fund-flow/[accountId]/page.tsx:5), frontend build log.

## 6. Outputs that should be relabeled or removed from analytical claims

| Current output / label | Actual implementation | Honest interpretation |
|---|---|---|
| “Model AUC score” | Average account risk; 82.4 fallback, also used when the risk average is zero | Average risk, or unavailable; not model AUC. |
| 93% precision and ~12 ms landing metrics | Static landing constants | Demonstration/target figures until independently measured. |
| `/model/info` accuracy, precision, recall, F1, training date | Fixed values; e.g. fallback accuracy 0.92 and date 2026-03-09 | Placeholder metadata, not evaluation of the current checkpoint. |
| `/metrics` and monitor latency 12.4 ms | Numeric constant | Placeholder. Actual simulator latency is logged separately, without establishing this figure. |
| Prediction attention weights | Same score repeated three times | Display proxy; not learned attention. |
| Prediction confidence | `min(0.95, 0.5 + abs(score - 0.5))` | Distance-from-midpoint proxy; not measured confidence. |
| Fund Flow “Structuring” bar | Fixed 0.35 | Showcase bar, not the detector result for the selected account. |
| Fund Flow “Velocity” / “Temporal Anomaly” bars | Overall prediction × 0.8; risk score ÷ 200 | Rescaled overall scores, not independent feature measurements. |
| Dashboard mini network edges | Synthetic connections among real alert accounts | Illustrative network only. |
| Fund Flow mini-map | Grid positions with random offsets | Decorative account overview, not a true graph viewport map. Random force-layout starting coordinates elsewhere are normal visualization behavior and do not make actual graph edges fake. |
| Monitor feed, throughput, uptime | Random generated entries/chart points; browser elapsed time | UI simulation, not bank traffic or backend uptime. |
| Dashboard recent-activity pattern | Every listed labeled suspicious row gets the same structuring description | Generic text, not a detected per-transaction typology. |
| `volume_30d` | Total sent plus received over all loaded history | Historical total, not an enforced 30-day window. |
| “Active cases” and account status “Verified” | Counts and threshold labels from current scores | Risk bands, not opened investigation cases or completed verification. |
| Behavioral `laundering_detected` | Count of profiles with positive source laundering labels | Labeled accounts in the data, not newly detected laundering. |
| Voice waveform match | Fixed SVG waves and account-based match/mismatch selection | Simulated verification; the panel does include that disclosure. |
| Lower risk after voice approval | Formula: minimum of 45% of previous risk and 35 | A policy adjustment, not a fresh model conclusion that laundering risk disappeared. |
| XML confidence | `100 - risk_score` | An inverse risk calculation, not model confidence. |
| Five “Ready/Archived” reports with sizes | Predefined catalog entries | Sample catalog, not files retrieved from report storage. |
| 1,248 verified reports | Constant | Showcase statistic. |
| XML reporting bank/registration form fields | Editable React state, omitted from `generateXML()` arguments | Inputs currently have no effect on the XML metadata. |
| XML selected typologies | User selections, initially preselected, not inferred from detector output | Analyst-entered tags. |
| GNN Model Ready / GraphSAGE | UI label driven by a generic loaded flag | Model type and fitted/indexed state must be checked separately. |

Primary evidence: [dashboard AUC](C:/folder/NextGenAML/nextgen-frontend/src/app/dashboard/page.tsx:165), [model metrics](C:/folder/NextGenAML/api/routers/model_info.py:13), [prediction fields](C:/folder/NextGenAML/ml/inference.py:181), [Fund Flow bars](C:/folder/NextGenAML/nextgen-frontend/src/components/FundFlowGraph.tsx:1808), [mini network](C:/folder/NextGenAML/nextgen-frontend/src/components/MiniGraph.tsx:26), [Monitor generator](C:/folder/NextGenAML/nextgen-frontend/src/app/monitor/page.tsx:54), [XML generation](C:/folder/NextGenAML/nextgen-frontend/src/app/sar-report/page.tsx:34), [voice match selection](C:/folder/NextGenAML/api/voice_auth_service.py:43), [report samples](C:/folder/NextGenAML/api/routers/reports.py:11).

## 7. Does each advanced feature contribute real value today?

### Adaptive fusion: real implementation, no demonstrated current output improvement

The gate has a checkpoint, training script, normalization metadata, and runtime inference. It is not merely a UI badge. However, final risk uses `max(fusion_score, static_score, additive_score)`, so the additive/static branches can dominate.

The audit compared gate-enabled and gate-disabled risk values after fresh classifier initialization. **All 525 final rounded scores were identical.** This is a current-dataset finding, not proof that the gate can never affect another dataset.

The saved metadata reports an adaptive F1 of 1.0. That is not sufficient validation of the deployed score: the fusion-training script trains the base classifier before splitting accounts for the gate evaluation, includes label-derived inputs, and evaluates weighted fusion rather than the final max/additive production formula. Dataset identity, temporal separation, and an independently reproduced end-to-end benchmark are needed before claiming improvement.

Evidence: [final scoring](C:/folder/NextGenAML/ml/risk_engine.py:138), [fusion training](C:/folder/NextGenAML/ml/train_fusion_gate.py:87), [saved metadata](C:/folder/NextGenAML/ml/checkpoints/fusion_gate_meta.json), probe key `adaptive_fusion_current_dataset`.

### Behavioral profiling: useful analytical output, separate from the decision engine

Behavioral profiling computes real changing baselines and has a tested independent upload workflow. It helps an analyst see amount/frequency/bank-format deviations. Its source-label display is separate from its deviation score.

However, its calculated score is not part of the main fusion inputs or simulator decision rules. Its present value is contextual analysis and exploration. It should not be credited with improving payment routing or the main fraud probability until connected and evaluated there.

Evidence: [behavioral engine](C:/folder/NextGenAML/ml/behavioral_profiler.py:216), [behavioral source selection](C:/folder/NextGenAML/api/routers/behavioral.py:34), [risk inputs](C:/folder/NextGenAML/ml/risk_engine.py:138), [simulator inputs](C:/folder/NextGenAML/simulator/service.py:629).

### ML scoring: substantive code, unreliable claims about predictive quality

The classifier learns from eight account features; the optional GNN branches are real code. But labels are derived from the same historical account transactions, and prediction explicitly blends **40% label ratio** with **60% model output**. Main risk and dashboard statistics then use more label-derived context.

This can make a labeled demonstration look strong without showing generalization to unknown, unlabeled, future transactions. The main training path has no independent validation split, temporal test, calibrated probabilities, or measured ROC-AUC. Recomputing feature normalization on the current graph during sklearn predictions also makes the input scale change as the dataset changes; normalization is not persisted as a fitted preprocessing pipeline.

Evidence: [labels and feature normalization](C:/folder/NextGenAML/ml/inference.py:51), [prediction blend](C:/folder/NextGenAML/ml/inference.py:163), [standalone training](C:/folder/NextGenAML/training/train.py:19).

### Voice: real consent workflow, simulated identity verification

Payment holds, browser recording, provider request code, transcript classification, and settlement/cancellation orchestration have useful value. Tests confirm state transitions, request handling, and duplicate-decision behavior using mocked providers.

Speech recognition answers “what was said”; the reviewed code does not establish “who said it.” `/voice/respond/{id}` accepts speech text directly, without binding a decision to an authenticated payer or verified audio session. A hardcoded demo match additionally blocks `JAY` and permits the visual matched outcome for `AKSH`. No speaker-biometric conclusion should be drawn from that UI.

Evidence: [browser response API](C:/folder/NextGenAML/api/routers/voice_auth.py:152), [decision logic](C:/folder/NextGenAML/api/voice_auth_service.py:249), [waveform display](C:/folder/NextGenAML/nextgen-frontend/src/components/simulator/VoiceMatchPanel.tsx:8).

### Memgraph: real optional synchronization, no current detection advantage established

The application can write its graph into Memgraph, but its actual graph search and pattern functions operate on NetworkX. Memgraph is an optional mirror in this implementation, not the core query execution engine advertised in some diagrams. The full sync clears database contents before writing; it is not an incremental production ingestion design.

Evidence: [graph store and detectors](C:/folder/NextGenAML/graph_db/manager.py:23), [database sync](C:/folder/NextGenAML/graph_db/manager.py:646).

### SAR: useful draft/export, no completed compliance workflow

The draft contains actual account figures and can be exported through the browser. The narrative is a string template. The XML has hardcoded entity/model details, no XML escaping of interpolated field values, no XSD validation, no stored review process, and no submission/acknowledgement integration. `include_graph` is accepted but is not used by generation.

No regulatory standard was independently assessed in this code audit. The code provides no basis for labeling the export as validated or submission ready.

Evidence: [narrative template](C:/folder/NextGenAML/api/routers/reports.py:76), [XML template](C:/folder/NextGenAML/nextgen-frontend/src/app/sar-report/page.tsx:34), [request schema](C:/folder/NextGenAML/api/schemas.py:47).

## 8. Operational workflows still missing

These are boundaries of the reviewed prototype, rather than suggestions that its existing simulation is useless.

| Missing workflow | Why it matters to a complete product |
|---|---|
| Real transaction-source connector | No bank-core, payment-network, or durable message-consumer integration feeds authoritative transactions. CSV and simulator are the current sources. |
| Authentication, user roles, decision ownership | `API_SECRET_TOKEN` is configured but unused by routes. An unauthenticated local payment request returned 200. Analyst/voice decisions are not tied to authenticated users. |
| Durable case and alert management | No persisted assignment, notes, case status transitions, dismissal reasons, or analyst audit history. |
| Manual-review completion | Highest-risk simulator payments can be held but lack a complete approve/reject route. |
| Durable recovery and idempotent financial processing | Wallet/voice/session state resets; append-only JSONL is not a transactional settlement database. |
| Independent ML evaluation and model governance | No reproducible current-model benchmark, calibrated decision thresholds, model/version lineage, or drift monitoring in the active workflow. |
| Customer KYC and external risk enrichment | No executable KYC mismatch, sanctions/PEP matching, beneficial-owner/entity-resolution workflow was found. |
| Reporting lifecycle | No report storage, revision history, review/sign-off, schema validation, submission, or acknowledgement tracking. |
| Deployment validation | Build scaffolding exists, but Docker packaging and startup documentation need correction; live hosting and recovery were not tested. |

Twilio callback routes also lack request-signature verification in the reviewed source. This and unauthenticated decision endpoints matter if these integrations are enabled beyond a controlled demonstration. They were not exercised against external services.

Evidence: [configuration token](C:/folder/NextGenAML/api/config.py:19), [registered API routes](C:/folder/NextGenAML/api/main.py:99), [voice callback/decision routes](C:/folder/NextGenAML/api/routers/voice_auth.py), targeted unauthenticated-payment probe.

## 9. Recommended order of work

| Order | Work | Concrete acceptance condition |
|---|---|---|
| **1** | Fix model initialization/reload and unknown-account handling | Fresh training and reload produce equivalent predictions for known accounts; unknown/untrained states are explicit; health checks detect unavailable inference. |
| **2** | Correct misleading outputs | AUC/performance figures come from evaluation or show unavailable; synthetic graph/feed/voice output is clearly marked; profile and volume labels match their actual meaning. |
| **3** | Fix ingestion and core detectors | Validate/stage main CSV before replacing it; clear removed-account features; support label edge cases; correct dormant return placement, rolling structuring windows, and transaction-level suspicious totals. |
| **4** | Establish honest model evaluation | Fit preprocessing on training data; isolate future/unseen evaluation; remove source-label leakage from inference; measure the exact deployed score with precision/recall/F1/AUC and latency. |
| **5** | Connect or simplify advanced scoring | Decide whether behavioral/fusion signals should affect main decisions. Demonstrate their incremental value using the deployed formula; remove redundant scoring paths if they add no useful effect. |
| **6** | Complete payment and analyst state transitions | Add authenticated manual-review decisions, held-fund handling, durable state, restart recovery, idempotency, and clear attempted-versus-settled statistics. |
| **7** | Finish the reporting product | Use real entity metadata; generate validated/escaped XML; persist drafts; add review and filing status. Describe the existing version as a draft exporter until those steps pass. |
| **8** | Correct and verify deployment | Include required packages/data, fix the launcher/docs, verify configured frontend API origin, and test a fresh deployment and restart. |

Useful features to retain now: actual Fund Flow exploration and replay, behavioral baselines, real account filters, simulator settlement/holds, JSONL evidence, WebSocket delivery, and draft SAR generation. They form a credible prototype once their boundaries are described accurately.

## 10. Verification limits and reproducibility

The existing 42 tests consist of 10 simulator API tests, 11 simulator service tests, eight graph tests, seven wallet tests, five voice tests, and one behavioral integration test. They cover meaningful state transitions, but some high-risk/voice tests substitute risk decisions or mock provider HTTP responses. Simulator API tests intentionally skip the startup lifespan. Passing the suite does not validate a running GNN, the real startup/reload path, bank payments, or live voice services.

The frontend build generated all static pages and passed type checking. It emitted nonblocking warnings for chart dimensions during prerender, missing social-metadata base URL, and outdated browser compatibility data. Linting was skipped by the project's configuration. No browser usability or microphone permission/playback test was performed.

The targeted probe script independently exercised the listed defects and safe local workflows. Run it from the repository root with:

```powershell
.venv/Scripts/python.exe reports/verify_feature_audit.py
```

It uses temporary upload/model/ledger paths, disables provider use within the process, never connects Memgraph, and regenerates `reports/feature_audit_evidence.json`. Normal application logging still writes into the configured log directory. It does not modify application source code or the real uploaded transaction file.

This report reflects the reviewed working folder on the audit date. Existing user changes were retained. Only report/evidence files were added; fixes described here have not been applied.
