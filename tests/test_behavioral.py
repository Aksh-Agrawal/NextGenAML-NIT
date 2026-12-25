from types import SimpleNamespace

import pandas as pd

from api import main
from api.routers import behavioral


def test_behavioral_workspace_uses_history_and_accepts_an_independent_upload(bank, monkeypatch, tmp_path):
    frame = pd.DataFrame([{
        "sender_account": "0007",
        "receiver_account": "0010",
        "amount": 250,
        "timestamp": "2025-01-01T00:00:00Z",
        "currency": "INR",
    }])
    graph = SimpleNamespace(
        get_dataframe=lambda: frame,
        get_subgraph=lambda account_id, hops: {
            "nodes": [{"id": account_id, "label": account_id, "type": "entity", "risk": 0}],
            "links": [],
            "center_account": account_id,
        },
    )
    monkeypatch.setattr(main, "graph_manager", graph)
    monkeypatch.setattr(main, "risk_engine", SimpleNamespace(score_all=lambda: [{"account_id": "0007", "risk_score": 30}]))
    monkeypatch.setattr(behavioral.settings, "UPLOADED_BEHAVIORAL_CSV", tmp_path / "behavioral.csv")
    monkeypatch.setattr(behavioral, "_uploaded", None)
    monkeypatch.setattr(behavioral, "_upload_version", None)
    monkeypatch.setattr(behavioral, "_graph_frame", None)
    monkeypatch.setattr(behavioral, "_graph_profiler", None)
    client = bank

    assert client.get("/api/bank/behavioral/status").json()["rows"] == 1
    original = client.get("/api/bank/behavioral/profile/0007").json()
    assert original["account_id"] == "0007"
    assert original["latest_amount"] == 250
    assert original["factors"]["basis"]["score"] is None
    assert original["is_laundering_flagged"] is None

    ibm_csv = (
        "Timestamp,From Bank,Account,To Bank,Account,Amount Paid,Payment Currency,Payment Format,Is Laundering\n"
        "2025/01/01 01:01,A,0005,B,0001,\"₹10,000\",INR,Wire,1\n"
        "2025/01/01 00:00,A,0005,A,0001,100,INR,Wire,0\n"
        "2025/01/01 01:00,A,0005,A,0001,100,INR,Wire,0\n"
        "2025/01/01 00:00,B,0005,B,0001,200,USD,Wire,0\n"
    ).encode("utf-8")
    upload = client.post("/api/bank/behavioral/upload_csv", files={"file": ("ibm.csv", ibm_csv, "text/csv")})
    assert upload.status_code == 200
    assert upload.json()["status"] == "ok"
    assert upload.json()["filename"] == "ibm.csv"
    assert upload.json()["rows"] == 4
    assert upload.json()["accounts"] == 2
    assert (tmp_path / "behavioral.csv").read_bytes() == ibm_csv

    profiles = client.get("/api/bank/behavioral/profiles", params={"tier": "High-Risk", "search": "0005", "min_score": 75}).json()
    assert [profile["account_id"] for profile in profiles] == ["A:0005"]
    assert client.get("/api/bank/behavioral/profiles", params={"tier": "High-Risk", "offset": 1}).json() == []
    assert client.get("/api/bank/behavioral/stats").json()["tier_distribution"]["High-Risk"] == 1
    account = client.get("/api/bank/behavioral/profile/A%3A0005").json()
    assert account["volume_baseline"] == 2300
    assert account["is_laundering_flagged"] is True
    assert account["factors"]["basis"]["latest_is_cross_bank"] is True
    assert [row["amount"] for row in account["full_timeline"]] == [100, 100, 10000]
    assert frame["sender_account"].tolist() == ["0007"]
    assert client.get("/api/bank/graph/subgraph/0007").json()["nodes"][0] == {
        "id": "0007", "label": "0007", "type": "entity", "risk": 30, "tier": "Trusted", "behavioral_score": 0,
    }

    scored = client.post("/api/bank/behavioral/score_transaction", json={
        "sender_account": "A:0005", "amount": 12000, "from_bank": "A", "to_bank": "B", "payment_format": "Wire",
    })
    assert scored.status_code == 200
    assert scored.json()["volume_baseline"] == 2300
    assert scored.json()["behavioral_score"] > 0
    assert client.get("/api/bank/behavioral/profile/A%3A0005").json()["total_transactions"] == 3

    bad_upload = client.post("/api/bank/behavioral/upload", files={"file": ("bad.csv", b"bad,headers\n1,2", "text/csv")})
    assert bad_upload.status_code == 400
    assert client.get("/api/bank/behavioral/status").json()["filename"] == "ibm.csv"
    monkeypatch.setattr(behavioral, "_uploaded", None)
    monkeypatch.setattr(behavioral, "_upload_version", None)
    assert client.get("/api/bank/behavioral/profiles/A%3A0005").json() == account
