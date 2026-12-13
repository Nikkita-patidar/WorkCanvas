"""Automatic diagram layout: gives every step an (x, y) position.

Steps are placed in rows from top to bottom: the start step on the first
row, the steps it leads to on the next row, and so on. Steps in the same
row are spread out horizontally and centred.
"""
from collections import deque

from backend.app.schemas import Node, Position, WorkflowGraph

ROW_HEIGHT = 140    # vertical distance between rows
COLUMN_WIDTH = 240  # horizontal distance between steps in a row
CENTER_X = 400
TOP_Y = 60


def auto_layout(graph: WorkflowGraph) -> WorkflowGraph:
    """Return a copy of the graph with fresh positions for every node."""
    if not graph.nodes:
        return graph

    ids = [n.id for n in graph.nodes]
    known = set(ids)
    children: dict[str, list[str]] = {i: [] for i in ids}
    for e in graph.edges:
        if e.source in known and e.target in known and e.target not in children[e.source]:
            children[e.source].append(e.target)

    # Row number = shortest distance from a start step (breadth-first search).
    roots = [n.id for n in graph.nodes if n.type == "start"] or [ids[0]]
    row: dict[str, int] = {r: 0 for r in roots}
    queue = deque(roots)
    while queue:
        current = queue.popleft()
        for nxt in children[current]:
            if nxt not in row:
                row[nxt] = row[current] + 1
                queue.append(nxt)

    # Steps nobody reaches go on one extra row at the bottom.
    last_row = max(row.values()) + 1
    for i in ids:
        row.setdefault(i, last_row)

    # Each end step sits one row below the lowest step that leads into it,
    # so a short "No" path doesn't put its end step above the main flow.
    parents: dict[str, list[str]] = {i: [] for i in ids}
    for src, targets in children.items():
        for t in targets:
            parents[t].append(src)
    for n in graph.nodes:
        if n.type == "end" and row[n.id] != last_row:
            reached_parents = [row[p] for p in parents[n.id] if row[p] != last_row]
            if reached_parents:
                row[n.id] = max(row[n.id], max(reached_parents) + 1)

    rows: dict[int, list[str]] = {}
    for i in dict.fromkeys(ids):  # keep original order, skip duplicate ids
        rows.setdefault(row[i], []).append(i)

    position: dict[str, Position] = {}
    for r, members in rows.items():
        width = (len(members) - 1) * COLUMN_WIDTH
        for k, node_id in enumerate(members):
            position[node_id] = Position(x=CENTER_X - width / 2 + k * COLUMN_WIDTH, y=TOP_Y + r * ROW_HEIGHT)

    nodes = [Node(**{**n.model_dump(), "position": position[n.id].model_dump()}) for n in graph.nodes]
    return WorkflowGraph(nodes=nodes, edges=graph.edges)

