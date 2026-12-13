"""WorkCanvas entry point.

Run with:  uvicorn backend.app.main:app --reload --port 8000
"""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from backend.app.config import FRONTEND_DIR, settings
from backend.app.routes import health

app = FastAPI(
    title=f"{settings.app_name} API",
    description=settings.app_tagline,
    version=settings.version,
)

# API routes must be registered BEFORE the static frontend mount,
# otherwise the frontend would catch the /api/... URLs.
app.include_router(health.router)

# Serve the frontend (index.html, css/, js/) at http://localhost:8000/
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
