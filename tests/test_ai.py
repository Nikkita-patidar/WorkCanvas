"""Tests for the AI features. Claude is replaced by a fake, so these are free and offline."""
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

from backend.app.config import settings
from backend.app.schemas import WorkflowGraph
from backend.app.services import ai_service
from backend.app.services.ai_service import AIConnection, AIExplanation, AIStep, AIStepExplanation, AIWorkflow
from backend.app.services.layout import auto_layout

FAKE_KEY = "sk-ant-test-not-a-real-key"


def ai_workflow(connections=None, steps=None, name="Order processing"):
    return AIWorkflow(
        name=name,
        description="Handle a new customer order.",
        steps=steps or [
            AIStep(id="n1", type="start", label="Order placed", description="A customer places an order."),
            AIStep(id="n2", type="condition", label="Payment verified?", description="Check the payment."),
            AIStep(id="n3", type="action", label="Confirm order", description="Confirm the order."),
            AIStep(id="n4", type="end", label="Order completed", description="Done."),
            AIStep(id="n5", type="end", label="Order cancelled", description="Stopped."),
        ],
        connections=connections if connections is not None else [
            AIConnection(source="n1", target="n2", label=""),
            AIConnection(source="n2", target="n3", label="Yes"),
            AIConnection(source="n2", target="n5", label="No"),
            AIConnection(source="n3", target="n4", label=""),
        ],
    )


