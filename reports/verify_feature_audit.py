"""Reproduce local audit probes without connecting to providers or changing datasets.

Run from the repository root: .venv/Scripts/python.exe reports/verify_feature_audit.py
Only the evidence JSON and normal application logs are written in the repository.
"""

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import pandas as pd
from fastapi.testclient import TestClient
from loguru import logger

from api.config import settings
from graph_db.manager import GraphManager
from ml.inference import InferenceEngine
from ml.model import torch_available, pyg_available
from ml.risk_engine import RiskEngine


def run():
    evidence = {
        "audit_date": "2026-12-16",
        "scope": "Local source and isolated Python API probes; no live providers or browser interaction",
        "python": sys.version.split()[0],
        "torch_available": torch_available(),
        "pyg_available": pyg_available(),
        "configured_flags_before_test_overrides": {
            "voice_enabled": settings.VOICE_AUTH_ENABLED,
            "voice_mock_mode": settings.VOICE_AUTH_MOCK_MODE,
            "simulator_replay_ledger": settings.SIMULATOR_REPLAY_LEDGER,
            "adaptive_fusion": settings.USE_ADAPTIVE_FUSION,
        },
    }
    settings.VOICE_AUTH_MOCK_MODE = True
    settings.SARVAM_API_KEY = ""
    with tempfile.TemporaryDirectory(prefix="nextgenaml_audit_") as temp:
        temp = Path(temp)
        settings.SIMULATOR_LEDGER_PATH = temp / "ledger.jsonl"
        settings.SIMULATOR_ALERTS_PATH = temp / "alerts.jsonl"
        import api.main as main
        from api.voice_auth_service import VoiceAuthService
        from simulator.service import SimulatorService

        gm = GraphManager()
        gm.load_from_csv(str(settings.TRANSACTION_CSV))
        frame = gm.get_dataframe()
        evidence["loaded_dataset"] = {
            "file": settings.TRANSACTION_CSV.relative_to(ROOT).as_posix(),
            "rows": len(frame),
            "accounts": gm.G.number_of_nodes(),
            "edges": gm.G.number_of_edges(),
            "label_counts": {str(k): int(v) for k, v in frame["label"].value_counts().items()},
            "first_timestamp": str(frame["timestamp"].min()),
            "last_timestamp": str(frame["timestamp"].max()),
        }
        ie = InferenceEngine(gm)
        ie.initialize()
        re = RiskEngine(gm, ie)
        re.compute_patterns()
        scores = re.refresh_scores()
        evidence["fresh_engine"] = {
            "model_class": type(ie._model).__name__,
            "model_loaded": ie.is_loaded,
            "indexed_accounts": len(ie._account_index),
            "nonzero_predictions": sum(ie.predict(a)["fraud_probability"] > 0 for a in gm.get_all_accounts()),
            "fusion_gate_loaded": re.fusion_gate is not None,
        }
        adaptive_scores = {s["account_id"]: s["risk_score"] for s in scores}
        gate = re.fusion_gate
        re.fusion_gate = None
        static_scores = {a: re.score_account(a)["risk_score"] for a in gm.get_all_accounts()}
        evidence["adaptive_fusion_current_dataset"] = {
            "accounts_compared": len(adaptive_scores),
            "changed_final_scores": sum(adaptive_scores[a] != static_scores[a] for a in adaptive_scores),
            "note": "Comparison includes the deployed max(fusion, static, additive) formula, after fresh initialization.",
        }
        re.fusion_gate = gate

        loaded = InferenceEngine(gm)
        saved = settings.SAVED_MODELS_DIR / "aml_model.pt"
        loaded_ok = loaded.load_model(saved)
        evidence["saved_model_reload"] = {
            "load_returned": loaded_ok,
            "is_loaded": loaded.is_loaded,
            "indexed_accounts": len(loaded._account_index),
            "nonzero_predictions": sum(loaded.predict(a)["fraud_probability"] > 0 for a in gm.get_all_accounts()),
        }

        main.graph_manager, main.inference_engine, main.risk_engine = gm, ie, re
        svc = SimulatorService(gm, ie, re)
        voice = VoiceAuthService(settings, svc)
        svc.voice_auth_service = voice
        main.simulator_service, main.voice_auth_service = svc, voice
        client = TestClient(main.app, raise_server_exceptions=False)
        account = gm.get_all_accounts()[0]
        paths = [
            "/health", "/dashboard", "/analytics", "/accounts/?limit=5", "/accounts/count",
            "/patterns/circular", "/patterns/structuring", "/patterns/dormant", "/patterns/all",
            "/graph/full?limit=10", "/graph/subgraph/" + account, "/graph/stats", "/graph/flow?limit=5",
            "/timeline/" + account, "/explain/" + account, "/model/info", "/metrics",
            "/monitor/statistics", "/reports/", "/reports/stats", "/upload/status",
            "/behavioral/status", "/behavioral/stats", "/behavioral/profiles?limit=5",
            "/simulator/accounts", "/simulator/history", "/simulator/alerts", "/simulator/stats",
            "/simulator/presets", "/voice/pending", "/voice/stats",
        ]
        evidence["read_endpoint_statuses"] = {p: client.get(p).status_code for p in paths}
        evidence["prediction_endpoint"] = client.post("/predict", params={"account_id": account}).json()
        unknown = "AUDIT_UNKNOWN_ACCOUNT"
        evidence["unknown_account_prediction"] = {
            "status": client.post("/predict", params={"account_id": unknown}).status_code,
            "body": client.post("/predict", params={"account_id": unknown}).json(),
        }
        evidence["model_info_response"] = client.get("/model/info").json()
        evidence["metrics_response"] = client.get("/metrics").json()
        before = len(gm.get_dataframe())
        scored = client.post("/monitor/transaction", json={
            "sender_account": account, "receiver_account": gm.get_all_accounts()[1], "amount": 2000000,
        })
        evidence["manual_monitor_scoring"] = {
            "http_status": scored.status_code, "result": scored.json(),
            "rows_before": before, "rows_after": len(gm.get_dataframe()),
        }
        report = client.post("/reports/generate", json={"account_id": account, "include_graph": True})
        evidence["sar_generation"] = {
            "status": report.status_code,
            "has_narrative": bool(report.json().get("report_text")),
            "response_keys": list(report.json()),
            "catalog_count_after_generation": len(client.get("/reports/").json()),
        }
        evidence["unauthenticated_payment"] = client.post("/simulator/pay", json={
            "sender": "RAHUL", "receiver": "PRIYA", "amount": 100,
        }).status_code
        evidence["simulator_session"] = {
            "history_count": svc.history()["total"],
            "persisted_record_count": len(svc.ledger.read_all()),
        }
        restarted = SimulatorService(gm, ie, re)
        evidence["simulator_new_service_same_ledger"] = {
            "history_count": restarted.history()["total"],
            "persisted_record_count": len(restarted.ledger.read_all()),
            "wallet_balance_reset": restarted.wallet.get_balance("RAHUL") != svc.wallet.get_balance("RAHUL"),
        }
        restarted.shutdown()
        svc.shutdown()

        def fixture(name, rows):
            path = temp / (name + ".csv")
            pd.DataFrame(rows, columns=["sender_account", "receiver_account", "amount", "timestamp", "label"]).to_csv(path, index=False)
            graph = GraphManager()
            graph.load_from_csv(str(path))
            return graph, path

        dormant, _ = fixture("dormant", [
            ("A", "B", 100, "2025-01-01", 0), ("A", "B", 200, "2025-04-01", 0),
            ("C", "D", 100, "2025-01-01", 0), ("C", "D", 200, "2025-04-01", 0),
        ])
        evidence["dormant_multi_account_probe"] = {
            "expected": 4, "actual": len(dormant.detect_dormant_activations()),
            "targeted_helpers_positive": sum(dormant._is_dormant_activation(a) for a in dormant.get_all_accounts()),
        }
        structuring, _ = fixture("structuring", [
            ("A", "B", 9500, "2025-01-01 00:00:00", 0),
            ("A", "B", 9500, "2025-04-01 00:00:00", 0),
            ("A", "B", 9500, "2025-04-01 00:01:00", 0),
        ])
        evidence["structuring_rolling_window_probe"] = {
            "expected_minimum": 1, "actual": len(structuring.detect_structuring(10000, 60)),
        }
        mixed, _ = fixture("mixed_labels", [
            ("A", "B", 100, "2025-01-01", 0), ("A", "B", 200, "2025-01-02", 1),
        ])
        evidence["mixed_label_edge_probe"] = {
            "labeled_suspicious_amount": 200,
            "stats_suspicious_volume": mixed.get_stats()["suspicious_volume"],
            "edge_is_suspicious": mixed.G["A"]["B"]["is_suspicious"],
        }
        old_keys = set(mixed.account_features)
        _, replacement_path = fixture("replacement", [("X", "Y", 100, "2025-01-01", 0)])
        mixed.load_from_csv(str(replacement_path))
        evidence["csv_replacement_feature_cache_probe"] = {
            "graph_accounts": len(mixed.get_all_accounts()), "feature_cache_accounts": len(mixed.account_features),
            "removed_accounts_still_in_feature_cache": len(old_keys & set(mixed.account_features)),
        }
        unlabeled, _ = fixture("unlabeled", [("A", "B", 100, "2025-01-01", 0)])
        unlabeled_ie = InferenceEngine(unlabeled)
        unlabeled_ie.initialize()
        evidence["unlabeled_training_probe"] = {
            "is_loaded": unlabeled_ie.is_loaded, "fitted": unlabeled_ie._model.is_fitted,
            "probability": unlabeled_ie.predict("A")["fraud_probability"],
        }
        positive, _ = fixture("all_positive", [("A", "B", 100, "2025-01-01", 1)])
        try:
            InferenceEngine(positive).initialize()
            evidence["all_positive_training_probe"] = {"raised": False}
        except Exception as error:
            evidence["all_positive_training_probe"] = {"raised": True, "type": type(error).__name__, "message": str(error)}

        gm.add_transaction({"sender": "AUDIT_NEW_A", "receiver": "AUDIT_NEW_B", "amount": 100, "timestamp": "2026-12-16", "label": 0})
        evidence["unseen_node_prediction_before_index_refresh"] = ie.predict("AUDIT_NEW_A")

        # Exercise the main upload route with all persistence redirected to temp.
        settings.TRANSACTION_CSV = temp / "uploaded.csv"
        settings.SAVED_MODELS_DIR = temp
        upload_graph = GraphManager()
        upload_ie = InferenceEngine(upload_graph)
        upload_risk = RiskEngine(upload_graph, upload_ie)
        main.graph_manager, main.inference_engine, main.risk_engine = upload_graph, upload_ie, upload_risk
        valid_csv = (
            "sender_account,receiver_account,amount,timestamp,label\n"
            "A,B,100,2025-01-01,0\nA,B,110,2025-01-02,0\n"
            "S,T,10000,2025-01-01,1\nS,T,11000,2025-01-02,1\n"
        ).encode()
        valid_upload = client.post("/upload/csv", files={"file": ("valid.csv", valid_csv, "text/csv")})
        evidence["valid_main_upload"] = {
            "http_status": valid_upload.status_code,
            "body": valid_upload.json(),
            "csv_persisted": settings.TRANSACTION_CSV.read_bytes() == valid_csv,
            "model_saved": (temp / "aml_model.pt").exists(),
        }
        bad_csv = b"sender_account,receiver_account,amount,timestamp\nA,B,100,not-a-date\n"
        bad_upload = client.post("/upload/csv", files={"file": ("bad.csv", bad_csv, "text/csv")})
        evidence["invalid_timestamp_upload"] = {
            "http_status": bad_upload.status_code,
            "invalid_file_replaced_saved_dataset": settings.TRANSACTION_CSV.read_bytes() == bad_csv,
        }
        unlabelled_csv = (
            "sender_account,receiver_account,amount,timestamp\nA,B,100,2025-01-01\nA,B,110,2025-01-02\n"
        ).encode()
        unlabeled_upload = client.post("/upload/csv", files={"file": ("unlabeled.csv", unlabelled_csv, "text/csv")})
        evidence["unlabeled_main_upload"] = {
            "http_status": unlabeled_upload.status_code,
            "model_loaded": upload_ie.is_loaded,
            "model_fitted": upload_ie._model.is_fitted,
        }
        singleton, _ = fixture("single_transaction_per_account", [("A", "B", 100, "2025-01-01", 0)])
        evidence["dormant_no_repeat_history"] = {"actual": singleton.detect_dormant_activations()}
        main.simulator_service.shutdown()
        output = ROOT / "reports" / "feature_audit_evidence.json"
        output.write_text(json.dumps(evidence, indent=2, default=str), encoding="utf-8")
        print(json.dumps(evidence, indent=2, default=str))


if __name__ == "__main__":
    run()
