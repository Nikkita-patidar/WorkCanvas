"""Tests for the optional password and security headers."""
import base64

import pytest

from backend.app.config import settings


def basic(password, user="me"):
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()}


@pytest.fixture
def password(monkeypatch):
    monkeypatch.setattr(settings, "app_password", "correct horse")


def test_no_password_by_default(client):
    assert client.get("/api/workflows").status_code == 200


def test_password_required_when_set(client, password):
    response = client.get("/api/workflows")
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Basic")
    assert client.get("/").status_code == 401  # the page too, not just the API


def test_wrong_password_rejected(client, password):
    assert client.get("/api/workflows", headers=basic("wrong")).status_code == 401
    assert client.get("/api/workflows", headers={"Authorization": "Basic not-base64!!"}).status_code == 401
    assert client.get("/api/workflows", headers={"Authorization": "Bearer correct horse"}).status_code == 401


def test_correct_password_accepted(client, password):
    assert client.get("/api/workflows", headers=basic("correct horse")).status_code == 200
    assert client.get("/api/workflows", headers=basic("correct horse", user="anyone")).status_code == 200


def test_health_stays_open_for_hosting_checks(client, password):
    assert client.get("/api/health").status_code == 200


def test_security_headers(client):
    headers = client.get("/api/health").headers
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
