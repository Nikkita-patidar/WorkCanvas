"""WorkCanvas entry point.

Run with:  uvicorn backend.app.main:app --port 8000
"""
import base64
import binascii
import mimetypes
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import Response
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

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",       # browsers must not guess file types
    "X-Frame-Options": "DENY",                 # other sites can't embed WorkCanvas in a frame
    "Referrer-Policy": "no-referrer",
}


def password_ok(header: str) -> bool:
    """Check an HTTP Basic "Authorization" header against APP_PASSWORD (any username)."""
    if not header.startswith("Basic "):
        return False
    try:
        decoded = base64.b64decode(header[6:], validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError):
        return False
    _, _, password = decoded.partition(":")
    return secrets.compare_digest(password.encode(), settings.app_password.encode())


@app.middleware("http")
async def protect(request: Request, call_next):
    # /api/health stays open so hosting services can check the app is running.
    if settings.app_password and request.url.path != "/api/health":
        if not password_ok(request.headers.get("authorization", "")):
            return Response("Password required", status_code=401, headers={
                "WWW-Authenticate": 'Basic realm="WorkCanvas", charset="UTF-8"', **SECURITY_HEADERS})
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)
    response.headers.setdefault("Cache-Control", "no-cache")
    return response


# API routes must be registered BEFORE the static frontend mount,
# otherwise the frontend would catch the /api/... URLs.
app.include_router(health.router)
app.include_router(workflows.router)

# Serve the frontend (index.html, css/, js/) at http://localhost:8000/
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
