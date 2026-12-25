"""Every registered route is private unless it is on the short public list below."""

import re

import pytest
from fastapi.routing import APIRoute, APIWebSocketRoute
from starlette.routing import Mount
from starlette.websockets import WebSocketDisconnect

from api.main import app as real_app

PUBLIC = {"/", "/{path:path}", "/api/health", "/api/auth/sign-in", "/api/auth/signup"}
SHARED = "/api/auth/"

HTTP_ROUTES = [(method, r.path) for r in real_app.routes if isinstance(r, APIRoute) for method in sorted(r.methods)]
PRIVATE = [(m, p) for m, p in HTTP_ROUTES if p not in PUBLIC]
BANK = [(m, p) for m, p in PRIVATE if p.startswith("/api/bank/")]
CUSTOMER = [(m, p) for m, p in PRIVATE if p.startswith("/api/customer/")]


def call(client, method, path):
    return client.request(method, re.sub(r"{[^}]+}", "X", path)).status_code


def test_only_known_kinds_of_route_exist():
    others = [r for r in real_app.routes if not isinstance(r, (APIRoute, APIWebSocketRoute))]
    assert [r.path for r in others if not (isinstance(r, Mount) and r.path == "/_next")] == []


def test_every_private_route_has_an_owner():
    assert BANK and CUSTOMER
    assert [p for _, p in PRIVATE if not p.startswith(("/api/bank/", "/api/customer/", SHARED))] == []


def test_signed_out_is_401_on_every_private_route(browser):
    client = browser()
    assert {(m, p): call(client, m, p) for m, p in PRIVATE} == {route: 401 for route in PRIVATE}


def test_customer_is_403_on_every_bank_route(sign_in_as):
    client = sign_in_as("RAHUL")
    assert {(m, p): call(client, m, p) for m, p in BANK} == {route: 403 for route in BANK}


def test_bank_is_403_on_every_customer_route(bank):
    assert {(m, p): call(bank, m, p) for m, p in CUSTOMER} == {route: 403 for route in CUSTOMER}


def test_a_forgotten_new_route_is_private(app, browser, bank, sign_in_as):
    app.add_api_route("/forgotten", lambda: "leak", methods=["POST"])
    try:
        assert browser().post("/forgotten").status_code == 401
        assert bank.post("/forgotten").status_code == 403
        assert sign_in_as("RAHUL").post("/forgotten").status_code == 403
    finally:
        app.router.routes.pop()


@pytest.mark.parametrize("path", ["/api/nothing", "/docs", "/openapi.json", "/simulator/accounts"])
def test_unknown_paths_reveal_nothing(browser, path):
    reply = browser().get(path)
    assert reply.status_code == 404 or "html" in reply.headers["content-type"] or reply.json().get("health")


def test_public_health_has_no_numbers(browser):
    assert browser().get("/api/health").json() == {"status": "ok"}


def refused(client, **options):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/live", **options) as ws:
            ws.receive_json()
    return True


def test_live_feed_needs_a_session_and_our_origin(browser, bank):
    assert refused(browser())
    assert refused(bank, headers={"origin": "https://evil.example"})
    with bank.websocket_connect("/ws/live") as ws:
        ws.send_text("ping")
        assert ws.receive_json() == {"type": "PONG"}
