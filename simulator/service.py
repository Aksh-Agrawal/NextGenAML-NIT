"""
SimulatorService – core orchestration for the real-time UPI simulator.

Every transaction (manual pay, random simulate, stream, preset) flows through
the same pipeline:

    risk rescore → settle or hold in the database → incremental graph insert
    → transaction-level risk + alert → stats → broadcast
"""

from __future__ import annotations
import asyncio
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Optional
from loguru import logger
import numpy as np

from api.config import settings
from api.security import live_sessions
from graph_db.manager import GraphManager
from ml.inference import InferenceEngine
from ml.risk_engine import RiskEngine
from simulator import payment_queries, payments
from simulator.customer_view import customer_view
from simulator.loggers import alert_log, perf_log, txn_log
from simulator.seed_accounts import WalletStore
from simulator.stream_engine import StreamEngine


class LiveStats:
    """Rolling live statistics for the simulator dashboard."""

    def __init__(self):
        self._lock = threading.Lock()
        self._day: str | None = None
        self._today_count = 0
        self._today_volume = 0.0
        self._window: list[float] = []
        self._total_count = 0
        self._total_volume = 0.0
        self._risk_alerts = 0
        self._risk_sum = 0.0
        self._start = time.time()

    def record(self, amount: float, risk_score: float, alert: Optional[dict]) -> None:
        now = time.time()
        with self._lock:
            day = datetime.fromtimestamp(now).date().isoformat()
            if day != self._day:
                self._day = day
                self._today_count = 0
                self._today_volume = 0.0
            self._today_count += 1
            self._today_volume += amount
            self._total_count += 1
            self._total_volume += amount
            self._risk_sum += risk_score
            if alert:
                self._risk_alerts += 1
            self._window.append(now)
            cutoff = now - 60
            self._window = [t for t in self._window if t >= cutoff]

    def snapshot(self, active_accounts: int, high_risk_accounts: int) -> dict:
        now = time.time()
        with self._lock:
            recent = [t for t in self._window if t >= now - 5]
            tps = round(len(recent) / 5.0, 2)
            avg = self._risk_sum / max(self._total_count, 1)
            return {
                "today_transactions": self._today_count,
                "total_volume": round(self._today_volume, 2),
                "avg_amount": round(self._today_volume / max(self._today_count, 1), 2),
                "risk_alerts": self._risk_alerts,
                "high_risk_accounts": high_risk_accounts,
                "active_accounts": active_accounts,
                "tps": tps,
                "avg_risk_score": round(avg, 2),
                "total_transactions": self._total_count,
                "total_traffic_volume": round(self._total_volume, 2),
            }


