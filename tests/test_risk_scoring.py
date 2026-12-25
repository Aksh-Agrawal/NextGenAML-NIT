"""The model must keep scoring after a restart, and every account must be checked for dormancy."""

from graph_db.manager import GraphManager
from ml.inference import InferenceEngine


def test_a_saved_model_gives_the_same_scores_after_a_restart(inference, graph_manager, tmp_path):
    accounts = graph_manager.get_all_accounts()
    before = [inference.predict(account) for account in accounts]
    assert any(p["fraud_probability"] > 0 for p in before)
    inference.save_model(tmp_path / "model.pt")

    restarted = InferenceEngine(graph_manager)
    assert restarted.load_model(tmp_path / "model.pt")
    assert restarted.description == inference.description != "Rules only"
    assert [restarted.predict(account) for account in accounts] == before


def test_an_account_that_joins_later_is_scored_like_the_others(inference, tmp_path):
    inference.save_model(tmp_path / "model.pt")
    gm = GraphManager()
    gm.load_from_csv("transaction.csv")
    engine = InferenceEngine(gm)
    engine.load_model(tmp_path / "model.pt")
    engine.predict(gm.get_all_accounts()[0])
    gm.add_transaction({"sender": "NEWCOMER", "receiver": "OTHER", "amount": 10, "timestamp": "2026-01-01", "label": 1})

    first = engine.predict("NEWCOMER")
    assert first["fraud_probability"] > 0
    fresh = InferenceEngine(gm)
    fresh.load_model(tmp_path / "model.pt")
    assert [engine.predict(a) for a in gm.get_all_accounts()] == [fresh.predict(a) for a in gm.get_all_accounts()]
    assert engine.predict("NOBODY")["fraud_probability"] == 0


def test_every_dormant_account_is_found():
    gm = GraphManager()
    for sender, receiver, amount, day in [
        ("A", "B", 1, "2026-01-01"), ("C", "D", 2, "2026-01-01"), ("E", "F", 3, "2026-01-01"),
        ("A", "B", 5, "2026-01-31"), ("C", "D", 6, "2026-01-30"), ("E", "X", 7, "2026-03-01"), ("E", "X", 8, "2026-03-02"),
    ]:
        gm.add_transaction({"sender": sender, "receiver": receiver, "amount": amount, "timestamp": day})
    found = gm.detect_dormant_activations()
    # 30 quiet days count, 29 do not. The amount is the payment that ended the longest quiet time.
    assert {(d["account_id"], d["dormant_days"], d["activation_amount"]) for d in found} == {("A", 30, 5), ("B", 30, 5), ("E", 59, 7)}
    assert {d["account_id"] for d in found} == {a for a in gm.get_all_accounts() if gm._is_dormant_activation(a)}
    assert GraphManager().detect_dormant_activations() == []
