"""CLI: python manage.py migrate | seed | reset"""
import sys

from alembic.config import Config

from alembic import command
from app.db import session_factory


def migrate() -> None:
    cfg = Config("alembic.ini")
    command.upgrade(cfg, "head")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    if cmd == "migrate":
        migrate()
        print("migrated")
    elif cmd in ("seed", "reset"):
        from app.services import seed

        db = session_factory()()
        try:
            res = seed.seed(db) if cmd == "seed" else seed.reset_demo(db)
            if cmd == "reset":
                db.commit()
        finally:
            db.close()
        print(cmd, res)
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
