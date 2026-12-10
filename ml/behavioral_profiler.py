"""
Dynamic Behavioral Profiling Engine for NextGenAML
==================================================
Per-account dynamic baselining across three core factors:
1. Volume    : Dynamic EWMA of transaction amounts + variance z-score deviation.
2. Frequency : Dynamic EWMA of inter-arrival time delta (velocity acceleration / burst detection).
3. Basis     : Historical cross-bank transfer affinity & payment channel deviation.

Produces a composite 0-100 Behavioral Score and categorizes accounts into 4 tiers:
- Trusted   (0 - 24.9)
- Watch     (25 - 49.9)
- Elevated  (50 - 74.9)
- High-Risk (75 - 100)
"""

from __future__ import annotations
import re
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Optional
import numpy as np
import pandas as pd
from loguru import logger

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SAMPLE_PATH = BASE_DIR / "data" / "aml_behavioral_sample.csv"
DEFAULT_UPLOADED_PATH = BASE_DIR / "data" / "uploaded_behavioral_transactions.csv"

# High-risk payment format weighting
HIGH_RISK_FORMATS = {"wire": 1.4, "cash": 1.5, "reinvestment": 1.2, "cheque": 1.0, "ach": 0.8, "credit card": 0.7}


@dataclass
class TransactionDeviation:
    timestamp: str
    amount: float
    currency: str
    is_cross_bank: bool | None
    payment_format: str
    volume_baseline: float
    volume_zscore: float
    volume_score: float
    interval_hours: float
    freq_baseline_hours: float
    freq_score: float
    basis_score: float
    composite_score: float
    tier: str
    is_laundering: int | None


@dataclass
class AccountProfile:
    account_id: str
    total_transactions: int
    behavioral_score: float
    tier: str  # Trusted, Watch, Elevated, High-Risk
    volume_baseline: float
    volume_std: float
    latest_amount: float
    currency: str
    volume_deviation_z: float
    avg_interval_hours: float
    latest_interval_hours: float
    cross_bank_ratio: float | None
    primary_format: str
    is_laundering_flagged: bool | None
    factors: dict
    recent_transactions: list[dict]


