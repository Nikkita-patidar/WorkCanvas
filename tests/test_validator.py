"""Tests for workflow validation: one or more tests per rule."""
from backend.app.schemas import WorkflowGraph
from backend.app.services.validator import validate_workflow


def graph(nodes, edges=()):
    """Short way to build a workflow.
    nodes: [("n1", "start"), ...]   edges: [("n1", "n2"), ("n2", "n3", "Yes"), ...]
    """
    return WorkflowGraph(
        nodes=[{"id": nid, "type": ntype, "label": nid.upper()} for nid, ntype in nodes],
        edges=[
            {"id": f"e{i}", "source": e[0], "target": e[1], "label": e[2] if len(e) > 2 else ""}
            for i, e in enumerate(edges, 1)
        ],
    )


def codes(result, kind="errors"):
    return [issue.code for issue in getattr(result, kind)]


# The order example from the project brief: a correct workflow.
ORDER = graph(
    [("start", "start"), ("pay", "condition"), ("stock", "condition"),
     ("confirm", "action"), ("notify", "action"), ("cancel", "action"), ("end", "end")],
    [("start", "pay"), ("pay", "stock", "Yes"), ("pay", "cancel", "No"),
     ("stock", "confirm", "Yes"), ("stock", "cancel", "No"),
     ("confirm", "notify"), ("notify", "end"), ("cancel", "end")],
)


# ---------- Correct workflows ----------

def test_valid_order_workflow_has_no_issues():
    result = validate_workflow(ORDER)
    assert result.valid
    assert result.errors == [] and result.warnings == []


def test_simple_linear_workflow_is_valid():
    result = validate_workflow(graph([("s", "start"), ("a", "action"), ("e", "end")], [("s", "a"), ("a", "e")]))
    assert result.valid


def test_loop_with_exit_is_valid():
    # Retry loop: "Payment ok?" -> No -> "Retry" -> back to "Payment ok?"
    g = graph(
        [("s", "start"), ("c", "condition"), ("retry", "action"), ("e", "end")],
        [("s", "c"), ("c", "e", "Yes"), ("c", "retry", "No"), ("retry", "c")],
    )
    assert validate_workflow(g).valid


def test_two_end_steps_are_allowed():
    g = graph([("s", "start"), ("c", "condition"), ("ok", "end"), ("fail", "end")],
              [("s", "c"), ("c", "ok", "Yes"), ("c", "fail", "No")])
    assert validate_workflow(g).valid


# ---------- Start / end ----------

def test_empty_workflow():
    result = validate_workflow(WorkflowGraph())
    assert not result.valid
    assert codes(result) == ["EMPTY_WORKFLOW"]


def test_missing_start():
    result = validate_workflow(graph([("a", "action"), ("e", "end")], [("a", "e")]))
    assert "MISSING_START" in codes(result)


def test_multiple_starts():
    g = graph([("s1", "start"), ("s2", "start"), ("e", "end")], [("s1", "e"), ("s2", "e")])
    assert "MULTIPLE_START" in codes(validate_workflow(g))


def test_missing_end():
    g = graph([("s", "start"), ("a", "action")], [("s", "a")])
    assert "MISSING_END" in codes(validate_workflow(g))


def test_start_with_incoming_connection():
    g = graph([("s", "start"), ("c", "condition"), ("e", "end")], [("s", "c"), ("c", "s", "No"), ("c", "e", "Yes")])
    assert "START_HAS_INCOMING" in codes(validate_workflow(g))


def test_end_with_outgoing_connection():
    g = graph([("s", "start"), ("e", "end"), ("a", "action")], [("s", "e"), ("e", "a"), ("a", "e")])
    assert "END_HAS_OUTGOING" in codes(validate_workflow(g))


# ---------- Duplicate IDs ----------

def test_duplicate_node_ids():
    g = graph([("s", "start"), ("a", "action"), ("a", "action"), ("e", "end")], [("s", "a"), ("a", "e")])
    result = validate_workflow(g)
    assert "DUPLICATE_NODE_ID" in codes(result)
    assert any(i.node_id == "a" for i in result.errors)


def test_duplicate_edge_ids():
    g = graph([("s", "start"), ("e", "end")], [("s", "e")])
    g.edges.append(g.edges[0].model_copy())
    assert "DUPLICATE_EDGE_ID" in codes(validate_workflow(g))


# ---------- Connections ----------

def test_connection_to_missing_step():
    g = graph([("s", "start"), ("e", "end")], [("s", "e"), ("s", "ghost")])
    result = validate_workflow(g)
    assert "INVALID_CONNECTION" in codes(result)
    assert "ghost" in result.errors[0].message


def test_connection_from_missing_step():
    g = graph([("s", "start"), ("e", "end")], [("s", "e"), ("ghost", "e")])
    assert "INVALID_CONNECTION" in codes(validate_workflow(g))


