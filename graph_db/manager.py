"""
Graph manager using NetworkX (always available) with optional Memgraph connector.
Provides the central graph store for the entire AML pipeline.
"""

from __future__ import annotations
import networkx as nx
import pandas as pd
import numpy as np
from datetime import datetime
from loguru import logger
from typing import Optional

# Optional Memgraph via neo4j driver
_MEMGRAPH_AVAILABLE = False
try:
    from neo4j import GraphDatabase
    _MEMGRAPH_AVAILABLE = True
except ImportError:
    pass


class GraphManager:
    """Holds the transaction graph and exposes query helpers."""

    def __init__(self):
        self.G: nx.DiGraph = nx.DiGraph()
        self._df: Optional[pd.DataFrame] = None
        self._account_features: dict[str, dict] = {}
        self.features_version = 0                            # goes up whenever any feature changes
        self._neo4j_driver = None
        self._circular_cache: dict[tuple[int, int, int], list[dict]] = {}
        self._structuring_cache: dict[tuple[float, float], list[dict]] = {}
        self._dormant_cache: dict[int, list[dict]] = {}

    # ── Data Loading ───────────────────────────────────
    def load_from_csv(self, csv_path: str) -> int:
        """Load transactions from CSV, build graph, compute features."""
        df = pd.read_csv(csv_path)
        df.columns = df.columns.str.strip()
        df["timestamp"] = pd.to_datetime(df["timestamp"])
        df["amount"] = df["amount"].astype(float)
        if "label" in df.columns:
            df["label"] = df["label"].astype(int)
        else:
            df["label"] = 0
        self._df = df.sort_values("timestamp").reset_index(drop=True)
        self._circular_cache.clear()
        self._structuring_cache.clear()
        self._dormant_cache.clear()
        self._build_graph()
        self._compute_account_features()
        logger.info(
            f"Loaded {len(df)} transactions, {self.G.number_of_nodes()} accounts, "
            f"{self.G.number_of_edges()} edges"
        )
        return len(df)

    def add_history(self, transactions: list[dict]) -> None:
        """Add many past transactions with one rebuild, which is far faster than one by one."""
        if not transactions:
            return
        rows = pd.DataFrame(transactions).rename(columns={"sender": "sender_account", "receiver": "receiver_account"})
        rows["timestamp"] = pd.to_datetime(rows["timestamp"], utc=True, format="ISO8601").dt.tz_localize(None)
        self._df = rows if self._df is None else pd.concat([self._df, rows], ignore_index=True)
        self._df = self._df.sort_values("timestamp").reset_index(drop=True)
        self._build_graph()
        self._compute_account_features()

    def _build_graph(self):
        """Build NetworkX directed graph from DataFrame."""
        self.G.clear()
        for _, row in self._df.iterrows():
            sender = row["sender_account"]
            receiver = row["receiver_account"]
            # Add nodes
            for acc in (sender, receiver):
                if acc not in self.G:
                    self.G.add_node(acc, type="entity", label=acc, risk=0.0)
            # Add edge (aggregate if multiple transactions between same pair)
            if self.G.has_edge(sender, receiver):
                ed = self.G[sender][receiver]
                ed["total_amount"] += row["amount"]
                ed["tx_count"] += 1
                ed["transactions"].append(row.to_dict())
            else:
                self.G.add_edge(
                    sender,
                    receiver,
                    total_amount=row["amount"],
                    tx_count=1,
                    transactions=[row.to_dict()],
                    is_suspicious=bool(row.get("label", 0)),
                )

    def _compute_account_features(self):
        """Compute per-account features for ML and risk scoring."""
        df = self._df
        accounts = set(df["sender_account"]) | set(df["receiver_account"])
        for acc in accounts:
            self._account_features[acc] = self._compute_features_for(acc)
        self.features_version += 1

    def _compute_features_for(self, acc: str) -> dict:
        """Compute the feature dict for a single account from the ledger df."""
        df = self._df
        sent = df[df["sender_account"] == acc]
        received = df[df["receiver_account"] == acc]
        all_tx = pd.concat([sent, received])

        total_sent = sent["amount"].sum()
        total_received = received["amount"].sum()
        tx_count = len(all_tx)
        avg_amount = all_tx["amount"].mean() if tx_count > 0 else 0
        log_amount = float(np.log1p(total_sent + total_received))

        # Time features
        if len(all_tx) > 1:
            times = all_tx["timestamp"].sort_values()
            velocity = times.diff().dt.total_seconds().dropna()
            avg_velocity = velocity.mean() if len(velocity) > 0 else 0
            min_velocity = velocity.min() if len(velocity) > 0 else 0
        else:
            avg_velocity = 0
            min_velocity = 0

        # Hour encoding
        if len(all_tx) > 0:
            hours = all_tx["timestamp"].dt.hour
            avg_hour = hours.mean()
        else:
            avg_hour = 12
        sin_time = float(np.sin(2 * np.pi * avg_hour / 24))
        cos_time = float(np.cos(2 * np.pi * avg_hour / 24))

        # Suspicious label ratio
        if "label" in all_tx.columns and len(all_tx) > 0:
            label_ratio = float(all_tx["label"].mean())
        else:
            label_ratio = 0.0

        # Degree
        in_deg = self.G.in_degree(acc) if acc in self.G else 0
        out_deg = self.G.out_degree(acc) if acc in self.G else 0

        return {
            "total_sent": float(total_sent),
            "total_received": float(total_received),
            "tx_count": int(tx_count),
            "avg_amount": float(avg_amount),
            "log_amount": log_amount,
            "avg_velocity_sec": float(avg_velocity),
            "min_velocity_sec": float(min_velocity),
            "sin_time": sin_time,
            "cos_time": cos_time,
            "label_ratio": label_ratio,
            "in_degree": in_deg,
            "out_degree": out_deg,
        }

    def _affected_accounts(self, sender: str, receiver: str) -> set[str]:
        """Accounts whose features change: sender, receiver + their 1-hop neighbors."""
        affected = {sender, receiver}
        for acc in (sender, receiver):
            if acc in self.G:
                affected.update(self.G.predecessors(acc))
                affected.update(self.G.successors(acc))
        return affected

    def _recompute_features(self, accounts: set[str] | list[str]):
        """Recompute features for only the given accounts (incremental update)."""
        for acc in accounts:
            if acc in self.G:
                self._account_features[acc] = self._compute_features_for(acc)
        self.features_version += 1

    def _edge_suspicious_score(self, u: str, v: str, data: dict) -> float:
        """Compute a 0-1 suspicious score for an edge blending multiple signals."""
        # 1. Flag ratio from transactions (0-1)
        txs = data.get("transactions", [])
        if txs:
            flag_ratio = sum(1 for t in txs if t.get("label", 0)) / len(txs)
        else:
            flag_ratio = 1.0 if data.get("is_suspicious") else 0.0

        # 2. Average endpoint risk (0-1)
        u_risk = self._account_features.get(u, {}).get("label_ratio", 0.0)
        v_risk = self._account_features.get(v, {}).get("label_ratio", 0.0)
        endpoint_risk = (u_risk + v_risk) / 2

        # 3. Amount anomaly: how far is this edge's avg tx from the global mean?
        global_avg = self._df["amount"].mean() if len(self._df) > 0 else 1.0
        edge_avg = data.get("total_amount", 0) / max(data.get("tx_count", 1), 1)
        # Sigmoid-like scale: ratio of 3x average → ~0.75, 10x → ~0.95
        amount_ratio = edge_avg / max(global_avg, 1.0)
        amount_signal = min(amount_ratio / (amount_ratio + 3.0), 1.0)

        # 4. Velocity signal: many transactions in short time is suspicious
        tx_count = data.get("tx_count", 1)
        tx_signal = min(tx_count / 20.0, 1.0)  # 20+ txs between same pair → max

        # Blend: flag_ratio dominates, but other signals fill gradient
        score = (
            flag_ratio * 0.40
            + endpoint_risk * 0.30
            + amount_signal * 0.15
            + tx_signal * 0.15
        )
        return round(min(max(score, 0.0), 1.0), 3)

    # ── Incremental transaction ingestion ──────────────
    def add_transaction(self, tx: dict) -> dict:
        """Append one transaction to the ledger + graph without a full rebuild.

        Recomputes features only for the sender, receiver and their 1-hop
        neighbors, invalidates the pattern caches, and syncs Memgraph when a
        connection is available (never raises on Memgraph failure).
        """
        sender = str(tx["sender"])
        receiver = str(tx["receiver"])
        amount = float(tx["amount"])
        ts = pd.Timestamp(tx.get("timestamp") or datetime.now())
        if ts.tzinfo is not None:
            ts = ts.tz_convert(None)
        label = int(tx.get("label", 0))

        row = {
            "sender_account": sender,
            "receiver_account": receiver,
            "amount": amount,
            "timestamp": ts,
            "currency": tx.get("currency", "INR"),
            "transaction_type": tx.get("transaction_type", "transfer"),
            "label": label,
        }
        for key, value in tx.items():
            if key not in row:
                row[key] = value

        # 1. Append to the in-memory ledger DataFrame
        if self._df is None:
            self._df = pd.DataFrame(columns=list(row.keys()))
        for col in row:
            if col not in self._df.columns:
                self._df[col] = None
        self._df = pd.concat([self._df, pd.DataFrame([row])], ignore_index=True)
        # Normalize dtypes (concat with an empty object frame upcasts columns)
        self._df["timestamp"] = pd.to_datetime(self._df["timestamp"], errors="coerce")
        self._df["amount"] = pd.to_numeric(self._df["amount"], errors="coerce")

        # 2. Insert / update nodes and the aggregated directed edge
        added_nodes = []
        for acc in (sender, receiver):
            if acc not in self.G:
                self.G.add_node(acc, type="entity", label=acc, risk=0.0)
                added_nodes.append(acc)

        edge_new = not self.G.has_edge(sender, receiver)
        if edge_new:
            self.G.add_edge(
                sender,
                receiver,
                total_amount=amount,
                tx_count=1,
                transactions=[row],
                is_suspicious=bool(label),
            )
        else:
            ed = self.G[sender][receiver]
            ed["total_amount"] += amount
            ed["tx_count"] += 1
            ed["transactions"].append(row)
            ed["is_suspicious"] = ed.get("is_suspicious", False) or bool(label)

        # 3. Recompute features only for affected accounts
        self._recompute_features(self._affected_accounts(sender, receiver))

        # 4. Invalidate pattern caches (recomputed lazily / incrementally)
        self._circular_cache.clear()
        self._structuring_cache.clear()
        self._dormant_cache.clear()

        # 5. Optional incremental Memgraph sync (never fails the request)
        self._incremental_memgraph_sync(sender, receiver)

        edge = self.G[sender][receiver]
        return {
            "row": row,
            "new_nodes": added_nodes,
            "edge": {
                "source": sender,
                "target": receiver,
                "total_amount": edge["total_amount"],
                "tx_count": edge["tx_count"],
                "is_new": edge_new,
                "is_suspicious": edge.get("is_suspicious", False),
            },
        }

    def _incremental_memgraph_sync(self, sender: str, receiver: str):
        """MERGE the changed nodes + edge into Memgraph. Best-effort only."""
        if not self._neo4j_driver:
            return
        try:
            with self._neo4j_driver.session() as session:
                for acc in (sender, receiver):
                    session.run(
                        "MERGE (a:Account {id: $id}) "
                        "ON CREATE SET a.type = 'entity', a.label = $id",
                        id=acc,
                    )
                edge = self.G[sender][receiver]
                session.run(
                    "MATCH (a:Account {id: $s}), (b:Account {id: $r}) "
                    "MERGE (a)-[t:TRANSFER]->(b) "
                    "ON CREATE SET t.amount = $amt, t.tx_count = $cnt "
                    "ON MATCH SET t.amount = $amt, t.tx_count = $cnt",
                    s=sender,
                    r=receiver,
                    amt=float(edge["total_amount"]),
                    cnt=int(edge["tx_count"]),
                )
        except Exception as e:
            logger.warning(f"Incremental Memgraph sync skipped: {e}")

    # ── Targeted pattern helpers (incremental risk path) ─
    def _in_small_cycle(self, acc: str, max_len: int = 6, max_visited: int = 400) -> bool:
        """Cheap bounded DFS: is *acc* part of a directed cycle of len 3..max_len?"""
        if acc not in self.G:
            return False
        visited = 0

        def dfs(node: str, depth: int) -> bool:
            nonlocal visited
            if depth > max_len:
                return False
            for nxt in self.G.successors(node):
                visited += 1
                if nxt == acc and depth >= 2:
                    return True
                if visited > max_visited:
                    return False
                if dfs(nxt, depth + 1):
                    return True
            return False

        return dfs(acc, 0)

    def _sender_structuring(self, acc: str, window_minutes: float = 60) -> bool:
        """Sender-side structuring: >=2 txns just below a threshold in a window."""
        if self._df is None:
            return False
        sent = self._df[self._df["sender_account"] == acc]
        if len(sent) < 2:
            return False
        sent = sent.sort_values("timestamp")
        for thresh in (10_000, 50_000, 200_000, 500_000, 1_000_000):
            below = sent[(sent["amount"] > thresh * 0.9) & (sent["amount"] < thresh)]
            if len(below) >= 2:
                span = (below["timestamp"].max() - below["timestamp"].min()).total_seconds() / 60
                if span <= window_minutes:
                    return True
        return False

    def _is_dormant_activation(self, acc: str, dormant_days: int = 30) -> bool:
        """True when an account had a >= dormant_days gap between transactions."""
        if self._df is None:
            return False
        txns = self._df[
            (self._df["sender_account"] == acc) | (self._df["receiver_account"] == acc)
        ].sort_values("timestamp")
        if len(txns) < 2:
            return False
        gaps = txns["timestamp"].diff().dt.days.dropna()
        return bool(gaps.empty is False and (gaps >= dormant_days).any())

    # ── Queries ────────────────────────────────────────
    def get_all_accounts(self) -> list[str]:
        return list(self.G.nodes())

    def get_account_features(self, account_id: str) -> dict | None:
        return self._account_features.get(account_id)

    def get_subgraph(self, account_id: str, hops: int = 2) -> dict:
        """Return ego-graph around an account (nodes + edges)."""
        if account_id not in self.G:
            return {"nodes": [], "links": [], "center_account": account_id}

        ego = nx.ego_graph(self.G, account_id, radius=hops, undirected=True)
        nodes = []
        for n in ego.nodes():
            risk = self._account_features.get(n, {}).get("label_ratio", 0.0) * 100
            node_data = self.G.nodes[n]
            nodes.append({
                "id": n,
                "label": node_data.get("label", n),
                "type": node_data.get("type", "entity"),
                "risk": round(risk, 1),
            })
        links = []
        for u, v, data in ego.edges(data=True):
            score = self._edge_suspicious_score(u, v, data)
            links.append({
                "source": u,
                "target": v,
                "value": data.get("total_amount", 0),
                "is_suspicious": data.get("is_suspicious", False),
                "suspicious_score": score,
                "tx_count": data.get("tx_count", 1),
            })
        return {"nodes": nodes, "links": links, "center_account": account_id}

    def get_full_graph(self, limit: int = 500) -> dict:
        """Return the graph as nodes + links for visualization.

        When the graph has more nodes than *limit*, the highest-risk
        accounts are returned so the browser stays responsive.
        """
        all_nodes = list(self.G.nodes())
        if len(all_nodes) > limit:
            # Sort by risk (label_ratio) descending, take top-N
            scored = sorted(
                all_nodes,
                key=lambda n: self._account_features.get(n, {}).get("label_ratio", 0.0),
                reverse=True,
            )
            selected = set(scored[:limit])
            # Ensure simulator accounts are present so funds flow graph shows them
            simulator_accounts = {
                "RAHUL", "PRIYA", "AKASH", "NEHA", "AMAN", "RIYA", "VIKAS",
                "SONIA", "JAY", "AKSH", "PRATYUSH",
            }
            for sa in simulator_accounts:
                if sa in self.G:
                    selected.add(sa)
        else:
            selected = set(all_nodes)

        nodes = []
        for n in selected:
            risk = self._account_features.get(n, {}).get("label_ratio", 0.0) * 100
            nd = self.G.nodes[n]
            nodes.append({
                "id": n,
                "label": nd.get("label", n),
                "type": nd.get("type", "entity"),
                "risk": round(risk, 1),
            })
        links = []
        for u, v, data in self.G.edges(data=True):
            if u in selected and v in selected:
                score = self._edge_suspicious_score(u, v, data)
                links.append({
                    "source": u,
                    "target": v,
                    "value": data.get("total_amount", 0),
                    "is_suspicious": data.get("is_suspicious", False),
                    "suspicious_score": score,
                    "tx_count": data.get("tx_count", 1),
                })
        return {
            "nodes": nodes,
            "links": links,
            "truncated": len(all_nodes) > limit,
            "total_in_graph": len(all_nodes),
        }

    def get_transaction_flow(
        self,
        account_id: str | None = None,
        limit: int = 200,
        offset: int = 0,
    ) -> dict:
        """Return transactions in chronological order for streaming replay.

        Used to animate the fund flow one transaction at a time.
        When *account_id* is given, only that account's transactions are
        returned; otherwise the whole ledger (capped by *limit*).
        """
        if self._df is None:
            return {"account_id": account_id, "transactions": [], "total": 0}

        df = self._df
        if account_id:
            df = df[
                (df["sender_account"] == account_id)
                | (df["receiver_account"] == account_id)
            ]

        df = df.sort_values("timestamp").reset_index(drop=True)
        total = len(df)
        window = df.iloc[offset : offset + limit]

        rows = []
        for i, (_, row) in enumerate(window.iterrows()):
            rows.append({
                "index": offset + i,
                "sender": str(row["sender_account"]),
                "receiver": str(row["receiver_account"]),
                "amount": float(row["amount"]),
                "currency": str(row.get("currency", "INR")),
                "timestamp": str(row["timestamp"]),
                "transaction_type": str(row.get("transaction_type", "transfer")),
                "label": int(row.get("label", 0)),
            })
        return {
            "account_id": account_id,
            "transactions": rows,
            "total": total,
            "limit": limit,
            "offset": offset,
        }

    def detect_circular_patterns(self, min_length: int = 3, max_length: int = 6, limit: int = 50) -> list[dict]:
        """Find circular transaction flows (A→B→C→…→A).

        *limit* caps the number of cycles returned to avoid exhaustive
        enumeration on dense graphs.
        """
        cache_key = (min_length, max_length, limit)
        cached = self._circular_cache.get(cache_key)
        if cached is not None:
            return cached

        cycles = []
        checked = 0
        max_checked = 200_000  # stop iterating after this many raw cycles
        try:
            for cycle in nx.simple_cycles(self.G, length_bound=max_length):
                checked += 1
                if checked > max_checked:
                    logger.info(f"Cycle scan capped at {max_checked} iterations, found {len(cycles)} qualifying cycles")
                    break
                if min_length <= len(cycle) <= max_length:
                    total_flow = 0
                    for i in range(len(cycle)):
                        u = cycle[i]
                        v = cycle[(i + 1) % len(cycle)]
                        if self.G.has_edge(u, v):
                            total_flow += self.G[u][v].get("total_amount", 0)
                    cycles.append({
                        "account_chain": cycle,
                        "total_flow": total_flow,
                        "cycle_length": len(cycle),
                    })
                    if len(cycles) >= limit:
                        break
        except Exception as e:
            logger.warning(f"Cycle detection error: {e}")
        self._circular_cache[cache_key] = cycles
        return cycles

    def detect_structuring(self, threshold: float = 0, window_minutes: float = 60) -> list[dict]:
        """Detect structuring: many transactions just below threshold within a time window.

        When *threshold* is 0 (default), common AML reporting thresholds are
        checked automatically (₹10K, ₹50K, ₹200K, ₹500K, ₹10L).
        """
        if self._df is None:
            return []
        df = self._df
        thresholds = (
            [threshold] if threshold > 0
            else [10_000, 50_000, 200_000, 500_000, 1_000_000]
        )
        cache_key = (float(threshold), float(window_minutes))
        cached = self._structuring_cache.get(cache_key)
        if cached is not None:
            return cached

        results = []
        seen: set[str] = set()
        for sender in df["sender_account"].unique():
            sent = df[df["sender_account"] == sender].sort_values("timestamp")
            if len(sent) < 2:
                continue
            for thresh in thresholds:
                below = sent[
                    (sent["amount"] > thresh * 0.9) & (sent["amount"] < thresh)
                ]
                if len(below) >= 2:
                    time_span = (
                        (below["timestamp"].max() - below["timestamp"].min())
                        .total_seconds() / 60
                    )
                    if time_span <= window_minutes and sender not in seen:
                        seen.add(sender)
                        results.append({
                            "sender": sender,
                            "transactions": int(len(below)),
                            "total_amount": float(below["amount"].sum()),
                            "avg_amount": float(below["amount"].mean()),
                            "time_window_minutes": round(time_span, 2),
                        })
        self._structuring_cache[cache_key] = results
        return results

    def detect_dormant_activations(self, dormant_days: int = 30) -> list[dict]:
        """Find accounts that were dormant then suddenly became active."""
        if self._df is None:
            return []
        cached = self._dormant_cache.get(dormant_days)
        if cached is not None:
            return cached

        df = self._df
        # One row per account and payment, then the quiet days before each payment.
        rows = pd.concat([
            df[[side, "timestamp", "amount"]].rename(columns={side: "account_id"})
            for side in ("sender_account", "receiver_account")
        ]).reset_index().drop_duplicates(["index", "account_id"]).sort_values(["timestamp", "index"], ignore_index=True)
        rows["days"] = rows.groupby("account_id")["timestamp"].diff().dt.days
        longest = rows[rows["days"] >= dormant_days].sort_values("days", ascending=False, kind="stable")
        results = [
            {
                "account_id": row.account_id,
                "dormant_days": int(row.days),
                "activation_amount": float(row.amount),
                "activation_date": str(row.timestamp),
            }
            for row in longest.drop_duplicates("account_id").itertuples()
        ]
        self._dormant_cache[dormant_days] = results
        return results

    def get_stats(self) -> dict:
        """Return summary statistics about the graph."""
        total_vol = sum(
            d.get("total_amount", 0) for _, _, d in self.G.edges(data=True)
        )
        suspicious_vol = sum(
            d.get("total_amount", 0)
            for _, _, d in self.G.edges(data=True)
            if d.get("is_suspicious")
        )
        flagged = sum(
            1 for acc in self._account_features.values()
            if acc.get("label_ratio", 0) > 0.5
        )
        total_tx = sum(
            d.get("tx_count", 0) for _, _, d in self.G.edges(data=True)
        )
        high = sum(1 for a in self._account_features.values() if a.get("label_ratio", 0) > 0.7)
        medium = sum(1 for a in self._account_features.values() if 0.3 < a.get("label_ratio", 0) <= 0.7)
        low = self.G.number_of_nodes() - high - medium
        return {
            "total_accounts": self.G.number_of_nodes(),
            "total_transactions": total_tx,
            "flagged_accounts": flagged,
            "total_volume": total_vol,
            "avg_transaction": total_vol / max(total_tx, 1),
            "suspicious_volume": suspicious_vol,
            "risk_distribution": {"high": high, "medium": medium, "low": low},
        }

    # ── Optional Memgraph sync ─────────────────────────
    def connect_memgraph(self, host: str, port: int):
        """Optionally connect to Memgraph/Neo4j and sync the graph."""
        if not _MEMGRAPH_AVAILABLE:
            logger.warning("neo4j driver not installed – skipping Memgraph connection")
            return
        try:
            uri = f"bolt://{host}:{port}"
            self._neo4j_driver = GraphDatabase.driver(uri, auth=("", ""))
            with self._neo4j_driver.session() as session:
                session.run("RETURN 1")
            logger.info(f"Connected to Memgraph at {uri}")
        except Exception as e:
            logger.warning(f"Could not connect to Memgraph: {e}")
            self._neo4j_driver = None

    def sync_to_memgraph(self):
        """Push NetworkX graph data into Memgraph via Cypher."""
        if not self._neo4j_driver:
            return
        try:
            with self._neo4j_driver.session() as session:
                session.run("MATCH (n) DETACH DELETE n")
                for node_id, data in self.G.nodes(data=True):
                    session.run(
                        "CREATE (a:Account {id: $id, type: $type, label: $label})",
                        id=node_id,
                        type=data.get("type", "entity"),
                        label=data.get("label", node_id),
                    )
                for u, v, data in self.G.edges(data=True):
                    session.run(
                        """
                        MATCH (a:Account {id: $sender}), (b:Account {id: $receiver})
                        CREATE (a)-[:TRANSFER {amount: $amount, tx_count: $count}]->(b)
                        """,
                        sender=u,
                        receiver=v,
                        amount=data.get("total_amount", 0),
                        count=data.get("tx_count", 0),
                    )
            logger.info("Graph synced to Memgraph")
        except Exception as e:
            logger.error(f"Memgraph sync failed: {e}")

    def get_dataframe(self) -> pd.DataFrame | None:
        return self._df

    @property
    def account_features(self) -> dict[str, dict]:
        return self._account_features
