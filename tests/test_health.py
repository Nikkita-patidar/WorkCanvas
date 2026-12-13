from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)


def test_health_returns_ok():
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["app"] == "WorkCanvas"
    assert isinstance(data["ai_configured"], bool)


def test_health_never_exposes_api_key():
    body = client.get("/api/health").text.lower()
    assert "sk-ant" not in body
    assert "api_key" not in body


def test_frontend_is_served():
    response = client.get("/")
    assert response.status_code == 200
    assert "WorkCanvas" in response.text
