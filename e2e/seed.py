"""Builds a small ManhuaScraper library for the end-to-end tests (and for trying the reader locally).

    python e2e/seed.py /tmp/mr-e2e          # then:
    MANHUASCRAPER_DATA=/tmp/mr-e2e/config MANHUASCRAPER_LIBRARY=/tmp/mr-e2e/library manhuascraper serve

Login: reader / reader-pass. Needs ManhuaScraper 2.1.0 or later installed (pip).
"""

from __future__ import annotations

import io
import shutil
import sys
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw

from manhuascraper.auth import Auth
from manhuascraper.db import Chapter, DownloadState, Event, IndexState, Series, make_sessionmaker
from manhuascraper.sources.base import SeriesStatus

USER, PASSWORD = "reader", "reader-pass"

SERIES = [
    # title, (width, height) of pages, chapters, pages per chapter, adult
    ("Tower of Tests", (720, 1800), 3, 4, False),
    ("Paged Saga", (800, 1200), 2, 5, False),
    ("Night Garden", (720, 1600), 1, 2, True),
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
    Auth(config / "auth.json").setup(USER, PASSWORD)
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
    print(f"Library in {root} (login {USER} / {PASSWORD})")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/mr-e2e"))
