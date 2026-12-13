"""Health check endpoint: tells the frontend the server is running."""
from fastapi import APIRouter

from backend.app.config import settings

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.version,
        # Only a yes/no flag - the key itself is never exposed.
        "ai_configured": settings.ai_configured,
        "ai_model": settings.anthropic_model,
    }
