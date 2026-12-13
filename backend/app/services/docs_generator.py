"""Documentation generator: turns a workflow into a readable document.

Works without AI: everything comes from the workflow itself (steps, branches,
validation). If an AI explanation is supplied, it is woven in as well.

One structure, two outputs: Markdown (.md) and plain text (.txt).
"""
import re
from collections import deque
from datetime import datetime, timezone

from backend.app.schemas import ExplainResponse, Node, WorkflowGraph
from backend.app.services.validator import validate_workflow

TYPE_NAMES = {"start": "Start", "action": "Action", "condition": "Decision", "end": "End"}


# ---------- Writers: the same document in two formats ----------

class MarkdownWriter:
    def __init__(self):
        self.lines: list[str] = []

    @staticmethod
    def esc(text: str) -> str:
        """Escape characters that Markdown would treat as formatting."""
        return re.sub(r"([\\`*_\[\]<>|#])", r"\\\1", " ".join(str(text).split()))

    def bold(self, text: str) -> str:
        return f"**{text}**"

    def title(self, text):
        self.lines += [f"# {self.esc(text)}", ""]

    def heading(self, text):
        self.lines += [f"## {text}", ""]

    def subheading(self, text):
        self.lines += [f"### {text}", ""]

    def para(self, text):
        self.lines += [text, ""]

    def note(self, text):
        self.lines += [f"> {text}", ""]

    def bullets(self, items):
        self.lines += [f"- {i}" for i in items] + [""]

    def table(self, headers, rows):
        self.lines.append("| " + " | ".join(headers) + " |")
        self.lines.append("|" + "|".join(" --- " for _ in headers) + "|")
        self.lines += ["| " + " | ".join(row) + " |" for row in rows]
        self.lines.append("")

    def rule(self):
        self.lines += ["---", ""]

    def text(self) -> str:
        return "\n".join(self.lines).rstrip() + "\n"


class TextWriter(MarkdownWriter):
    @staticmethod
    def esc(text: str) -> str:
        return " ".join(str(text).split())

    def bold(self, text: str) -> str:
        return text

    def title(self, text):
        t = self.esc(text)
        self.lines += [t.upper(), "=" * len(t), ""]

    def heading(self, text):
        self.lines += [text, "-" * len(text), ""]

    def subheading(self, text):
        self.lines += [text, ""]

    def note(self, text):
        self.lines += [text, ""]

    def bullets(self, items):
        self.lines += [f"  * {i}" for i in items] + [""]

    def table(self, headers, rows):
        widths = [max(len(h), *(len(r[i]) for r in rows)) for i, h in enumerate(headers)]
        fmt = lambda cells: "  " + "   ".join(c.ljust(w) for c, w in zip(cells, widths)).rstrip()
        self.lines += [fmt(headers), fmt(["-" * w for w in widths])] + [fmt(r) for r in rows] + [""]

    def rule(self):
        self.lines += ["-" * 60, ""]


# ---------- Helpers ----------

def step_order(graph: WorkflowGraph) -> list[Node]:
    """Steps in the order you meet them walking from the start; unconnected ones last."""
    nodes = {}
    for n in graph.nodes:
        nodes.setdefault(n.id, n)
    children: dict[str, list[str]] = {i: [] for i in nodes}
    for e in graph.edges:
        if e.source in nodes and e.target in nodes:
            children[e.source].append(e.target)

    starts = [n.id for n in nodes.values() if n.type == "start"]
    seen, order = set(starts), list(starts)
    queue = deque(starts)
    while queue:
        for nxt in children[queue.popleft()]:
            if nxt not in seen:
                seen.add(nxt)
                order.append(nxt)
                queue.append(nxt)
    # Put end steps after the others, so outcomes come last.
    order = [i for i in order if nodes[i].type != "end"] + [i for i in order if nodes[i].type == "end"]
    order += [i for i in nodes if i not in seen]
    return [nodes[i] for i in order]


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug[:60] or "workflow"


# ---------- The document ----------

