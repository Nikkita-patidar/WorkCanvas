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


class Settings:
    app_name: str = "WorkCanvas"
    app_tagline: str = "Turn your ideas into visual workflows."
    version: str = "0.1.0"

    def __init__(self) -> None:
        self.anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "").strip()
        self.anthropic_model: str = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5").strip()
        self.database_url: str = os.getenv("DATABASE_URL", "sqlite:///./workcanvas.db").strip()

    @property
    def ai_configured(self) -> bool:
        """True if an API key is present. Never returns the key itself."""
        return bool(self.anthropic_api_key)


settings = Settings()
