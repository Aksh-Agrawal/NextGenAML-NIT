import pytest


@pytest.fixture()
def client(bank):
    return bank


def test_list_accounts(client):
    r = client.get("/api/bank/simulator/accounts")
    assert r.status_code == 200
    accounts = r.json()
    assert len(accounts) == 11
    assert {"account_id", "name", "balance", "upi_id"} <= set(accounts[0])


def test_stats_endpoint(client):
    r = client.get("/api/bank/simulator/stats")
    assert r.status_code == 200
    body = r.json()
    assert "high_risk_accounts" in body
    assert "active_accounts" in body
    assert body["stream"]["state"] in ("idle", "running", "paused", "completed")


def test_bank_cannot_pay_as_a_customer(client):
    assert client.post("/api/bank/simulator/pay", json={}).status_code == 405


def test_simulate_preset(client):
    r = client.post("/api/bank/simulator/simulate", json={"preset": "normal_user"})
    assert r.status_code == 200
    assert r.json()["transaction"]["status"] == "success"


def test_presets_list(client):
    r = client.get("/api/bank/simulator/presets")
    assert r.status_code == 200
    body = r.json()
    assert len(body["presets"]) == 9
    assert 5 in body["tps_options"]


def test_stream_control_cycle(client):
    r = client.post("/api/bank/simulator/stream/start", json={"tps": 5})
    assert r.status_code == 200
    assert r.json()["state"] == "running"

    r = client.post("/api/bank/simulator/stream/stop", json={})
    assert r.status_code == 200
    assert r.json()["state"] == "stopped"


def test_stream_control_invalid_tps(client):
    r = client.post("/api/bank/simulator/stream/start", json={"tps": 7})
    assert r.status_code == 200
    assert r.json()["status"] == "error"


def test_history_and_alerts_endpoints(client):
    r = client.get("/api/bank/simulator/history?limit=10")
    assert r.status_code == 200
    assert r.json()["total"] >= 0

    r = client.get("/api/bank/simulator/alerts?limit=10")
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_bank_live_feed_gets_the_whole_event(client):
    with client.websocket_connect("/ws/live") as ws:
        sent = client.post("/api/bank/simulator/simulate", json={"preset": "normal_user"}).json()
        msg = ws.receive_json()
        assert msg["type"] == "NEW_TRANSACTION"
        assert msg["transaction"]["transaction_id"] == sent["transaction"]["transaction_id"]
        assert {"stats", "graph_delta", "tx_risk"} <= set(msg)
