"""Application settings, loaded from the .env file.

Secrets (like the Anthropic API key) live only here on the server.
They are never sent to the browser.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

# Project root = the WorkCanvas folder (two levels above this file's folder)
BASE_DIR = Path(__file__).resolve().parent.parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

load_dotenv(BASE_DIR / ".env")

# An empty "ANTHROPIC_API_KEY=" line would count as a (blank) key and stop the
# SDK from finding other credentials, so remove it when it is empty.
if not os.environ.get("ANTHROPIC_API_KEY", "").strip():
    os.environ.pop("ANTHROPIC_API_KEY", None)


class Settings:
    app_name: str = "WorkCanvas"
    app_tagline: str = "Turn your ideas into visual workflows."
    version: str = "1.0.0"

    def __init__(self) -> None:
        self.anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "").strip()
        self.anthropic_model: str = os.getenv("ANTHROPIC_MODEL", "").strip() or "claude-opus-5-5"
        url = os.getenv("DATABASE_URL", "").strip() or "sqlite:///./workcanvas.db"
        # Make a relative SQLite path ("./file.db") relative to the project
        # folder, so the same database is used no matter where you start the server.
        if url.startswith("sqlite:///./"):
            url = f"sqlite:///{(BASE_DIR / url[len('sqlite:///./'):]).as_posix()}"
        self.database_url: str = url
        # Optional: when set, the whole app asks for this password (for deployments).
        self.app_password: str = os.getenv("APP_PASSWORD", "").strip()

    @property
    def ai_configured(self) -> bool:
        """True if an API key is present. Never returns the key itself."""
        return bool(self.anthropic_api_key)


settings = Settings()