def generate_document(
    graph: WorkflowGraph,
    name: str = "",
    description: str = "",
    explanation: ExplainResponse | None = None,
    fmt: str = "markdown",
    now: datetime | None = None,
) -> str:
    w = MarkdownWriter() if fmt == "markdown" else TextWriter()
    esc = w.esc
    name = name.strip() or "Untitled workflow"
    now = now or datetime.now(timezone.utc)

    ordered = step_order(graph)
    number = {n.id: i for i, n in enumerate(ordered, 1)}
    by_id = {n.id: n for n in ordered}
    explained = {s.node_id: s.explanation for s in explanation.steps} if explanation else {}
    validation = validate_workflow(graph)
    counts = {t: sum(1 for n in ordered if n.type == t) for t in TYPE_NAMES}

    def ref(node_id: str) -> str:
        n = by_id.get(node_id)
        return f"{esc(n.label)} (step {number[node_id]})" if n else esc(node_id)

    # Title and overview
    w.title(name)
    if description.strip():
        w.note(esc(description))
    w.para(f"Generated by WorkCanvas on {now.strftime('%d %B %Y')}.")

    w.heading("Overview")
    status = ("Valid: no structural problems found" if validation.valid and not validation.warnings
              else "Valid, with suggestions" if validation.valid
              else f"{len(validation.errors)} problem(s) to fix")
    w.bullets([
        f"{w.bold('Steps:')} {len(ordered)} ({counts['start']} start, {counts['action']} action, "
        f"{counts['condition']} decision, {counts['end']} end)",
        f"{w.bold('Connections:')} {len(graph.edges)}",
        f"{w.bold('Status:')} {status}",
    ])

    if explanation and explanation.summary.strip():
        w.heading("Summary")
        w.para(esc(explanation.summary))

    # Steps
    w.heading("Steps")
    if not ordered:
        w.para("This workflow has no steps yet.")
    for n in ordered:
        w.subheading(f"{number[n.id]}. {esc(n.label)} ({TYPE_NAMES.get(n.type, n.type)})")
        if n.description.strip():
            w.para(esc(n.description))
        if explained.get(n.id):
            w.para(f"{w.bold('In plain words:')} {esc(explained[n.id])}")
        outgoing = [e for e in graph.edges if e.source == n.id]
        if n.type == "end":
            w.para("The workflow ends here.")
        elif not outgoing:
            w.para("Next: nothing (this step doesn't lead anywhere yet).")
        elif len(outgoing) == 1 and not outgoing[0].label:
            w.para(f"Next: {ref(outgoing[0].target)}")
        else:
            w.para("Next:")
            w.bullets([f"{w.bold(esc(e.label) if e.label else 'Then')} -> {ref(e.target)}" for e in outgoing])

    # Decision table
    decisions = [n for n in ordered if n.type == "condition"]
    if decisions:
        w.heading("Decision points")
        rows = [[esc(d.label), esc(e.label) or "(no label)", ref(e.target)]
                for d in decisions for e in graph.edges if e.source == d.id]
        if rows:
            w.table(["Decision", "Answer", "Leads to"], rows)
        else:
            w.para("The decisions have no paths yet.")

    # Outcomes
    ends = [n for n in ordered if n.type == "end"]
    if ends:
        w.heading("Possible outcomes")
        w.bullets([f"{esc(n.label)}" + (f": {esc(n.description)}" if n.description.strip() else "") for n in ends])

    # Validation
    w.heading("Validation")
    if validation.valid and not validation.warnings:
        w.para("No structural problems found. The workflow has a start, an end, and every step is connected.")
    if validation.errors:
        w.para(w.bold("Problems to fix:"))
        w.bullets([esc(i.message) for i in validation.errors])
    if validation.warnings:
        w.para(w.bold("Suggestions:"))
        w.bullets([esc(i.message) for i in validation.warnings])

    w.rule()
    w.para("This document describes a workflow design created in WorkCanvas. "
           "WorkCanvas does not carry out these steps; they show how the process is meant to work.")
    return w.text()
