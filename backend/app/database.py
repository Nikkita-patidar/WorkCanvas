"""Database connection (SQLite via SQLAlchemy)."""
from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from backend.app.config import settings

# check_same_thread=False lets FastAPI use the SQLite connection from its worker threads.
engine = create_engine(settings.database_url, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    """Parent class for all database tables."""


def init_db() -> None:
    """Create any tables that don't exist yet."""
    from backend.app import models  # noqa: F401  (registers the tables)

    Base.metadata.create_all(bind=engine)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: opens one session per request and always closes it."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
