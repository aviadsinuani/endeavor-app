import logging

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from .config import BACKEND_DIR, settings
from .database import is_sqlite

logger = logging.getLogger("endeavor.migrations")

INITIAL_REVISION = "0001_initial_todonode"
LEGACY_REVISION_RENAMES = {
    "0004_session_version_and_tz_timestamps": "0004_session_version_tz",
}


def _build_alembic_config() -> Config:
    alembic_ini = BACKEND_DIR / "alembic.ini"
    cfg = Config(str(alembic_ini))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))
    return cfg


def run_migrations() -> None:
    """Safely bring the database schema up to Alembic head without losing existing data."""
    cfg = _build_alembic_config()

    # Dedicated engine without SQLite's PRAGMA foreign_keys=ON listener so
    # Alembic's batch_alter_table copy-and-drop works on self-referencing tables.
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    mig_engine = create_engine(
        settings.database_url, echo=False, connect_args=connect_args
    )

    try:
        with mig_engine.begin() as connection:
            inspector = inspect(connection)
            existing_tables = set(inspector.get_table_names())
            cfg.attributes["connection"] = connection

            # Pre-Alembic Phase 1 DB detection: todonode exists without alembic_version
            if (
                "alembic_version" not in existing_tables
                and "todonode" in existing_tables
            ):
                logger.info(
                    "Detected existing pre-Alembic database; stamping %s before upgrading.",
                    INITIAL_REVISION,
                )
                command.stamp(cfg, INITIAL_REVISION)

            if "alembic_version" in existing_tables:
                current_versions = (
                    connection.execute(text("SELECT version_num FROM alembic_version"))
                    .scalars()
                    .all()
                )
                for old_rev, new_rev in LEGACY_REVISION_RENAMES.items():
                    if old_rev in current_versions:
                        logger.info(
                            "Normalizing alembic_version from %s to %s.",
                            old_rev,
                            new_rev,
                        )
                        connection.execute(
                            text(
                                "UPDATE alembic_version SET version_num = :new_rev "
                                "WHERE version_num = :old_rev"
                            ),
                            {"old_rev": old_rev, "new_rev": new_rev},
                        )

            command.upgrade(cfg, "head")

            if is_sqlite:
                fk_errors = connection.execute(text("PRAGMA foreign_key_check")).fetchall()
                if fk_errors:
                    logger.warning("SQLite foreign_key_check reported: %s", fk_errors)
    finally:
        mig_engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_migrations()
    print("Database migrations complete.")
