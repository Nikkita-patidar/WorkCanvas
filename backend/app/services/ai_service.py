"""Claude integration: generate workflows from text, and explain workflows.

Flow for generation:
  1. Send the user's description to Claude with the prompt in prompts/generate.txt.
     Claude must answer in a fixed JSON shape (structured outputs), so we never
     have to guess-parse free text.
  2. Convert the answer into a WorkflowGraph and lay it out on the canvas.
  3. Run the validator. If it finds errors, ask Claude once to fix them.

All Claude errors are turned into AIServiceError with a message that is safe
to show to users (no API keys, no internal details).
"""
import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Literal, TypeVar

import anthropic
from pydantic import BaseModel

from backend.app.config import settings
from backend.app.schemas import (
    MAX_EDGES,
    MAX_NODES,
    Edge,
    ExplainResponse,
    GenerateResponse,
    Node,
    StepExplanation,
    ValidationResult,
    WorkflowGraph,
)
from backend.app.services.layout import auto_layout
from backend.app.services.validator import validate_workflow

logger = logging.getLogger("workcanvas.ai")

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"
MAX_TOKENS = 16000
TIMEOUT_SECONDS = 180

# Models that support server-side refusal fallbacks ("fallbacks": "default").
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"}
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AIServiceError(Exception):
    """An AI failure with a user-safe message and the HTTP status to return."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


# ---------- The shapes Claude must answer in ----------
# Kept deliberately simple (no length limits etc.) so they work as
# structured-output schemas; we clean the values up afterwards.

class AIStep(BaseModel):
    id: str
    type: Literal["start", "action", "condition", "end"]
    label: str
    description: str


class AIConnection(BaseModel):
    source: str
    target: str
    label: str


class AIWorkflow(BaseModel):
    name: str
    description: str
    steps: list[AIStep]
    connections: list[AIConnection]


class AIStepExplanation(BaseModel):
    node_id: str
    explanation: str


class AIExplanation(BaseModel):
    summary: str
    steps: list[AIStepExplanation]


# ---------- Talking to Claude ----------

@lru_cache(maxsize=None)
def load_prompt(name: str) -> str:
    return (PROMPTS_DIR / f"{name}.txt").read_text(encoding="utf-8")


@lru_cache(maxsize=1)
def get_client() -> anthropic.Anthropic:
    # No key passed here on purpose: the SDK reads ANTHROPIC_API_KEY from the
    # environment (loaded from .env by config.py).
    return anthropic.Anthropic(timeout=TIMEOUT_SECONDS, max_retries=2)


T = TypeVar("T", bound=BaseModel)


def call_claude(system: str, user_message: str, output_model: type[T]) -> T:
    """Send one request to Claude and return its answer as `output_model`.

    Tests replace this function with a fake, so they never call the real API.
    """
    if not settings.ai_configured:
        raise AIServiceError(
            "AI is not set up yet. Add your Anthropic API key to the .env file "
            "(ANTHROPIC_API_KEY=...) and restart the server.",
            status_code=503,
        )

    extra = {}
    if settings.anthropic_model in FALLBACK_MODELS:
        # If Claude declines a request for safety reasons, let the API retry
        # it automatically on a suitable fallback model.
        extra = {"betas": [FALLBACK_BETA], "fallbacks": "default"}

    try:
        response = get_client().beta.messages.parse(
            model=settings.anthropic_model,
            max_tokens=MAX_TOKENS,
            system=system,
            messages=[{"role": "user", "content": user_message}],
            output_format=output_model,
            output_config={"effort": "medium"},
            **extra,
        )
    except anthropic.AuthenticationError:
        raise AIServiceError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in your .env file.", 503)
    except anthropic.PermissionDeniedError:
        raise AIServiceError("This API key doesn't have permission to use the selected model.", 503)
    except anthropic.NotFoundError:
        raise AIServiceError(f'The model "{settings.anthropic_model}" was not found. Check ANTHROPIC_MODEL in your .env file.', 503)
    except anthropic.RateLimitError:
        raise AIServiceError("The AI service is busy right now (rate limit reached). Please wait a minute and try again.", 429)
    except anthropic.BadRequestError as e:
        logger.error("Claude rejected the request: %s", e.message)
        raise AIServiceError("The AI service rejected the request. Try rephrasing your description.", 502)
    except anthropic.APIStatusError as e:
        logger.error("Claude API error %s: %s", e.status_code, e.message)
        raise AIServiceError("The AI service had a problem. Please try again in a moment.", 502)
    except anthropic.APITimeoutError:
        raise AIServiceError("The AI took too long to respond. Please try again.", 504)
    except anthropic.APIConnectionError:
        raise AIServiceError("Couldn't connect to the AI service. Check your internet connection.", 503)

    if response.stop_reason == "refusal":
        raise AIServiceError("The AI declined this request. Try describing a different business process.", 422)
    if response.stop_reason == "max_tokens":
        raise AIServiceError("The workflow was too large for the AI to finish. Try a shorter description.", 502)
    if response.parsed_output is None:
        logger.error("Claude returned no parsable output (stop_reason=%s)", response.stop_reason)
        raise AIServiceError("The AI returned an unexpected answer. Please try again.", 502)
    return response.parsed_output


# ---------- Generate ----------

def _clip(text: str, limit: int, fallback: str = "") -> str:
    text = " ".join((text or "").split())  # collapse whitespace and newlines
    return text[:limit].rstrip() or fallback


def to_graph(ai: AIWorkflow) -> WorkflowGraph:
    """Convert Claude's answer into our WorkflowGraph (clean, limited, laid out)."""
    if len(ai.steps) > MAX_NODES or len(ai.connections) > MAX_EDGES:
        raise AIServiceError("The generated workflow is too large. Try a shorter description.", 502)
    nodes = [
        Node(
            id=_clip(s.id, 64, f"n{i}"),
            type=s.type,
            label=_clip(s.label, 200, "Untitled step"),
            description=_clip(s.description, 2000),
        )
        for i, s in enumerate(ai.steps, 1)
    ]
    edges = [
        Edge(id=f"e{i}", source=_clip(c.source, 64, "?"), target=_clip(c.target, 64, "?"), label=_clip(c.label, 50))
        for i, c in enumerate(ai.connections, 1)
    ]
    return auto_layout(WorkflowGraph(nodes=nodes, edges=edges))


