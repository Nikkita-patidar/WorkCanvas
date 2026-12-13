"""Workflow endpoints: AI generate/explain, validate, and create/list/open/update/delete."""
from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app import models
from backend.app.database import get_db
from backend.app.schemas import (
    DocumentRequest,
    DocumentResponse,
    ExplainRequest,
    ExplainResponse,
    GenerateRequest,
    GenerateResponse,
    ValidationResult,
    WorkflowCreate,
    WorkflowGraph,
    WorkflowOut,
    WorkflowSummary,
    WorkflowUpdate,
)
from backend.app.services import ai_service
from backend.app.services.docs_generator import generate_document, slugify
from backend.app.services.layout import auto_layout
from backend.app.services.validator import validate_workflow

router = APIRouter(prefix="/api/workflows", tags=["workflows"])


def get_or_404(db: Session, workflow_id: int) -> models.Workflow:
    workflow = db.get(models.Workflow, workflow_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail=f"Workflow {workflow_id} not found")
    return workflow


@router.post("/generate", response_model=GenerateResponse)
def generate(payload: GenerateRequest):
    """Turn a plain-English description into a workflow (not saved yet)."""
    try:
        return ai_service.generate_workflow(payload.description)
    except ai_service.AIServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.post("/explain", response_model=ExplainResponse)
def explain(payload: ExplainRequest):
    """Explain each step of a workflow in simple language."""
    try:
        return ai_service.explain_workflow(payload, name=payload.name, description=payload.description)
    except ai_service.AIServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.post("/validate", response_model=ValidationResult)
def validate(graph: WorkflowGraph):
    """Check a workflow's structure without saving it."""
    return validate_workflow(graph)


@router.post("/layout", response_model=WorkflowGraph)
def layout(graph: WorkflowGraph):
    """Arrange the steps neatly from top to bottom (used by the editor's Auto-arrange)."""
    return auto_layout(graph)


@router.post("/document", response_model=DocumentResponse)
def document(payload: DocumentRequest):
    """Readable documentation for a workflow, as Markdown or plain text."""
    content = generate_document(
        payload, name=payload.name, description=payload.description,
        explanation=payload.explanation, fmt=payload.format,
    )
    extension = "md" if payload.format == "markdown" else "txt"
    return DocumentResponse(format=payload.format, filename=f"{slugify(payload.name)}.{extension}", content=content)


@router.get("", response_model=list[WorkflowSummary])
def list_workflows(db: Session = Depends(get_db)):
    """All saved workflows, most recently updated first."""
    rows = db.scalars(
        select(models.Workflow).order_by(models.Workflow.updated_at.desc(), models.Workflow.id.desc())
    ).all()
    return [
        WorkflowSummary(
            id=w.id,
            name=w.name,
            description=w.description,
            node_count=len(w.nodes),
            edge_count=len(w.edges),
            created_at=w.created_at,
            updated_at=w.updated_at,
        )
        for w in rows
    ]


@router.get("/{workflow_id}", response_model=WorkflowOut)
def get_workflow(workflow_id: int, db: Session = Depends(get_db)):
    return get_or_404(db, workflow_id)


@router.post("", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
def create_workflow(payload: WorkflowCreate, db: Session = Depends(get_db)):
    workflow = models.Workflow(**payload.model_dump())
    db.add(workflow)
    db.commit()
    db.refresh(workflow)
    return workflow


@router.put("/{workflow_id}", response_model=WorkflowOut)
def update_workflow(workflow_id: int, payload: WorkflowUpdate, db: Session = Depends(get_db)):
    workflow = get_or_404(db, workflow_id)
    changes = payload.model_dump(exclude_unset=True, exclude_none=True)
    for field, value in changes.items():
        setattr(workflow, field, value)
    db.commit()
    db.refresh(workflow)
    return workflow


@router.delete("/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workflow(workflow_id: int, db: Session = Depends(get_db)):
    workflow = get_or_404(db, workflow_id)
    db.delete(workflow)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