def test_self_loop():
    g = graph([("s", "start"), ("a", "action"), ("e", "end")], [("s", "a"), ("a", "a"), ("a", "e")])
    assert "SELF_LOOP" in codes(validate_workflow(g))


def test_duplicate_connection_is_a_warning():
    g = graph([("s", "start"), ("e", "end")], [("s", "e"), ("s", "e")])
    result = validate_workflow(g)
    assert result.valid
    assert "DUPLICATE_CONNECTION" in codes(result, "warnings")


# ---------- Reachability ----------

def test_unreachable_step():
    g = graph([("s", "start"), ("e", "end"), ("orphan", "action")], [("s", "e"), ("orphan", "e")])
    result = validate_workflow(g)
    assert codes(result) == ["UNREACHABLE_STEP"]
    assert result.errors[0].node_id == "orphan"


def test_dead_end():
    g = graph([("s", "start"), ("a", "action"), ("stuck", "action"), ("e", "end")],
              [("s", "a"), ("a", "e"), ("s", "stuck", "Other")])
    result = validate_workflow(g)
    assert codes(result) == ["DEAD_END"]
    assert result.errors[0].node_id == "stuck"


def test_loop_without_exit():
    g = graph([("s", "start"), ("a", "action"), ("b", "action"), ("e", "end")],
              [("s", "a"), ("a", "b"), ("b", "a")])
    result = validate_workflow(g)
    # "e" is unreachable, and a <-> b loop forever.
    assert "LOOP_WITHOUT_EXIT" in codes(result)
    assert {i.node_id for i in result.errors if i.code == "LOOP_WITHOUT_EXIT"} == {"s", "a", "b"}


def test_dead_end_is_not_also_reported_as_loop():
    g = graph([("s", "start"), ("a", "action"), ("e", "end")], [("s", "a")])
    assert "LOOP_WITHOUT_EXIT" not in codes(validate_workflow(g))


# ---------- Decisions (condition steps) ----------

def test_condition_with_one_branch():
    g = graph([("s", "start"), ("c", "condition"), ("e", "end")], [("s", "c"), ("c", "e", "Yes")])
    assert "CONDITION_NEEDS_BRANCHES" in codes(validate_workflow(g))


def test_condition_with_unlabeled_branch_is_a_warning():
    g = graph([("s", "start"), ("c", "condition"), ("a", "action"), ("e", "end")],
              [("s", "c"), ("c", "a", "Yes"), ("c", "e"), ("a", "e")])
    result = validate_workflow(g)
    assert result.valid
    assert "UNLABELED_BRANCH" in codes(result, "warnings")


def test_condition_with_duplicate_labels_is_a_warning():
    g = graph([("s", "start"), ("c", "condition"), ("a", "action"), ("e", "end")],
              [("s", "c"), ("c", "a", "Yes"), ("c", "e", "yes"), ("a", "e")])
    assert "DUPLICATE_BRANCH_LABEL" in codes(validate_workflow(g), "warnings")


def test_condition_with_three_branches_is_valid():
    g = graph([("s", "start"), ("c", "condition"), ("e1", "end"), ("e2", "end"), ("e3", "end")],
              [("s", "c"), ("c", "e1", "Low"), ("c", "e2", "Medium"), ("c", "e3", "High")])
    assert validate_workflow(g).valid


def test_action_splitting_without_labels_is_a_warning():
    g = graph([("s", "start"), ("a", "action"), ("b", "action"), ("e", "end")],
              [("s", "a"), ("s", "b"), ("a", "e"), ("b", "e")])
    result = validate_workflow(g)
    assert result.valid
    assert "UNCLEAR_SPLIT" in codes(result, "warnings")


# ---------- Messages are readable ----------

def test_messages_mention_step_label():
    g = graph([("s", "start"), ("e", "end"), ("orphan", "action")], [("s", "e")])
    message = validate_workflow(g).errors[0].message
    assert '"ORPHAN"' in message  # the label the user sees, not just the id


# ---------- API endpoint ----------

def test_validate_endpoint_valid(client):
    response = client.post("/api/workflows/validate", json=ORDER.model_dump())
    assert response.status_code == 200
    assert response.json() == {"valid": True, "errors": [], "warnings": []}


def test_validate_endpoint_reports_errors(client):
    response = client.post("/api/workflows/validate", json={"nodes": [{"id": "a", "type": "action", "label": "A"}]})
    assert response.status_code == 200
    data = response.json()
    assert data["valid"] is False
    assert {"MISSING_START", "MISSING_END", "DEAD_END"} <= {e["code"] for e in data["errors"]}


def test_validate_endpoint_rejects_malformed_body(client):
    response = client.post("/api/workflows/validate", json={"nodes": "not a list"})
    assert response.status_code == 422


def test_validate_does_not_save_anything(client):
    client.post("/api/workflows/validate", json=ORDER.model_dump())
    assert client.get("/api/workflows").json() == []
