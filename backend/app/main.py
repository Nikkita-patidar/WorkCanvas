"""WorkCanvas entry point.

Run with:  uvicorn backend.app.main:app --port 8000
"""
import mimetypes
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from backend.app.config import FRONTEND_DIR, settings
from backend.app.database import init_db
from backend.app.routes import health, workflows

# Some Windows setups map .js to text/plain in the registry, which makes
# browsers refuse to load JavaScript modules. Set the correct types explicitly.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()  # create the database tables on startup if they don't exist
    yield


app = FastAPI(
    title=f"{settings.app_name} API",
    description=settings.app_tagline,
    version=settings.version,
    lifespan=lifespan,
)

# API routes must be registered BEFORE the static frontend mount,
# otherwise the frontend would catch the /api/... URLs.
app.include_router(health.router)
app.include_router(workflows.router)

# Serve the frontend (index.html, css/, js/) at http://localhost:8000/
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
