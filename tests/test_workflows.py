"""Tests for saving, opening, updating and deleting workflows."""

ORDER_WORKFLOW = {
    "name": "Order processing",
    "description": "Handle a new customer order",
    "nodes": [
        {"id": "n1", "type": "start", "label": "Order placed", "position": {"x": 100, "y": 50}},
        {"id": "n2", "type": "condition", "label": "Payment valid?", "position": {"x": 100, "y": 150}},
        {"id": "n3", "type": "action", "label": "Confirm order", "position": {"x": 0, "y": 250}},
        {"id": "n4", "type": "end", "label": "Done", "position": {"x": 100, "y": 350}},
    ],
    "edges": [
        {"id": "e1", "source": "n1", "target": "n2"},
        {"id": "e2", "source": "n2", "target": "n3", "label": "Yes"},
        {"id": "e3", "source": "n2", "target": "n4", "label": "No"},
        {"id": "e4", "source": "n3", "target": "n4"},
    ],
}


def create(client, **overrides):
    response = client.post("/api/workflows", json={**ORDER_WORKFLOW, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


# ---------- Create ----------

def test_create_workflow(client):
    data = create(client)
    assert data["id"] > 0
    assert data["name"] == "Order processing"
    assert len(data["nodes"]) == 4
    assert data["edges"][1]["label"] == "Yes"
    assert "created_at" in data and "updated_at" in data


def test_create_minimal_workflow_uses_defaults(client):
    response = client.post("/api/workflows", json={"name": "Empty draft"})
    assert response.status_code == 201
    data = response.json()
    assert data["nodes"] == [] and data["edges"] == [] and data["description"] == ""


def test_create_rejects_missing_name(client):
    response = client.post("/api/workflows", json={"nodes": []})
    assert response.status_code == 422


def test_create_rejects_blank_name(client):
    response = client.post("/api/workflows", json={"name": "   "})
    assert response.status_code == 422


def test_create_rejects_unknown_node_type(client):
    bad = {"name": "Bad", "nodes": [{"id": "n1", "type": "teleport", "label": "?"}]}
    assert client.post("/api/workflows", json=bad).status_code == 422


def test_create_rejects_too_many_nodes(client):
    nodes = [{"id": f"n{i}", "type": "action", "label": "x"} for i in range(201)]
    assert client.post("/api/workflows", json={"name": "Huge", "nodes": nodes}).status_code == 422


# ---------- Read ----------

def test_get_workflow(client):
    created = create(client)
    response = client.get(f"/api/workflows/{created['id']}")
    assert response.status_code == 200
    assert response.json() == created


def test_get_missing_workflow_returns_404(client):
    response = client.get("/api/workflows/999")
    assert response.status_code == 404
    assert "not found" in response.json()["detail"]


def test_list_workflows_newest_first_with_counts(client):
    assert client.get("/api/workflows").json() == []
    create(client, name="First")
    create(client, name="Second")
    items = client.get("/api/workflows").json()
    assert [w["name"] for w in items] == ["Second", "First"]
    assert items[0]["node_count"] == 4 and items[0]["edge_count"] == 4
    assert "nodes" not in items[0]  # list view stays lightweight


# ---------- Update ----------

def test_update_only_changes_given_fields(client):
    created = create(client)
    response = client.put(f"/api/workflows/{created['id']}", json={"name": "Renamed"})
    assert response.status_code == 200
    data = response.json()
    assert data["name"] == "Renamed"
    assert data["nodes"] == created["nodes"]  # untouched
    assert data["updated_at"] >= created["updated_at"]


def test_update_replaces_diagram(client):
    created = create(client)
    new_nodes = [{"id": "s", "type": "start", "label": "Begin"}]
    data = client.put(f"/api/workflows/{created['id']}", json={"nodes": new_nodes, "edges": []}).json()
    assert [n["id"] for n in data["nodes"]] == ["s"]
    assert data["edges"] == []


def test_update_ignores_null_name(client):
    created = create(client)
    data = client.put(f"/api/workflows/{created['id']}", json={"name": None}).json()
    assert data["name"] == "Order processing"


def test_update_missing_workflow_returns_404(client):
    assert client.put("/api/workflows/999", json={"name": "x"}).status_code == 404


# ---------- Delete ----------

def test_delete_workflow(client):
    created = create(client)
    assert client.delete(f"/api/workflows/{created['id']}").status_code == 204
    assert client.get(f"/api/workflows/{created['id']}").status_code == 404


def test_delete_missing_workflow_returns_404(client):
    assert client.delete("/api/workflows/999").status_code == 404


def test_timestamps_include_utc_timezone(client):
    data = create(client)
    assert data["created_at"].endswith("Z") or data["created_at"].endswith("+00:00")
