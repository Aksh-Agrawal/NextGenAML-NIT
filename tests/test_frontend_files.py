"""The page route must serve the exported frontend and nothing outside it."""

import pytest
from fastapi.testclient import TestClient

from api import main


@pytest.fixture()
def pages(tmp_path, monkeypatch):
    out = tmp_path / "frontend" / "out"
    out.mkdir(parents=True)
    (out / "index.html").write_text("home page")
    (out / "bank.html").write_text("bank page")
    (tmp_path / "secret.txt").write_text("TOP SECRET")
    (tmp_path / "secret.html").write_text("TOP SECRET")
    monkeypatch.setattr(main, "_frontend_dir", out)
    return TestClient(main.app), tmp_path


@pytest.mark.parametrize("path", [
    "/..%2f..%2fsecret.txt", "/%2e%2e%2f%2e%2e%2fsecret.txt", "/..%5c..%5csecret.txt", "/..%2f..%2fsecret",
])
def test_files_outside_the_frontend_are_not_served(pages, path):
    client, _ = pages
    assert "SECRET" not in client.get(path).text


def test_absolute_paths_are_not_served(pages):
    client, root = pages
    assert "SECRET" not in client.get(f"/{(root / 'secret.txt').as_posix().replace('/', '%2f')}").text


def test_pages_are_served(pages):
    client, _ = pages
    assert client.get("/bank").text == "bank page"
    assert client.get("/bank?account=1").text == "bank page"
    assert client.get("/").text == "home page"


@pytest.mark.parametrize("old, new", [
    ("/dashboard", "/bank"), ("/alerts", "/bank/alerts"), ("/fund-flow?account=A%201", "/bank/fund-flow?account=A%201"),
    ("/sar-report?accountId=X", "/bank/reports?accountId=X"), ("/simulator/", "/bank/simulator"),
])
def test_old_pages_redirect_to_the_bank_console(pages, old, new):
    client, _ = pages
    reply = client.get(old, follow_redirects=False)
    assert (reply.status_code, reply.headers["location"]) == (307, new)


def test_trailing_slash_finds_the_same_page(pages):
    client, _ = pages
    assert client.get("/bank/").text == "bank page"
