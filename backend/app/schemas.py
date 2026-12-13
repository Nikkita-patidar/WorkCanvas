"""Pydantic schemas: the exact shape of data the API accepts and returns.

FastAPI checks every request against these automatically and replies
with a clear 422 error if something is missing or the wrong type.

Note: these only check the *shape* of a workflow. Structural rules
(exactly one start node, no broken connections, ...) are checked by
the validator in Phase 3, so users can still save unfinished drafts.
"""
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

MAX_NODES = 200
MAX_EDGES = 400

# SQLite stores times without a timezone; all our times are UTC, so say so
# (the API then returns e.g. "2026-12-13T10:12:44Z" and browsers convert correctly).
UtcDatetime = Annotated[
    datetime, AfterValidator(lambda d: d if d.tzinfo else d.replace(tzinfo=timezone.utc))
]

NodeType = Literal["start", "action", "condition", "end"]

Id = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class Position(BaseModel):
    x: float = 0
    y: float = 0


class Node(BaseModel):
    id: Id
    type: NodeType
    label: Label
    description: Description = ""
    position: Position = Field(default_factory=Position)


class Edge(BaseModel):
    id: Id
    source: Id
    target: Id
    # Optional label, e.g. "Yes" / "No" on the branches of a condition node.
    label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)] = ""


class WorkflowGraph(BaseModel):
    """Just the diagram: nodes and the connections between them."""
    nodes: list[Node] = Field(default_factory=list, max_length=MAX_NODES)
    edges: list[Edge] = Field(default_factory=list, max_length=MAX_EDGES)


class WorkflowCreate(WorkflowGraph):
    name: Name
    description: Description = ""


class WorkflowUpdate(BaseModel):
    """All fields optional: send only what you want to change."""
    name: Name | None = None
    description: Description | None = None
    nodes: list[Node] | None = Field(default=None, max_length=MAX_NODES)
    edges: list[Edge] | None = Field(default=None, max_length=MAX_EDGES)


class WorkflowSummary(BaseModel):
    """Lightweight version for lists (no nodes/edges)."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str
    node_count: int
    edge_count: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class WorkflowOut(WorkflowCreate):
    """A saved workflow, as returned by the API."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class ValidationIssue(BaseModel):
    code: str                  # machine-readable, e.g. "MISSING_START"
    message: str               # plain-English explanation for the user
    node_id: str | None = None # the step it's about, so the editor can highlight it
    edge_id: str | None = None # the connection it's about


class ValidationResult(BaseModel):
    valid: bool                # True when there are no errors (warnings are OK)
    errors: list[ValidationIssue] = Field(default_factory=list)
    warnings: list[ValidationIssue] = Field(default_factory=list)


# ---------- AI endpoints ----------

class GenerateRequest(BaseModel):
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=4000)]


class GenerateResponse(WorkflowCreate):
    """A generated (not yet saved) workflow, plus its validation result."""
    validation: ValidationResult
    repaired: bool = False  # True if a second AI pass was needed to fix problems


class ExplainRequest(WorkflowGraph):
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""
    description: Description = ""


class StepExplanation(BaseModel):
    node_id: str
    label: str
    explanation: str


class ExplainResponse(BaseModel):
    summary: str
    steps: list[StepExplanation]


# ---------- Documentation ----------

class DocumentRequest(ExplainRequest):
    format: Literal["markdown", "text"] = "markdown"
    explanation: ExplainResponse | None = None  # optional AI explanation to include


class DocumentResponse(BaseModel):
    format: Literal["markdown", "text"]
    filename: str
    content: str
