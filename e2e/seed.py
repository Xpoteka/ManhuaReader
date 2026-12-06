"""Builds a small ManhuaScraper library for the end-to-end tests (and for trying the reader locally).

    python e2e/seed.py /tmp/mr-e2e          # then:
    MANHUASCRAPER_DATA=/tmp/mr-e2e/config MANHUASCRAPER_LIBRARY=/tmp/mr-e2e/library manhuascraper serve

It looks like an install updated from ManhuaScraper 2.x: the account "reader" (reader-pass, an admin)
and one chapter of reading progress wait in ManhuaScraper's export, so ManhuaReader's server imports
them on its first start. ManhuaScraper's own login is scraper / scraper-pass. Needs ManhuaScraper
3.0.0 or later installed (pip).
"""

from __future__ import annotations

import io
import json
import shutil
import sqlite3
import sys
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw

from manhuascraper.auth import Auth, hash_password
from manhuascraper.db import Chapter, DownloadState, Event, IndexState, Series, make_sessionmaker
from manhuascraper.sources.base import SeriesStatus

USER, PASSWORD = "reader", "reader-pass"  # ManhuaReader, imported from the 2.x export
SCRAPER_USER, SCRAPER_PASSWORD = "scraper", "scraper-pass"

SERIES = [
    # title, (width, height) of pages, chapters, pages per chapter, adult
    ("Tower of Tests", (720, 1800), 3, 4, False),
    ("Paged Saga", (800, 1200), 2, 5, False),
    ("Night Garden", (720, 1600), 1, 2, True),
    ("Long Strip", (600, 3000), 2, 3, False),  # pages much longer than a screen
]
COLORS = [(214, 92, 92), (92, 160, 214), (110, 190, 120), (220, 180, 90), (170, 120, 210)]


def page_image(title: str, chapter: int, page: int, size: tuple[int, int]) -> bytes:
    im = Image.new("RGB", size, COLORS[(chapter + page) % len(COLORS)])
    d = ImageDraw.Draw(im)
    d.rectangle([20, 20, size[0] - 20, size[1] - 20], outline=(255, 255, 255), width=6)
    d.text((50, 50), f"{title}\nChapter {chapter}\nPage {page + 1}", fill=(255, 255, 255))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=70)
    return buf.getvalue()


def main(root: Path) -> None:
    if root.exists():
        shutil.rmtree(root)
    config, library = root / "config", root / "library"
    config.mkdir(parents=True)
    library.mkdir()
    auth = Auth(config / "auth.json")
    auth.setup(SCRAPER_USER, SCRAPER_PASSWORD)
    # as ManhuaScraper 3.0.0 keeps the accounts of 2.x for ManhuaReader's import
    data = json.loads((config / "auth.json").read_text())
    data["former_users"] = [{"id": 1, "username": USER, "password_hash": hash_password(PASSWORD, 1000), "role": "admin",
                             "allow_adult": True, "show_adult": None, "created_at": "2026-12-01T00:00:00+00:00"}]
    (config / "auth.json").write_text(json.dumps(data))
    Session = make_sessionmaker(str(config / "manhuascraper.db"))
    now = datetime.now(timezone.utc)
    with Session.begin() as session:
        for k, (title, size, chapters, pages, adult) in enumerate(SERIES):
            s = Series(title=title, library_title=title, folder=title, index_state=IndexState.NONE, monitored=False,
                       status=SeriesStatus.ONGOING, series_type="Manhwa", year="2024", description=f"A test series: {title}.",
                       authors=["Test Author"], genres=["Action", "Adult"] if adult else ["Action", "Fantasy"],
                       adult=adult)
            session.add(s)
            session.flush()
            folder = library / title
            folder.mkdir()
            cover = Image.new("RGB", (300, 450), COLORS[k])
            ImageDraw.Draw(cover).text((20, 20), title, fill=(255, 255, 255))
            cover.save(folder / "cover.jpg")
            for n in range(1, chapters + 1):
                rel = f"{title}/{title} - Ch. {n:04d}.cbz"
                with zipfile.ZipFile(library / rel, "w", zipfile.ZIP_STORED) as zf:
                    for p in range(pages):
                        zf.writestr(f"{p + 1:03d}.jpg", page_image(title, n, p, size))
                    zf.writestr("ComicInfo.xml", "<ComicInfo/>")
                ch = Chapter(series_id=s.id, number=float(n), title=None, state=DownloadState.DOWNLOADED,
                             file_path=rel, page_count=pages, downloaded_from="demo",
                             published_at=now - timedelta(days=chapters - n))
                session.add(ch)
                session.flush()
                session.add(Event(kind="downloaded", level="success", series_id=s.id, chapter_id=ch.id,
                                  message=f"{title} chapter {n}", at=now - timedelta(hours=10 * (chapters - n) + k)))
    # 2.x reading progress, as 3.0.0 keeps it: the reader read the first page of Paged Saga chapter 1
    con = sqlite3.connect(config / "manhuascraper.db")
    first = con.execute("SELECT c.id, c.series_id FROM chapters c JOIN series s ON s.id = c.series_id "
                        "WHERE s.title = 'Paged Saga' ORDER BY c.number LIMIT 1").fetchone()
    con.executescript("""
        CREATE TABLE legacy_read_progress (user_id INTEGER, chapter_id INTEGER, series_id INTEGER, page INTEGER,
            pages INTEGER, completed BOOLEAN, updated_at DATETIME, PRIMARY KEY (user_id, chapter_id));
        CREATE TABLE legacy_reader_shelf (user_id INTEGER, series_id INTEGER, added_at DATETIME,
            PRIMARY KEY (user_id, series_id));
    """)
    con.execute("INSERT INTO legacy_read_progress VALUES (1, ?, ?, 1, 5, 0, '2026-12-04 10:00:00.000000')", first)
    con.execute("INSERT INTO legacy_reader_shelf VALUES (1, ?, '2026-12-04 09:00:00.000000')", (first[1],))
    con.commit()
    con.close()
    print(f"Library in {root} (ManhuaReader login {USER} / {PASSWORD} after the import)")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/mr-e2e"))
