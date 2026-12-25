"""Nothing invented reaches the bank console: only real drafts, real transfers and real scoring."""

import numpy as np

from api.db import read
from api.models import Report
from ml.model import FallbackClassifier


def test_only_generated_drafts_are_listed(bank, monkeypatch, graph_manager, risk_engine):
    from api import main
    monkeypatch.setattr(main, "graph_manager", graph_manager)
    monkeypatch.setattr(main, "risk_engine", risk_engine)

    assert bank.get("/api/bank/reports/").json()["items"] == []
    assert bank.post("/api/bank/reports/generate", json={"account_id": "NOBODY"}).status_code == 404

    draft = bank.post("/api/bank/reports/generate", json={"account_id": next(iter(graph_manager.G))}).json()
    assert "Model score: not in use" in draft["report_text"]      # main's own engine is not loaded in tests
    assert draft["report_text"].startswith("DRAFT") and draft["created_by"] == "bankadmin"
    assert bank.get("/api/bank/reports/").json()["items"] == [draft]
    with read() as session:
        assert session.query(Report).count() == 1


def test_links_are_real_transfers_only(bank, monkeypatch, graph_manager):
    from api import main
    monkeypatch.setattr(main, "graph_manager", graph_manager)
    source, target = next(iter(graph_manager.G.edges))
    links = bank.get("/api/bank/graph/links", params={"account": [source, target, "NOBODY"]}).json()
    assert {(link["source"], link["target"]) for link in links} == {
        (u, v) for u, v in graph_manager.G.edges if u in (source, target) and v in (source, target)}
    assert (source, target) in {(link["source"], link["target"]) for link in links}


def test_an_untrained_model_does_not_invent_scores():
    assert FallbackClassifier().predict_proba(np.ones((3, 8)))[:, 1].tolist() == [0, 0, 0]


def test_the_console_names_what_really_scores(inference, tmp_path, graph_manager):
    from ml.inference import InferenceEngine
    assert inference.description != "Rules only"
    assert InferenceEngine(graph_manager).description == "Rules only"
