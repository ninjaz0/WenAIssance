"""暂停写入后将设计库备份或恢复到新文件。禁止覆盖现有设计库。"""

import argparse
import sqlite3
from contextlib import closing
from pathlib import Path


def verify(db):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite 完整性检查失败")
    return db.execute("SELECT count(*) FROM snapshots").fetchone()[0]


def copy_snapshot(source, target):
    with closing(
        sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)
    ) as db:
        count = verify(db)
        for suffix in ("-wal", "-shm", "-journal"):
            if Path(str(target) + suffix).exists():
                raise FileExistsError("目标路径存在 SQLite 附属文件，请改用空目录")
        target.touch(exist_ok=False)
        try:
            with closing(sqlite3.connect(target)) as copy:
                db.backup(copy)
                if verify(copy) != count:
                    raise ValueError("快照数量不一致，请确认已暂停写入")
        except BaseException:
            target.unlink(missing_ok=True)
            raise
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    count = copy_snapshot(args.source, args.target)
    print(f"完整性检查通过，设计快照 {count} 份")
