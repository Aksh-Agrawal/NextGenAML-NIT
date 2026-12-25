"""SQLite access: ``with read() as session`` or ``with write() as session``."""

from contextlib import contextmanager
from functools import lru_cache

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, func
from sqlalchemy.orm import Session

from api.config import BASE_DIR, settings


@lru_cache(maxsize=1)
def _engine_for(path: str):
    engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 15})

    @event.listens_for(engine, "connect")
    def configure(connection, _record):
        connection.isolation_level = None  # we send BEGIN ourselves, below
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA foreign_keys=ON")

    @event.listens_for(engine, "begin")
    def begin(connection):
        # IMMEDIATE makes writers queue before they read, so a balance cannot change under them.
        immediate = connection.get_execution_options().get("immediate")
        connection.exec_driver_sql("BEGIN IMMEDIATE" if immediate else "BEGIN")

    return engine


def engine():
    return _engine_for(str(settings.DATABASE_PATH))


@contextmanager
def read():
    with Session(engine()) as session:
        yield session


@contextmanager
def write():
    """One transaction: everything is saved, or nothing is if an error is raised."""
    with Session(engine().execution_options(immediate=True), expire_on_commit=False) as session, session.begin():
        yield session


def page(session, query, number: int, size: int) -> dict:
    """One page of a query's rows, and how many there are in all."""
    total = session.scalar(query.with_only_columns(func.count(), maintain_column_froms=True).order_by(None))
    rows = session.execute(query.offset((number - 1) * size).limit(size)).all()
    return {"items": rows, "total": total, "page": number, "limit": size}


def migrate() -> None:
    config = Config(str(BASE_DIR / "alembic.ini"))
    with engine().execution_options(immediate=True).begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