def _to_ai_json(ai: AIWorkflow) -> str:
    return json.dumps(ai.model_dump(), indent=2, ensure_ascii=False)


def _problems_text(result: ValidationResult) -> str:
    return "\n".join(f"- [{i.code}] {i.message}" for i in result.errors)


def generate_workflow(description: str) -> GenerateResponse:
    system = load_prompt("generate")
    user_message = f"<process_description>\n{description}\n</process_description>"

    ai = call_claude(system, user_message, AIWorkflow)
    graph = to_graph(ai)
    result = validate_workflow(graph)
    repaired = False

    if not result.valid:
        # One repair attempt: show Claude its own workflow and the problems found.
        logger.info("Generated workflow had %d error(s); asking Claude to fix them", len(result.errors))
        repair_message = load_prompt("repair").format(
            description=description, workflow_json=_to_ai_json(ai), problems=_problems_text(result)
        )
        fixed_ai = call_claude(system, repair_message, AIWorkflow)
        fixed_graph = to_graph(fixed_ai)
        fixed_result = validate_workflow(fixed_graph)
        # Keep whichever version has fewer errors.
        if len(fixed_result.errors) <= len(result.errors):
            ai, graph, result, repaired = fixed_ai, fixed_graph, fixed_result, True

    return GenerateResponse(
        name=_clip(ai.name, 120, "Untitled workflow"),
        description=_clip(ai.description, 2000),
        nodes=graph.nodes,
        edges=graph.edges,
        validation=result,
        repaired=repaired,
    )


# ---------- Explain ----------

def explain_workflow(graph: WorkflowGraph, name: str = "", description: str = "") -> ExplainResponse:
    if not graph.nodes:
        raise AIServiceError("There's nothing to explain yet. Add some steps first.", 400)

    payload = {
        "name": name,
        "description": description,
        "steps": [{"id": n.id, "type": n.type, "label": n.label, "description": n.description} for n in graph.nodes],
        "connections": [{"source": e.source, "target": e.target, "label": e.label} for e in graph.edges],
    }
    user_message = f"<workflow_json>\n{json.dumps(payload, indent=2, ensure_ascii=False)}\n</workflow_json>"
    ai = call_claude(load_prompt("explain"), user_message, AIExplanation)

    # Keep only explanations for real steps, in the workflow's own order.
    by_id = {s.node_id: s.explanation.strip() for s in ai.steps}
    steps = [
        StepExplanation(node_id=n.id, label=n.label, explanation=by_id[n.id])
        for n in dict((n.id, n) for n in graph.nodes).values()
        if by_id.get(n.id)
    ]
    return ExplainResponse(summary=ai.summary.strip(), steps=steps)