class SimulatorService:
    """Coordinates wallets, graph, risk engine, alerts, ledger and broadcast."""

    def __init__(self, graph_manager: GraphManager, inference: InferenceEngine,
                 risk_engine: RiskEngine):
        self.gm = graph_manager
        self.inference = inference
        self.risk_engine = risk_engine
        self.wallet = WalletStore()
        self.stats = LiveStats()
        self.voice_auth_service = None

        self._tx_counter = 0
        self._executor = ThreadPoolExecutor(max_workers=1)
        self._sockets: dict = {}            # websocket -> its LoginSession
        self.stream = StreamEngine(self, self._executor)

        self._high_risk: dict[str, bool] = {}
        self._high_risk_count = 0
        self._high_risk_initialized = False
        self._high_risk_lock = threading.Lock()

    # ── WebSocket connection registry ──────────────────
    def register_socket(self, websocket, login) -> None:
        self._sockets[websocket] = login

    def unregister_socket(self, websocket) -> None:
        self._sockets.pop(websocket, None)

    async def broadcast(self, envelope: dict) -> None:
        """Bank staff get the whole envelope; customers get a safe view of their own payments."""
        if not self._sockets:
            return
        envelope = self._json_safe(envelope)
        everything = json.dumps(envelope, default=str)
        live = live_sessions({login.token_hash for login in self._sockets.values()})

        async def send(ws, login) -> None:
            try:
                if login.token_hash not in live:
                    self.unregister_socket(ws)
                    await ws.close(code=1008)
                elif login.user.role == "bank_admin":
                    await ws.send_text(everything)
                elif view := customer_view(envelope["transaction"], login.user.account_id, self.wallet.get):
                    await ws.send_json({"type": "PAYMENT", "payment": view})
            except Exception:
                self.unregister_socket(ws)

        await asyncio.gather(*[send(ws, login) for ws, login in list(self._sockets.items())])

    # ── Public API ─────────────────────────────────────
    def accounts(self) -> list[dict]:
        return self.wallet.list_accounts()

    def stats_snapshot(self) -> dict:
        self._ensure_high_risk()
        active = self.gm.G.number_of_nodes()
        snapshot = self.stats.snapshot(active_accounts=active,
                                       high_risk_accounts=self._high_risk_count)
        snapshot["stream"] = self.stream.status()
        return snapshot

    async def publish(self, tx: dict) -> dict:
        """Process a generated transaction in the worker thread, then broadcast."""
        loop = asyncio.get_running_loop()
        envelope = await loop.run_in_executor(
            self._executor, self.process_transaction, tx)
        await self.broadcast(envelope)
        return envelope

    async def start_payment(self, payment: dict) -> dict:
        """Create a customer's payment, or return the one already made with the same idempotency key."""
        loop = asyncio.get_running_loop()
        record, envelope = await loop.run_in_executor(self._executor, self._start_once, payment)
        if envelope:
            await self.broadcast(envelope)
        return record

    def _start_once(self, payment: dict) -> tuple[dict, dict | None]:
        # The single worker runs these one by one, so two copies cannot both find nothing here.
        existing = payments.find_by_key(payment["sender"], payment["idempotency_key"])
        if existing:
            if any(existing[field] != payment[field] for field in ("receiver", "amount_paise", "remark")):
                raise payments.PaymentError("This payment was already sent with different details. Start a new one.")
            return existing, None
        envelope = self.process_transaction(payment)
        return envelope["transaction"], envelope

    def restore(self) -> int:
        """Put settled payments back into the graph and the risk history after a restart or data upload."""
        # shortcut: only the newest 20,000 shape the graph, load more if startup time allows.
        records = payment_queries.settled(20_000)
        self.gm.add_history([self._graph_row(record) for record in records])
        self.wallet = WalletStore()
        for record in records:
            self.wallet.record(record, at=datetime.fromisoformat(record["settled_at"]).timestamp())
        logger.info(f"Restored {len(records)} settled payments")
        return len(records)

    # ── Incremental high-risk account tracking ─────────
    def _ensure_high_risk(self) -> None:
        """Populate the high-risk account set once from a full scoring pass."""
        if self._high_risk_initialized:
            return
        with self._high_risk_lock:
            if self._high_risk_initialized:
                return
            try:
                for s in self.risk_engine.score_all():
                    self._high_risk[s["account_id"]] = s["risk_score"] > 50
                self._high_risk_count = sum(1 for v in self._high_risk.values() if v)
                self._high_risk_initialized = True
            except Exception as e:
                logger.warning(f"High-risk init failed: {e}")

    def _update_high_risk(self, scores: dict[str, dict]) -> None:
        """Refresh the high-risk set for the accounts just rescored."""
        if not scores:
            return
        with self._high_risk_lock:
            for account_id, s in scores.items():
                is_high = s.get("risk_score", 0) > 50
                if account_id in self._high_risk:
                    if self._high_risk[account_id] == is_high:
                        continue
                    self._high_risk[account_id] = is_high
                    self._high_risk_count += 1 if is_high else -1
                else:
                    self._high_risk[account_id] = is_high
                    if is_high:
                        self._high_risk_count += 1

    @staticmethod
    def _json_safe(value):
        """Recursively coerce numpy scalars/arrays to native JSON types."""
        if isinstance(value, dict):
            return {k: SimulatorService._json_safe(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [SimulatorService._json_safe(v) for v in value]
        if isinstance(value, np.generic):
            return value.item()
        if isinstance(value, np.ndarray):
            return value.tolist()
        return value

    def shutdown(self) -> None:
        """Stop the stream and release the worker pool."""
        self.stream.stop()
        self._executor.shutdown(wait=False)

    # ── Transaction pipeline (runs in the single worker) ─
    def process_transaction(self, tx: dict) -> dict:
        """Score one payment, then settle or hold it. Returns the envelope for bank staff.

        Payments are generated unless they say ``simulated: False``.
        """
        start = time.perf_counter()
        sender, receiver = tx["sender"], tx["receiver"]
        simulated = tx.get("simulated", True)
        amount_paise = tx["amount_paise"] if "amount_paise" in tx else round(tx["amount"] * 100)

        # 1. Risk first, so a risky payment can be held before any money moves.
        scores = self._rescore([sender, receiver])
        self._ensure_high_risk()
        self._update_high_risk(scores)
        tx_risk = self._json_safe(self._evaluate_transaction_risk({**tx, "amount": amount_paise / 100}, scores))

        # 2. A customer always confirms by voice. Nobody can speak for generated traffic, so it goes to review.
        risky = settings.VOICE_AUTH_ENABLED and tx_risk["score"] >= settings.VOICE_AUTH_THRESHOLD
        hold = alert_reason = None
        if not simulated:
            hold = "pending_voice"
            # From the review threshold up, the alert is raised when the payment reaches review.
            if risky and tx_risk["score"] < settings.VOICE_AUTH_MANUAL_REVIEW_THRESHOLD:
                alert_reason = "Risky payment waiting for voice confirmation"
        elif risky:
            hold, alert_reason = "under_review", "Manual review required before settlement"

        record, alert = payments.create({
            "sender": sender, "receiver": receiver, "amount_paise": amount_paise, "simulated": simulated,
            "idempotency_key": tx.get("idempotency_key"), "remark": tx.get("remark", ""),
            "device_id": tx.get("device_id", ""), "ip": tx.get("ip", ""), "location": tx.get("location", ""),
            "risk_score": tx_risk["score"], "risk_level": tx_risk["level"],
            "flags": tx_risk["flags"], "reason": tx_risk["reason"],
            "sender_risk": float(scores.get(sender, {}).get("risk_score", 0)),
            "receiver_risk": float(scores.get(receiver, {}).get("risk_score", 0)),
        }, hold=hold, alert_reason=alert_reason)

        self.stats.record(record["amount"], record["risk_score"], alert)
        txn_log(f"{record['transaction_id']} {sender} -> {receiver} ₹{record['amount']:,.0f} "
                f"status={record['status']} risk={record['risk_score']}")
        envelope = self._finish("NEW_TRANSACTION", record, scores, alert)

        elapsed_ms = (time.perf_counter() - start) * 1000
        if self._tx_counter % 10 == 0:
            perf_log(f"pipeline {record['transaction_id']} latency_ms={elapsed_ms:.2f}")
        self._tx_counter += 1
        return envelope

    async def decide(self, change) -> dict:
        """Save a decision with ``change() -> (record, alert)``, then update the graph and tell the live feed."""
        def run():
            record, alert = change()
            if record["status"] == "pending_voice":
                return record, None
            scores = self._rescore([record["sender"], record["receiver"]])
            self._update_high_risk(scores)
            return record, self._finish("PAYMENT_DECIDED", record, scores, alert)

        record, event = await asyncio.get_running_loop().run_in_executor(self._executor, run)
        if event:
            await self.broadcast(event)
        return record

    def _finish(self, kind: str, record: dict, scores: dict, alert: dict | None) -> dict:
        graph_delta = {"new_nodes": [], "new_edges": [], "updated_node_ids": []}
        if record["status"] == "success":
            try:
                inserted = self.gm.add_transaction(self._graph_row(record))
                self.wallet.record(record)
                graph_delta = self._build_graph_delta(record, inserted)
            except Exception:
                # The money has already moved, so this must not look like a failed payment.
                logger.exception(f"Graph update failed for {record['transaction_id']}")
        if alert:
            alert_log(f"{alert['id']} {alert['severity'].upper()} {record['sender']} -> {record['receiver']} "
                      f"₹{record['amount']:,.0f} ({alert['reason']})")
        return {
            "type": kind,
            "transaction": record,
            "risk": {"sender": scores.get(record["sender"]), "receiver": scores.get(record["receiver"])},
            "tx_risk": {"score": record["risk_score"], "level": record["risk_level"],
                        "flags": record["flags"], "reason": record["reason"]},
            "alert": alert,
            "graph_delta": graph_delta,
            "stats": self.stats.snapshot(
                active_accounts=self.gm.G.number_of_nodes(),
                high_risk_accounts=self._high_risk_count,
            ),
        }

    @staticmethod
    def _graph_row(record: dict) -> dict:
        return {**{key: record[key] for key in ("transaction_id", "sender", "receiver", "amount", "currency", "remark",
                                                "timestamp", "device_id", "ip", "location", "channel", "status")},
                "transaction_type": "transfer", "label": 0}

    # ── Envelope helpers ───────────────────────────────
    def _rescore(self, accounts: list[str]) -> dict[str, dict]:
        """Rescore accounts + 1-hop neighbors; returns {account_id: score}."""
        unique: list[str] = []
        seen: set[str] = set()
        for acc in accounts:
            if acc not in seen:
                seen.add(acc)
                unique.append(acc)
            for nbr in self._neighbors(acc):
                if nbr not in seen:
                    seen.add(nbr)
                    unique.append(nbr)
        return self.risk_engine.rescore(unique)

    def _neighbors(self, account_id: str) -> list[str]:
        g = self.gm.G
        if account_id not in g:
            return []
        return list(g.predecessors(account_id)) + list(g.successors(account_id))

    def _build_graph_delta(self, tx: dict, inserted: dict) -> dict:
        new_nodes = []
        for acc in inserted.get("new_nodes", []):
            seed = self.wallet.get(acc)
            new_nodes.append({
                "id": acc,
                "label": seed.name if seed else acc,
                "risk": round(seed.base_risk * 100, 1) if seed else 0.0,
            })
        edge = inserted["edge"]
        edge_risk = 0.0
        sender_score = self.risk_engine.score_account(tx["sender"])
        receiver_score = self.risk_engine.score_account(tx["receiver"])
        edge_risk = round(float(max(sender_score["risk_score"],
                                    receiver_score["risk_score"])), 1)
        return {
            "new_nodes": new_nodes,
            "new_edges": [{
                "source": edge["source"],
                "target": edge["target"],
                "amount": edge["total_amount"],
                "tx_count": edge["tx_count"],
                "is_new": edge["is_new"],
                "is_suspicious": edge["is_suspicious"],
                "risk": edge_risk,
            }],
            "updated_node_ids": [tx["sender"], tx["receiver"]],
        }

    # ── Transaction-level risk signals ─────────────────
    def _evaluate_transaction_risk(self, tx: dict, scores: dict) -> dict:
        sender = tx["sender"]
        receiver = tx["receiver"]
        amount = float(tx["amount"])
        flags: list[str] = []
        signal = 0.0

        # Account-derived base risk
        account_risks = []
        for account_id in (sender, receiver):
            account = self.wallet.get(account_id)
            seed_risk = account.base_risk * 100 if account else 0
            account_risks.append(max(seed_risk, scores.get(account_id, {}).get("risk_score", 0)))

        # Large transaction
        if amount >= 1_000_000:
            signal += 80
            flags.append("large_transaction")
        elif amount >= 500_000:
            signal += 60
            flags.append("large_transaction")
        elif amount >= 100_000:
            signal += 35
            flags.append("large_transaction")

        # Round amount at scale
        if amount >= 50_000 and amount % 1000 == 0:
            signal += 8
            flags.append("round_amount")

        # Structuring (sub-threshold cluster)
        if self.gm._sender_structuring(sender):
            signal += 40
            flags.append("structuring")

        # Circular transfer
        if self.gm._in_small_cycle(sender) or self.gm._in_small_cycle(receiver):
            signal += 35
            flags.append("circular_transfer")

        # Repeated receiver
        repeated = self.wallet.count_between(sender, receiver, window_seconds=3600)
        if repeated >= 3:
            signal += 15
            flags.append("repeated_receiver")
        elif repeated >= 2:
            signal += 8

        # New receiver
        if self.wallet.count_between(sender, receiver, window_seconds=None) == 0:
            signal += 5
            flags.append("new_receiver")

        # Rapid movement / velocity
        feat = self.gm.get_account_features(sender) or {}
        if feat.get("min_velocity_sec", 999_999) < 60:
            signal += 30
            flags.append("rapid_movement")

        # Burst
        burst = len(self.wallet.recent_txns(sender, 300))
        if burst >= 8:
            signal += 25
            flags.append("burst")
        elif burst >= 5:
            signal += 12

        # Fan-out / fan-in
        if feat.get("out_degree", 0) >= 8:
            signal += 20
            flags.append("fan_out")
        receiver_feat = self.gm.get_account_features(receiver) or {}
        if receiver_feat.get("in_degree", 0) >= 8:
            signal += 20
            flags.append("fan_in")

        # Layering (pass-through)
        if self._is_layering(sender):
            signal += 30
            flags.append("layering")

        # Smurfing (small repeated)
        if amount < 10_000 and repeated >= 2:
            signal += 15
            flags.append("smurfing")

        # Dormant receiver activated
        if self.gm._is_dormant_activation(receiver):
            signal += 20
            flags.append("dormant_activation")

        # Shared device / IP
        if self.wallet.distinct_accounts_for("device_id", tx.get("device_id", "")) >= 3:
            signal += 15
            flags.append("shared_device")
        if self.wallet.distinct_accounts_for("ip", tx.get("ip", "")) >= 3:
            signal += 15
            flags.append("shared_ip")

        # Geo anomaly
        if self._geo_anomaly(tx):
            signal += 10
            flags.append("geo_anomaly")

        signal_score = min(100.0, signal)
        base = max(account_risks)
        final = min(100.0, 0.5 * base + 0.5 * signal_score)

        if final >= 75:
            level = "critical"
        elif final >= 50:
            level = "high"
        elif final >= 30:
            level = "medium"
        else:
            level = "low"

        flags = list(dict.fromkeys(flags))
        reason = "High risk transaction" if level in ("high", "critical") else (
            "Elevated risk transaction" if level == "medium" else "Normal transaction")

        return {
            "score": round(final, 1),
            "level": level,
            "flags": flags,
            "reason": reason,
        }

    def _is_layering(self, account_id: str) -> bool:
        recent = self.wallet.recent_txns(account_id, 3600)
        in_peers = {e["peer"] for e in recent if e["direction"] == "in"}
        out_peers = {e["peer"] for e in recent if e["direction"] == "out"}
        return bool(in_peers and out_peers and not (in_peers & out_peers))

    def _geo_anomaly(self, tx: dict) -> bool:
        loc = tx.get("location")
        if not loc:
            return False
        typical = self.wallet.typical_locations(tx["sender"])
        return bool(typical and loc not in typical)
