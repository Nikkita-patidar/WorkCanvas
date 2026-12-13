"""Workflow validation: finds structural problems in a workflow diagram.

Errors   = the workflow is broken (e.g. no start step, a step nobody can reach).
Warnings = it works, but something looks unintended (e.g. an unlabelled branch).

This module has no web or database code, so it can be reused anywhere
(the /validate endpoint, and later to check AI-generated workflows).
"""
from collections import Counter, defaultdict, deque

from backend.app.schemas import Node, ValidationIssue, ValidationResult, WorkflowGraph


def _name(node: Node) -> str:
    return f'"{node.label}" ({node.id})'


def _reachable(start_ids: list[str], adjacency: dict[str, list[str]]) -> set[str]:
    """All node ids you can get to by following edges from the given nodes."""
    seen = set(start_ids)
    queue = deque(start_ids)
    while queue:
        for nxt in adjacency[queue.popleft()]:
            if nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    return seen


def validate_workflow(graph: WorkflowGraph) -> ValidationResult:
    errors: list[ValidationIssue] = []
    warnings: list[ValidationIssue] = []

    def error(code: str, message: str, node_id: str | None = None, edge_id: str | None = None):
        errors.append(ValidationIssue(code=code, message=message, node_id=node_id, edge_id=edge_id))

    def warn(code: str, message: str, node_id: str | None = None, edge_id: str | None = None):
        warnings.append(ValidationIssue(code=code, message=message, node_id=node_id, edge_id=edge_id))

    if not graph.nodes:
        error("EMPTY_WORKFLOW", "The workflow has no steps yet. Add a start step to begin.")
        return ValidationResult(valid=False, errors=errors, warnings=warnings)

    # ---- 1. Duplicate IDs ----
    for node_id, count in Counter(n.id for n in graph.nodes).items():
        if count > 1:
            error("DUPLICATE_NODE_ID", f'{count} steps share the ID "{node_id}". Every step needs a unique ID.', node_id=node_id)
    for edge_id, count in Counter(e.id for e in graph.edges).items():
        if count > 1:
            error("DUPLICATE_EDGE_ID", f'{count} connections share the ID "{edge_id}". Every connection needs a unique ID.', edge_id=edge_id)

    # First occurrence wins if IDs are duplicated (already reported above).
    nodes: dict[str, Node] = {}
    for n in graph.nodes:
        nodes.setdefault(n.id, n)

    # ---- 2. Start / end steps ----
    starts = [n for n in nodes.values() if n.type == "start"]
    ends = [n for n in nodes.values() if n.type == "end"]
    if not starts:
        error("MISSING_START", "The workflow has no start step. Add one so it's clear what triggers the workflow.")
    elif len(starts) > 1:
        names = ", ".join(_name(n) for n in starts)
        error("MULTIPLE_START", f"The workflow has {len(starts)} start steps ({names}). Keep exactly one.")
    if not ends:
        error("MISSING_END", "The workflow has no end step. Add one so it's clear where the workflow finishes.")

    # ---- 3. Each connection on its own ----
    outgoing: dict[str, list] = defaultdict(list)
    incoming: dict[str, list] = defaultdict(list)
    seen_pairs: set[tuple[str, str]] = set()
    for e in graph.edges:
        missing = [end for end in (e.source, e.target) if end not in nodes]
        if missing:
            for node_id in dict.fromkeys(missing):
                error("INVALID_CONNECTION", f'Connection {e.id} points to a step "{node_id}" that doesn\'t exist.', edge_id=e.id)
            continue
        if e.source == e.target:
            error("SELF_LOOP", f"Step {_name(nodes[e.source])} is connected to itself.", node_id=e.source, edge_id=e.id)
            continue
        if (e.source, e.target) in seen_pairs:
            warn("DUPLICATE_CONNECTION", f"Steps {_name(nodes[e.source])} and {_name(nodes[e.target])} are connected more than once.", edge_id=e.id)
        seen_pairs.add((e.source, e.target))
        outgoing[e.source].append(e)
        incoming[e.target].append(e)

    adjacency = defaultdict(list, {src: [e.target for e in es] for src, es in outgoing.items()})

    # ---- 4. Rules for each type of step ----
    for n in nodes.values():
        outs = outgoing[n.id]
        if n.type == "start" and incoming[n.id]:
            error("START_HAS_INCOMING", f"Start step {_name(n)} has connections coming into it. Nothing should lead back to the start.", node_id=n.id)
        if n.type == "end" and outs:
            error("END_HAS_OUTGOING", f"End step {_name(n)} has connections going out of it. The workflow should stop at an end step.", node_id=n.id)
        if n.type != "end" and not outs:
            error("DEAD_END", f"Step {_name(n)} doesn't lead anywhere. Connect it to a next step or to an end step.", node_id=n.id)
        if n.type == "condition":
            if len(outs) == 1:
                error("CONDITION_NEEDS_BRANCHES", f"Decision {_name(n)} has only one path. A decision needs at least two (e.g. Yes and No).", node_id=n.id)
            if len(outs) >= 2:
                labels = [e.label.strip().lower() for e in outs]
                if any(not label for label in labels):
                    warn("UNLABELED_BRANCH", f"Decision {_name(n)} has a path without a label. Name each path (e.g. Yes / No).", node_id=n.id)
                dupes = {label for label, c in Counter(labels).items() if label and c > 1}
                if dupes:
                    warn("DUPLICATE_BRANCH_LABEL", f"Decision {_name(n)} has more than one path labelled \"{sorted(dupes)[0]}\".", node_id=n.id)
        elif n.type in ("start", "action") and len(outs) > 1 and not any(e.label for e in outs):
            warn("UNCLEAR_SPLIT", f"Step {_name(n)} leads to {len(outs)} steps. If this is a choice, use a decision step instead.", node_id=n.id)

    # ---- 5. Reachability (only meaningful once there is a start step) ----
    if starts:
        reachable = _reachable([s.id for s in starts], adjacency)
        for n in nodes.values():
            if n.id not in reachable and n.type != "start":
                error("UNREACHABLE_STEP", f"Step {_name(n)} can't be reached from the start step.", node_id=n.id)

        # Steps stuck in a loop that never reaches an end step.
        # (If the path just stops at a dead end, DEAD_END already explains it.)
        if ends:
            reverse = defaultdict(list)
            for src, targets in adjacency.items():
                for t in targets:
                    reverse[t].append(src)
            can_finish = _reachable([e.id for e in ends], reverse)
            dead_ends = {n.id for n in nodes.values() if n.type != "end" and not outgoing[n.id]}
            for n in nodes.values():
                if n.id in reachable and n.id not in can_finish:
                    if not (_reachable([n.id], adjacency) & dead_ends):
                        error("LOOP_WITHOUT_EXIT", f"Step {_name(n)} never reaches an end step: it is stuck in, or leads into, a loop with no way out.", node_id=n.id)

    return ValidationResult(valid=not errors, errors=errors, warnings=warnings)