class FakeClaude:
    """Stands in for call_claude: returns queued answers and records each call."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    def __call__(self, system, user_message, output_model):
        self.calls.append({"system": system, "user": user_message, "model": output_model})
        return self.answers.pop(0)


@pytest.fixture
def fake_claude(monkeypatch):
    def install(*answers):
        fake = FakeClaude(*answers)
        monkeypatch.setattr(ai_service, "call_claude", fake)
        return fake
    return install


@pytest.fixture
def with_key(monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", FAKE_KEY)


DESCRIPTION = "When a customer places an order, verify payment, confirm the order, and send a notification."


# ---------- Generate ----------

def test_generate_returns_valid_laid_out_workflow(client, fake_claude):
    fake = fake_claude(ai_workflow())
    response = client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["name"] == "Order processing"
    assert len(data["nodes"]) == 5 and len(data["edges"]) == 4
    assert [e["id"] for e in data["edges"]] == ["e1", "e2", "e3", "e4"]
    assert data["validation"]["valid"] is True
    assert data["repaired"] is False
    assert len(fake.calls) == 1
    assert DESCRIPTION in fake.calls[0]["user"]
    # Laid out top to bottom: start above the decision, decision above the action.
    y = {n["id"]: n["position"]["y"] for n in data["nodes"]}
    assert y["n1"] < y["n2"] < y["n3"] < y["n4"]


def test_generate_does_not_save(client, fake_claude):
    fake_claude(ai_workflow())
    client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert client.get("/api/workflows").json() == []


def test_generate_repairs_invalid_workflow(client, fake_claude):
    broken = ai_workflow(connections=[AIConnection(source="n1", target="n2", label="")])
    fake = fake_claude(broken, ai_workflow())
    data = client.post("/api/workflows/generate", json={"description": DESCRIPTION}).json()
    assert data["repaired"] is True
    assert data["validation"]["valid"] is True
    assert len(fake.calls) == 2
    # The repair request shows Claude the problems the validator found.
    assert "[DEAD_END]" in fake.calls[1]["user"]
    assert DESCRIPTION in fake.calls[1]["user"]


def test_generate_keeps_original_if_repair_is_worse(client, fake_claude):
    slightly_broken = ai_workflow(connections=[
        AIConnection(source="n1", target="n2", label=""),
        AIConnection(source="n2", target="n3", label="Yes"),
        AIConnection(source="n2", target="n5", label="No"),
        AIConnection(source="n3", target="n4", label=""),
        AIConnection(source="n3", target="n3", label=""),  # 1 error: self loop
    ])
    much_worse = ai_workflow(connections=[])
    fake_claude(slightly_broken, much_worse)
    data = client.post("/api/workflows/generate", json={"description": DESCRIPTION}).json()
    assert data["repaired"] is False
    assert [e["code"] for e in data["validation"]["errors"]] == ["SELF_LOOP"]


def test_generate_rejects_too_short_description(client):
    assert client.post("/api/workflows/generate", json={"description": "hi"}).status_code == 422


def test_generate_rejects_missing_description(client):
    assert client.post("/api/workflows/generate", json={}).status_code == 422


def test_generated_text_is_cleaned_and_clipped():
    ai = ai_workflow(steps=[
        AIStep(id="n1", type="start", label="   ", description="line one\nline two"),
        AIStep(id="n2", type="end", label="x" * 500, description=""),
    ], connections=[AIConnection(source="n1", target="n2", label="y" * 100)])
    graph = ai_service.to_graph(ai)
    assert graph.nodes[0].label == "Untitled step"
    assert graph.nodes[0].description == "line one line two"
    assert len(graph.nodes[1].label) == 200
    assert len(graph.edges[0].label) == 50


# ---------- Explain ----------

ORDER_GRAPH = {
    "name": "Order processing",
    "nodes": [
        {"id": "n1", "type": "start", "label": "Order placed"},
        {"id": "n2", "type": "action", "label": "Confirm order"},
        {"id": "n3", "type": "end", "label": "Done"},
    ],
    "edges": [{"id": "e1", "source": "n1", "target": "n2"}, {"id": "e2", "source": "n2", "target": "n3"}],
}


def test_explain_returns_summary_and_steps_in_order(client, fake_claude):
    fake = fake_claude(AIExplanation(summary="  Handles an order.  ", steps=[
        AIStepExplanation(node_id="n3", explanation="The workflow ends."),
        AIStepExplanation(node_id="n1", explanation="It starts when an order is placed."),
        AIStepExplanation(node_id="ghost", explanation="Not a real step."),
        AIStepExplanation(node_id="n2", explanation="The order is confirmed."),
    ]))
    response = client.post("/api/workflows/explain", json=ORDER_GRAPH)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["summary"] == "Handles an order."
    assert [s["node_id"] for s in data["steps"]] == ["n1", "n2", "n3"]  # workflow order, ghost dropped
    assert data["steps"][1]["label"] == "Confirm order"
    assert '"Confirm order"' in fake.calls[0]["user"]


def test_explain_empty_workflow_returns_400(client):
    response = client.post("/api/workflows/explain", json={"nodes": [], "edges": []})
    assert response.status_code == 400
    assert "nothing to explain" in response.json()["detail"].lower()


# ---------- Real call_claude: configuration and error handling ----------

def test_no_api_key_gives_clear_503(client, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    response = client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert response.status_code == 503
    assert ".env" in response.json()["detail"]


def fake_sdk(monkeypatch, *, raises=None, returns=None):
    """Replace the Anthropic client; record the arguments it was called with."""
    seen = {}

    def parse(**kwargs):
        seen.update(kwargs)
        if raises:
            raise raises
        return returns

    client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(parse=parse)))
    monkeypatch.setattr(ai_service, "get_client", lambda: client)
    return seen


def http_response(status):
    return httpx2.Response(status, request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages"))


@pytest.mark.parametrize("error, status, words", [
    (anthropic.AuthenticationError("bad key " + FAKE_KEY, response=http_response(401), body=None), 503, "rejected"),
    (anthropic.RateLimitError("slow down", response=http_response(429), body=None), 429, "busy"),
    (anthropic.InternalServerError("oops", response=http_response(500), body=None), 502, "problem"),
    (anthropic.APITimeoutError(request=httpx2.Request("POST", "https://x")), 504, "too long"),
    (anthropic.APIConnectionError(request=httpx2.Request("POST", "https://x")), 503, "connect"),
])
def test_api_errors_become_friendly_messages(client, monkeypatch, with_key, error, status, words):
    fake_sdk(monkeypatch, raises=error)
    response = client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert response.status_code == status
    assert words in response.json()["detail"]
    assert FAKE_KEY not in response.text  # the key is never sent to the browser


def test_refusal_gives_clear_error(client, monkeypatch, with_key):
    fake_sdk(monkeypatch, returns=SimpleNamespace(stop_reason="refusal", parsed_output=None))
    response = client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert response.status_code == 422
    assert "declined" in response.json()["detail"]


def test_truncated_answer_gives_clear_error(client, monkeypatch, with_key):
    fake_sdk(monkeypatch, returns=SimpleNamespace(stop_reason="max_tokens", parsed_output=None))
    assert client.post("/api/workflows/generate", json={"description": DESCRIPTION}).status_code == 502


def test_request_uses_structured_output_and_fallbacks(client, monkeypatch, with_key):
    monkeypatch.setattr(settings, "anthropic_model", "claude-opus-5-5")
    seen = fake_sdk(monkeypatch, returns=SimpleNamespace(stop_reason="end_turn", parsed_output=ai_workflow()))
    assert client.post("/api/workflows/generate", json={"description": DESCRIPTION}).status_code == 200
    assert seen["model"] == "claude-opus-5-5"
    assert seen["output_format"] is AIWorkflow
    assert seen["fallbacks"] == "default"
    assert seen["betas"] == [ai_service.FALLBACK_BETA]


def test_fallbacks_skipped_for_models_without_support(client, monkeypatch, with_key):
    monkeypatch.setattr(settings, "anthropic_model", "claude-haiku-5-5")
    seen = fake_sdk(monkeypatch, returns=SimpleNamespace(stop_reason="end_turn", parsed_output=ai_workflow()))
    client.post("/api/workflows/generate", json={"description": DESCRIPTION})
    assert "fallbacks" not in seen and "betas" not in seen


# ---------- Layout ----------

def test_layout_puts_end_below_longer_branch():
    graph = WorkflowGraph(
        nodes=[
            {"id": "s", "type": "start", "label": "S"},
            {"id": "c", "type": "condition", "label": "C?"},
            {"id": "a", "type": "action", "label": "A"},
            {"id": "b", "type": "action", "label": "B"},
            {"id": "e", "type": "end", "label": "E"},
        ],
        edges=[
            {"id": "1", "source": "s", "target": "c"},
            {"id": "2", "source": "c", "target": "e", "label": "No"},   # short path
            {"id": "3", "source": "c", "target": "a", "label": "Yes"},
            {"id": "4", "source": "a", "target": "b"},
            {"id": "5", "source": "b", "target": "e"},
        ],
    )
    y = {n.id: n.position.y for n in auto_layout(graph).nodes}
    assert y["s"] < y["c"] < y["a"] < y["b"] < y["e"]


def test_layout_spreads_siblings_horizontally():
    graph = WorkflowGraph(
        nodes=[{"id": "s", "type": "start", "label": "S"},
               {"id": "x", "type": "end", "label": "X"}, {"id": "z", "type": "end", "label": "Z"}],
        edges=[{"id": "1", "source": "s", "target": "x"}, {"id": "2", "source": "s", "target": "z"}],
    )
    nodes = {n.id: n.position for n in auto_layout(graph).nodes}
    assert nodes["x"].y == nodes["z"].y
    assert nodes["x"].x < nodes["z"].x


def test_layout_endpoint_arranges_positions(client):
    graph = {
        "nodes": [{"id": "s", "type": "start", "label": "S", "position": {"x": 999, "y": 999}},
                  {"id": "e", "type": "end", "label": "E", "position": {"x": 999, "y": 999}}],
        "edges": [{"id": "1", "source": "s", "target": "e"}],
    }
    data = client.post("/api/workflows/layout", json=graph).json()
    y = {n["id"]: n["position"]["y"] for n in data["nodes"]}
    assert y["s"] < y["e"]
    assert data["edges"] == [{"id": "1", "source": "s", "target": "e", "label": ""}]