class BehavioralProfiler:
    """
    Maintains per-account dynamic time-series baselines via EWMA
    and computes multi-factor deviation scores.
    """

    def __init__(
        self,
        csv_path: Optional[Path] = None,
        span_volume: int = 8,
        span_freq: int = 8,
        span_basis: int = 8,
        weight_volume: float = 0.40,
        weight_freq: float = 0.35,
        weight_basis: float = 0.25,
    ):
        if csv_path:
            self.csv_path = Path(csv_path)
        elif DEFAULT_UPLOADED_PATH.exists():
            self.csv_path = DEFAULT_UPLOADED_PATH
        else:
            self.csv_path = DEFAULT_SAMPLE_PATH

        self.source_filename = self.csv_path.name
        self.span_v = span_volume
        self.span_f = span_freq
        self.span_b = span_basis
        self.w_v = weight_volume
        self.w_f = weight_freq
        self.w_b = weight_basis

        self._df: Optional[pd.DataFrame] = None
        self._profiles: dict[str, AccountProfile] = {}
        self._timeline_by_account: dict[str, list[TransactionDeviation]] = {}
        self._is_loaded = False

    @property
    def is_loaded(self) -> bool:
        return self._is_loaded

    def get_all_profiles(self) -> dict[str, AccountProfile]:
        return self._profiles

    @staticmethod
    def normalize_dataframe(df: pd.DataFrame) -> pd.DataFrame:
        """Normalize NextGenAML, IBM AML, PaySim, and statement-export transactions."""
        df = df.rename(columns=lambda name: re.sub(r"\W+", "_", str(name).strip().lower()).strip("_"))
        df = df.loc[:, ~df.columns.duplicated()]

        def column(*names: str) -> pd.Series:
            for name in names:
                if name in df:
                    return df[name].astype("string").str.strip().replace("", pd.NA)
            return pd.Series(pd.NA, index=df.index, dtype="string")

        senders = column("sender_account", "sender", "from_account", "nameorig", "account")
        receivers = column("receiver_account", "receiver", "to_account", "namedest", "account_1")
        from_bank = column("from_bank", "sender_bank")
        to_bank = column("to_bank", "receiver_bank")
        if "account" in df and not {"sender_account", "sender", "from_account", "nameorig"} & set(df):
            senders = (from_bank + ":" + senders).fillna(senders)
            receivers = (to_bank + ":" + receivers).fillna(receivers)

        timestamp_names = ("timestamp", "transaction_timestamp", "time", "date", "trans_date")
        if "step" in df and not any(name in df for name in timestamp_names):
            steps = pd.to_numeric(column("step"), errors="coerce")
            timestamps = pd.to_datetime(steps, unit="h", origin="2024-01-01", utc=True, errors="coerce")
        else:
            timestamps = pd.to_datetime(column(*timestamp_names), format="mixed", utc=True, errors="coerce")
        labels = {"0": 0, "1": 1, "0.0": 0, "1.0": 1, "false": 0, "true": 1}
        cross_bank = column("is_cross_bank").str.lower().map(labels).astype("Int64")
        cross_bank = cross_bank.fillna(from_bank.ne(to_bank).astype("Int64"))
        amount = column("amount", "amount_paid", "amount_received", "value", "trans_amount")
        amount = pd.to_numeric(amount.str.replace(r"[,\s$₹€£]", "", regex=True), errors="coerce")

        normalized = pd.DataFrame({
            "sender_account": senders,
            "receiver_account": receivers,
            "profile_account": column("profile_account").fillna(senders),
            "timestamp": timestamps,
            "amount": amount,
            "currency": column("currency", "payment_currency").str.upper().fillna(""),
            "is_cross_bank": cross_bank,
            "payment_format": column("payment_format", "transaction_type", "format", "channel", "type").fillna("Transfer"),
            "is_laundering": column("is_laundering", "is_fraud", "isfraud", "label", "fraud").str.lower().map(labels).astype("Int64"),
        }).dropna(subset=["profile_account", "amount", "timestamp"])
        valid = normalized[np.isfinite(normalized["amount"]) & (normalized["amount"] >= 0)]
        return valid.sort_values("timestamp", kind="stable").reset_index(drop=True)

    def initialize(self, csv_path: Optional[Path | str] = None) -> int:
        """Loads data from file and precomputes all per-account EWMA baselines and scores."""
        target_path = Path(csv_path) if csv_path else self.csv_path
        if not target_path.exists():
            logger.warning(f"Behavioral dataset not found at {target_path}. Profiler uninitialized.")
            return 0

        logger.info(f"Loading behavioral data from {target_path.name}...")
        raw_df = pd.read_csv(target_path, dtype=str, keep_default_na=False)
        normalized_df = self.normalize_dataframe(raw_df)
        self.csv_path = target_path
        self.source_filename = target_path.name
        return self.load_from_dataframe(normalized_df, source_name=target_path.name)

    def load_from_dataframe(self, df: pd.DataFrame, source_name: str = "uploaded_csv") -> int:
        """Loads an already normalized dataframe and recomputes all EWMA profiles."""
        self._df = df
        self.source_filename = source_name
        self._compute_all_profiles()
        self._is_loaded = True
        logger.success(
            f"BehavioralProfiler initialized: {len(self._profiles):,} accounts profiled "
            f"across {len(df):,} transactions from {source_name}."
        )
        return len(self._profiles)

    def load_from_csv(self, csv_path: Path | str) -> int:
        """Loads from an external CSV path, normalizes, and recomputes all profiles."""
        return self.initialize(csv_path)

    def get_dataset_info(self) -> dict:
        """Returns metadata about the currently loaded behavioral dataset."""
        if not self._is_loaded or self._df is None:
            return {
                "loaded": False,
                "filename": self.source_filename,
                "rows": 0,
                "accounts": 0,
                "tier_distribution": {"Trusted": 0, "Watch": 0, "Elevated": 0, "High-Risk": 0},
                "avg_score": 0.0,
                "laundering_detected": 0,
                "columns": [],
            }
        stats = self.get_stats()
        return {
            "loaded": bool(len(self._df)),
            "filename": self.source_filename,
            "rows": len(self._df),
            "accounts": len(self._profiles),
            "tier_distribution": stats["tier_distribution"],
            "avg_score": stats["avg_score"],
            "laundering_detected": stats["laundering_detected"],
            "columns": list(self._df.columns),
        }

    def _compute_all_profiles(self) -> None:
        """Runs dynamic EWMA baselining per sender account."""
        self._profiles.clear()
        self._timeline_by_account.clear()

        profile_column = "profile_account" if "profile_account" in self._df.columns else "sender_account"
        grouped = self._df.groupby(profile_column)

        for account_id, group in grouped:
            txs = group.sort_values("timestamp").to_dict("records")
            if not txs:
                continue

            timeline: list[TransactionDeviation] = []

            # Running EWMA states
            alpha_v = 2.0 / (self.span_v + 1)
            alpha_f = 2.0 / (self.span_f + 1)
            alpha_b = 2.0 / (self.span_b + 1)

            volume_by_currency: dict[str, tuple[float, float]] = {}
            mu_f = 6.0  # Default initial inter-arrival baseline in hours
            mu_b = None
            cross_bank_count = known_banks = 0

            prev_time = txs[0]["timestamp"]
            has_laundering = None

            for i, tx in enumerate(txs):
                amt = float(tx["amount"])
                currency = tx["currency"]
                cur_time = tx["timestamp"]
                is_cb = int(tx["is_cross_bank"]) if pd.notna(tx["is_cross_bank"]) else None
                fmt = str(tx.get("payment_format", "Transfer")).lower()
                is_laund = int(tx["is_laundering"]) if pd.notna(tx["is_laundering"]) else None
                if is_laund is not None:
                    has_laundering = bool(has_laundering or is_laund)

                # 1. Volume deviation against previous baseline
                if currency not in volume_by_currency:
                    mu_v = amt
                    var_v = (0.3 * max(mu_v, 1.0)) ** 2
                    z_v = 0.0
                    vol_score = 0.0
                else:
                    mu_v, var_v = volume_by_currency[currency]
                    sigma_v = float(np.sqrt(max(var_v, (0.15 * max(mu_v, 1.0)) ** 2)))
                    z_v = float(abs(amt - mu_v) / sigma_v)
                    ratio_v = float(amt / max(mu_v, 1.0))

                    # Volume anomaly: significant surge (ratio > 2.5x or z > 2.5)
                    if ratio_v > 2.0:
                        score_ratio = min(1.0, (ratio_v - 2.0) / 4.0)
                    else:
                        score_ratio = 0.0

                    score_z = min(1.0, (z_v - 2.0) / 3.0) if z_v > 2.0 else 0.0
                    vol_score = max(score_ratio, score_z)

                # Update Volume EWMA
                diff_v = amt - mu_v
                mu_v = float(alpha_v * amt + (1 - alpha_v) * mu_v)
                var_v = float(alpha_v * (diff_v**2) + (1 - alpha_v) * var_v)
                volume_by_currency[currency] = (mu_v, var_v)

                # 2. Frequency deviation (inter-arrival delta)
                if i == 0:
                    interval_hrs = 6.0
                    freq_score = 0.0
                else:
                    delta_sec = max(60.0, (cur_time - prev_time).total_seconds())
                    interval_hrs = float(delta_sec / 3600.0)

                    # Burst velocity: account normally transacts with mu_f gap, but now rapid burst
                    if mu_f >= 1.0 and interval_hrs < 0.25:  # less than 15 mins
                        accel_ratio = mu_f / max(interval_hrs, 0.05)
                        freq_score = min(1.0, (accel_ratio - 3.0) / 10.0) if accel_ratio > 3.0 else 0.0
                    else:
                        freq_score = 0.0

                    # Update Frequency EWMA
                    mu_f = float(alpha_f * interval_hrs + (1 - alpha_f) * mu_f)

                prev_time = cur_time

                # 3. Basis deviation (cross-bank transfer & payment format shift)
                fmt_mult = HIGH_RISK_FORMATS.get(fmt, 1.0)
                if i == 0:
                    basis_score = 0.0
                else:
                    if is_cb == 1 and mu_b is not None and mu_b < 0.35:
                        # Sudden cross-bank shift for an account that usually transacts same-bank
                        basis_score = min(1.0, (1.0 - mu_b) * fmt_mult * 0.9)
                    elif fmt in ("wire", "cash"):
                        basis_score = min(1.0, 0.35 * fmt_mult)
                    elif is_cb == 1 and mu_b is not None and mu_b >= 0.8:
                        # Routine cross-bank
                        basis_score = 0.05
                    else:
                        basis_score = 0.1 if is_cb == 1 else 0.0

                # Update Basis EWMA
                if is_cb is not None:
                    known_banks += 1
                    cross_bank_count += is_cb
                    mu_b = float(is_cb if mu_b is None else alpha_b * is_cb + (1 - alpha_b) * mu_b)

                # 4. Composite Behavioral Score (0 - 100)
                raw_composite = (
                    self.w_v * vol_score + self.w_f * freq_score + self.w_b * basis_score
                )
                comp_score = float(round(min(100.0, max(0.0, raw_composite * 100.0)), 1))
                tier = self._score_to_tier(comp_score)

                timeline.append(
                    TransactionDeviation(
                        timestamp=cur_time.isoformat(),
                        amount=round(amt, 2),
                        currency=currency,
                        is_cross_bank=None if is_cb is None else bool(is_cb),
                        payment_format=tx.get("payment_format", "Transfer"),
                        volume_baseline=round(mu_v, 2),
                        volume_zscore=round(z_v, 2),
                        volume_score=round(vol_score, 3),
                        interval_hours=round(interval_hrs, 2),
                        freq_baseline_hours=round(mu_f, 2),
                        freq_score=round(freq_score, 3),
                        basis_score=round(basis_score, 3),
                        composite_score=comp_score,
                        tier=tier,
                        is_laundering=is_laund,
                    )
                )

            # Store timeline
            self._timeline_by_account[account_id] = timeline

            # Overall account profile derived from latest states and max recent severity
            latest_tx = timeline[-1]
            peak_score = max(t.composite_score for t in timeline)
            recent_score = latest_tx.composite_score
            # Blend recent and peak so an account that recently committed a severe surge stays on radar
            blended_score = round(0.6 * peak_score + 0.4 * recent_score, 1)
            final_tier = self._score_to_tier(blended_score)

            # Format frequencies
            primary_fmt = group["payment_format"].value_counts().index[0]

            sigma_v_final = float(np.sqrt(max(var_v, 1e-4)))
            avg_int = float(np.mean([t.interval_hours for t in timeline])) if timeline else 24.0

            profile = AccountProfile(
                account_id=account_id,
                total_transactions=len(txs),
                behavioral_score=blended_score,
                tier=final_tier,
                volume_baseline=round(mu_v, 2),
                volume_std=round(sigma_v_final, 2),
                latest_amount=round(float(txs[-1]["amount"]), 2),
                currency=latest_tx.currency,
                volume_deviation_z=round(latest_tx.volume_zscore, 2),
                avg_interval_hours=round(avg_int, 2),
                latest_interval_hours=round(latest_tx.interval_hours, 2),
                cross_bank_ratio=round(cross_bank_count / known_banks, 3) if known_banks else None,
                primary_format=primary_fmt,
                is_laundering_flagged=has_laundering,
                factors={
                    "volume": {
                        "score": round(latest_tx.volume_score * 100, 1),
                        "baseline": round(mu_v, 2),
                        "current": round(float(txs[-1]["amount"]), 2),
                        "z_score": round(latest_tx.volume_zscore, 2),
                    },
                    "frequency": {
                        "score": round(latest_tx.freq_score * 100, 1),
                        "baseline_hours": round(mu_f, 2),
                        "current_interval_hours": round(latest_tx.interval_hours, 2),
                    },
                    "basis": {
                        "score": round(latest_tx.basis_score * 100, 1) if known_banks or latest_tx.basis_score else None,
                        "cross_bank_ratio": round(mu_b, 2) if mu_b is not None else None,
                        "latest_is_cross_bank": latest_tx.is_cross_bank,
                    },
                },
                recent_transactions=[asdict(t) for t in timeline[-10:]],
            )
            self._profiles[account_id] = profile

    @staticmethod
    def _score_to_tier(score: float) -> str:
        """Maps 0-100 score to 4 tiers."""
        if score >= 75.0:
            return "High-Risk"
        if score >= 50.0:
            return "Elevated"
        if score >= 25.0:
            return "Watch"
        return "Trusted"

    def get_profile(self, account_id: str) -> Optional[dict]:
        """Returns detailed account profile and complete timeline."""
        if not self._is_loaded:
            self.initialize()
        prof = self._profiles.get(account_id)
        if not prof:
            return None
        res = asdict(prof)
        res["full_timeline"] = [asdict(t) for t in self._timeline_by_account.get(account_id, [])]
        return res

    def list_profiles(
        self,
        tier: Optional[str] = None,
        search: Optional[str] = None,
        min_score: float = 0.0,
        limit: int = 50,
        offset: int = 0,
    ) -> list[dict]:
        """Returns paginated and filtered account behavioral profiles."""
        if not self._is_loaded:
            self.initialize()

        profiles = list(self._profiles.values())

        if tier and tier.lower() != "all":
            profiles = [p for p in profiles if p.tier.lower() == tier.lower()]

        if search:
            q = search.lower()
            profiles = [p for p in profiles if q in p.account_id.lower() or q in p.tier.lower()]

        if min_score > 0:
            profiles = [p for p in profiles if p.behavioral_score >= min_score]

        # Sort descending by behavioral_score
        profiles.sort(key=lambda x: x.behavioral_score, reverse=True)
        page = profiles[offset : offset + limit]
        return [asdict(p) for p in page]

    def get_stats(self) -> dict:
        """Returns tier breakdown counts and behavioral metrics."""
        if not self._is_loaded:
            self.initialize()

        all_p = list(self._profiles.values())
        total = len(all_p)
        if total == 0:
            return {
                "total_profiles": 0,
                "trusted": 0,
                "watch": 0,
                "elevated": 0,
                "high_risk": 0,
                "avg_score": 0.0,
                "laundering_detected": 0,
                "tier_distribution": dict.fromkeys(("Trusted", "Watch", "Elevated", "High-Risk"), 0),
            }

        counts = {"Trusted": 0, "Watch": 0, "Elevated": 0, "High-Risk": 0}
        laundering_count = 0
        total_score = 0.0

        for p in all_p:
            counts[p.tier] = counts.get(p.tier, 0) + 1
            if p.is_laundering_flagged:
                laundering_count += 1
            total_score += p.behavioral_score

        return {
            "total_profiles": total,
            "trusted": counts["Trusted"],
            "watch": counts["Watch"],
            "elevated": counts["Elevated"],
            "high_risk": counts["High-Risk"],
            "avg_score": round(total_score / max(total, 1), 1),
            "laundering_detected": laundering_count,
            "tier_distribution": counts,
        }

    def score_single_transaction(
        self,
        sender_account: str,
        amount: float,
        from_bank: Optional[str] = None,
        to_bank: Optional[str] = None,
        payment_format: str = "Transfer",
    ) -> dict:
        """Ad-hoc scoring of a new candidate transaction against account's baseline."""
        if not self._is_loaded:
            self.initialize()

        prof = self._profiles.get(sender_account)
        is_cb = int(from_bank != to_bank) if (from_bank and to_bank) else 0

        if not prof:
            # Cold-start account: heuristic neutral score
            return {
                "account_id": sender_account,
                "behavioral_score": 15.0,
                "tier": "Trusted",
                "is_new_account": True,
                "volume_score": 15.0,
                "frequency_score": 0.0,
                "basis_score": 10.0 if is_cb else 0.0,
            }

        # Compare with existing profile
        mu_v = prof.volume_baseline
        sigma_v = max(prof.volume_std, 1.0)
        z_v = abs(amount - mu_v) / sigma_v
        ratio_v = amount / max(mu_v, 1.0)
        vol_score = min(1.0, max(0.0, 0.5 * (min(z_v / 3.0, 1.0) + min(ratio_v / 4.0, 1.0))))

        # Frequency: assume default interval or difference
        freq_score = 0.2 if amount > 2 * mu_v else 0.0

        # Basis
        fmt_mult = HIGH_RISK_FORMATS.get(payment_format.lower(), 1.0)
        basis_score = min(1.0, 0.5 * fmt_mult) if (is_cb and prof.cross_bank_ratio is not None and prof.cross_bank_ratio < 0.3) else 0.1

        # Marginal transaction score
        raw_marginal = (self.w_v * vol_score + self.w_f * freq_score + self.w_b * basis_score) * 100.0

        # Surge boost if deviation is massive
        if z_v >= 3.0 or ratio_v >= 5.0:
            surge_boost = min(40.0, (z_v - 3.0) * 5.0 + min(ratio_v, 20.0))
            raw_marginal = min(100.0, raw_marginal + surge_boost)

        # Blend marginal transaction deviation with account's historical behavioral baseline
        composite = round(0.5 * prof.behavioral_score + 0.5 * raw_marginal, 1)
        composite = min(100.0, max(0.0, composite))
        tier = self._score_to_tier(composite)

        return {
            "account_id": sender_account,
            "behavioral_score": round(composite, 1),
            "tier": tier,
            "volume_baseline": round(mu_v, 2),
            "amount": round(amount, 2),
            "volume_zscore": round(z_v, 2),
            "volume_score": round(vol_score * 100, 1),
            "frequency_score": round(freq_score * 100, 1),
            "basis_score": round(basis_score * 100, 1),
        }
