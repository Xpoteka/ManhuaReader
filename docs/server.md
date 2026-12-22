# The ManhuaReader server

`server/` is ManhuaReader's own backend: TypeScript run directly by Node 22.18 or later (type stripping), with Node's built-in SQLite (`node:sqlite`). No framework, and one npm dependency: `wasm-vips` (libvips compiled to WebAssembly, no native code) to make pictures smaller (1.25.0, `shrink.ts`). It reads ZIP files and picture sizes itself (`zip.ts`, `images.ts`).

## The library (1.0.0)

ManhuaReader reads its library folders itself, like Komga or Kavita (`library.ts`). It needs nothing from ManhuaScraper.

```
/library
  Solo Leveling/                    a series: one folder
    cover.jpg                       its cover (cover, folder or poster), else the first page
    manhua.json                     optional: what ManhuaScraper (4.0.0+) knows
    Chapter 1.cbz                   chapters: CBZ or ZIP files, or folders of pictures
    Chapter 2/001.jpg ...
```

- **A series** is a folder with chapters, a `manhua.json` or a cover. Dot folders, `@eaDir`, `#recycle` and similar are left out; so are `.part` files. Loose pictures in a series folder are one chapter.
- **Chapter facts** come from `manhua.json` first, then the CBZ's `ComicInfo.xml` (`Number`, `Title`, `Volume`, `AgeRating`), then the file name ("Ch. 12.5"). The series title: `manhua.json`, then `ComicInfo.xml`'s `Series`, then the folder name.
- **18+**: an admin's choice for the series, else `manhua.json`'s `adult`, the metadata sites, or an "Adults Only 18+" age rating.
- **Scanning**: at start, every 15 minutes, from **Settings › Library**, and for one folder when ManhuaScraper's webhook calls `/api/library/changed`. A folder is only opened when its files changed (name, size, time). Page sizes are read when a chapter is first opened, so the first scan of a big library on hard disks is quick.
- **Library folders** (1.22.0, `folders.ts`): admins add them in **Settings › Library** by browsing `/api/admin/folders`, which starts at the folders mounted into the container (read from `/proc/self/mountinfo`, without the system's own file systems and the data folder) and `MANHUAREADER_LIBRARY_ROOTS`. A library must be in one of them; links that lead out are refused. A folder that isn't there gets an answer that says how to mount it.
- **Ids stay**: a chapter file renamed or moved (same pages) and a series folder renamed (same `manhua.json`) keep their ids. Gone files and folders are hidden for 30 days, then forgotten.
- **Upgrading from 0.9** (`reader.db.pre-1.0` is kept): series and chapters take ManhuaScraper's ids from `manhua.json` (`scraper.series_id`, `chapters[].scraper_chapter_id`), so progress, My library, ratings, list links and phones' saved chapters keep pointing at the same chapters. Ids of its own start above 1,000,000 (series) and 10,000,000 (chapters). A series scanned before its `manhua.json` was written gets its old id once it is, if nobody used the new one yet.

### `manhua.json` (format `manhua-series/1`)

Written by ManhuaScraper 4.0.0 into each series folder; any tool may write it. Every field is optional.

```json
{
  "format": "manhua-series/1",
  "title": "Solo Leveling",
  "alt_titles": ["Na Honjaman Level-Up"],
  "ids": { "anilist": 105398, "mal": 121496, "mangadex": "32d76d19-…", "mangaupdates": 1563 },
  "adult": false, "status": "completed", "type": "Manhwa", "year": 2018, "latest_chapter": 200,
  "scraper": { "series_id": 12 },
  "chapters": [{ "file": "Chapter 1.cbz", "number": 1, "title": "I'm Used to It", "volume": "1", "published_at": "2018-03-04T00:00:00+00:00", "scraper_chapter_id": 340 }]
}
```

### Metadata

`metadata.ts` looks every series up in the background, a few requests a second at most: the ids in `manhua.json` first, else a title search on MangaUpdates and AniList (sure matches only: the same title scoring as ManhuaScraper). Then MangaDex (links to the other sites), AniList (banner, cover, tags, cast, staff, relations, score) and MangaUpdates (description, authors, genres, latest chapter). Again after a week; after 12 hours when a site failed. A series opened in the app goes first. Pictures are kept in `<data>/artwork` (`artwork.ts`): a series' poster as soon as its metadata is stored, its banner, cast, staff and related covers when somebody opens it, anything else on first use; where the site has smaller copies of a picture (AniList: 230 and 100 pixels wide; MangaDex: 256; MangaUpdates: a thumbnail), those too, since the server has no image library to make its own. Admins fix matches in the app (series menu › Fix match) and see the rest in **Settings › Library › Needs a match**.

### People (1.9.0)

`people.ts` keeps everyone credited on a series as one row each, however many series and sites name them: AniList staff (with their AniList id and other names), MangaUpdates authors, artists and publishers (with their MangaUpdates ids), ComicInfo.xml's writer and penciller when there is nothing else. An id wins over a name; otherwise names match written any way ("Chu-Gong" and "Chugong", "DUBU (Redice Studio)" and AniList's Seong-Rak Jang, who is also "DUBU" there, words in any order). Credits are worked out again each time a series' metadata is stored. A person's page fetches their details once and keeps them a month: AniList (picture, about, birth, home town, years active, every manga they are credited on, with dates and covers) and MangaUpdates (picture, other names, every series; for a publisher, its kind, about and how many series). Without an id there, a person or company is looked up by name, and only an exact name counts. Pictures are kept in `<data>/artwork/people`. Series fetched before 1.9.0 are fetched again once, after the new series, for the ids.

**Ahead of time (1.13.0).** A person's page never waits for those sites. Their details are looked up before anybody asks: for everyone, in the background, those who write, draw or publish first and those with the most series first (the warm-up: one person every five seconds or so, a few hours for a library of a thousand series, then again every six hours for details that are a month old); for the people of a series as soon as somebody opens it; and at once, before everything else, for a page somebody opened. Their picture and the covers of their works are fetched with the details (all works for writers, artists and publishers; the first 24 for the other staff of a series somebody opened; five pictures a second at most). One request to AniList brings a person's facts and up to a hundred works, and AniList and MangaUpdates are asked at the same time. Details that are a month old are shown as they are and fetched again behind the page.

`pace.ts` keeps the pace of each site: a bucket of tokens (AniList: five, one back every 2.6 seconds, under its 30 requests a minute), where what nobody waits for ("idle") only takes a token from a full bucket, the people of a series somebody is looking at ("soon") leave two, and a page somebody opened ("now") takes what is there. AniList's own count of what is left (`x-ratelimit-remaining`, shared with ManhuaScraper on the same network) is followed, and a "too many requests" answer pauses that site for as long as it says, then the request is made once more.

## Books and audiobooks (1.6.0)

Book folders are libraries of kind `books` (`books.ts`), read the same way, on their own: Chaptarr, Readarr, Audiobookshelf or anything that keeps a folder per book.

```
/books
  Matt Dinniman/
    A Parade of Horribles/           a book: EPUB, PDF (read in the app), MOBI, AZW3, CBZ… (download only)
      A Parade of Horribles.epub
/audiobooks
  Matt Dinniman/
    A Parade of Horribles - Jeff Hays/   an audiobook: M4B / M4A / MP3 / FLAC / OGG / OPUS / WAV
      Carl's Doomsday Scenario.m4b       one file with chapters, or many files (CD 1/, Disc 2/ folders join)
```

- **What is a book**: a folder with audio files is one audiobook (disc folders belong to it). Ebook files with the same name (`.epub` and `.mobi`) are one book; a folder with several names holds one book per name.
- **Details**, first found wins: `metadata.json` (Audiobookshelf), `metadata.opf`, `desc.txt`, `reader.txt`, `cover.jpg` next to the files; then the files themselves (the EPUB's OPF and cover, the PDF's title and author, audio tags: album or title, artist, composer = narrator, genre, year, embedded picture, chapters from MP4 `chpl` or chapter tracks and MP3 `CHAP`); then the folder names (`Author/Title - Narrator`).
- **Audiobook order**: disc and track numbers when every file has its own, else natural name order. Chapters are on the whole book's clock; files without chapters are one chapter each.
- **18+**: an "erotica", "smut", "hentai" or "18+" genre or tag.
- **Ids stay**: a renamed folder with the same files keeps its id; gone books are hidden for 30 days, then forgotten.
- **An audiobook's text** (1.16.0, `booktext.ts`): to read along while listening, the text of the same book's EPUB from the library (the same title, an author in common; "(Unabridged)" and a "Series, Book 8" after a colon don't matter). An audiobook's files carry no text and nothing listens to the audio, so where a line is read is an estimate: the audiobook's chapters and the ebook's are matched in order by how long they are, helped by their names (parts only one has, like opening credits or the copyright page, are left out), and inside a chapter the lines are spread over its time by their length. The start of a chapter is right; a line in the middle of a long one can be a few paragraphs off. An audiobook without chapter marks, or cut into files anywhere, has the text spread over its whole length. No matching EPUB: no text.
- **Chaptarr** (optional, `chaptarr.ts`): with its address and API key (**Settings › Admin › Chaptarr**), the server matches each book file by its path inside Chaptarr's root folders, fills in what the files don't say (title, series and number, description, genres, narrators, cover) and shows the books Chaptarr expects on the Calendar. It syncs hourly and after each scan. Without it, or when it is down, nothing else changes.

## The database

It keeps everything about readers:

| Table | What |
| --- | --- |
| `users` | Accounts: user name (not case sensitive), password hash (PBKDF2-SHA256, 600,000 rounds, the same format as ManhuaScraper 2.x), role (`admin` or `reader`), `allow_adult` (set by an admin), `show_adult` (their own choice, `null` follows the server default), `can_download` (set by an admin: what they ask for is added at once, `null` follows the server default; 1.38.0), `imported_from` (their id in ManhuaScraper 2.x)., two-step sign-in (`totp_secret`, the last code's step so a code works once, SHA-256 of the recovery codes; 1.5.0). |
| `sessions` | One per signed-in device: the SHA-256 of a random token, the device, its last address, whether it signed in with two-step sign-in, when it ends (a year, or 90 days unused). |
| `security_log` | Sign-ins, wrong passwords and admin changes (1.5.0). |
| `progress` | Per account and chapter: page, `page_offset` (how far into the page, 0 to 1), pages, completed, when, and `completed_at`: when it was first finished. |
| `shelf` | Per account: the series in their library ("My library"). |
| `settings` | ManhuaScraper's address and API key, the 18+ default, metadata on or off, the webhook secret, the id floors of the upgrade, the public address, admin pages from the internet (`admin_remote`), the picture-token key (`media_secret`) and the AniList / MyAnimeList client ids and secrets. |
| `trackers` | Per account and list site (0.9.0): the account's name there, its sign-in tokens, what to sync, the last sync. |
| `tracker_entries` | What each linked list held at the last sync: status, chapters read, score, and the series it matched here. Lets a sync tell which side changed. |
| `ratings` | Per account and series: their rating, 1 to 100 (shown out of 10). |
| `discover_signals` | Per account and series or book (1.23.0): what the apps saw, never asked: on how many days it was on screen in a Discover row (`shown_days`, `shown_on`), how often and when last its page was opened. For you learns from it. |
| `libraries`, `lib_series`, `lib_chapters` | The library folders and what the scans found (1.0.0): folder, title, `manhua.json`, ComicInfo, pages and their sizes, a fingerprint per chapter (to follow renamed files), `gone_at`. |
| `series_meta` | Per series: the AniList, MyAnimeList, MangaDex and MangaUpdates ids, how they were found (`sidecar`, `search`, `manual`, `none`), the details fetched, an admin's 18+ choice. |
| `people`, `people_names`, `series_people` | People and companies behind the series (1.9.0): kind (`person`, `company`), name, AniList and MangaUpdates ids, picture, the details their page fetched; every name they are found by; who did what (role) on which series. |
| `books` | Books and audiobooks the scans found (1.6.0): folder, kind (`ebook`, `audiobook`), title and facts, files (with durations), chapters, cover, Chaptarr's details (`extra`), `gone_at`. |
| `book_progress`, `book_shelf` | Per account and book: the place (`position`: EPUB CFI, PDF page or audio time), how far (0 to 1), finished; and the books in their library. |
| `requests` | Series readers asked for (`indexer` = the metadata site of ManhuaScraper it was found on, `mangaupdates`, `mangadex`, `pornhwadb` …, and its id there), who asked, `pending` / `approved` / `denied`, ManhuaScraper's id once added. Books and audiobooks (1.10.0): indexer `chaptarr-ebook` / `chaptarr-audiobook`, the source's book id, `extra` = author and author id, Chaptarr's book id once added. |

## API

Everything is under `/api` and answers JSON (gzipped above 2 KB when the client accepts it, 1.9.0). Send the token as `Authorization: Bearer <token>`. CORS is open (`*`): no cookies are used, so only a token gets in.

**Pictures and files** (covers, artwork, pages, `/api/chapters/{id}/file`) also take `?token=` on `GET`, because `<img>` can't send headers. Since 1.5.0 that is a **picture token** (`GET /api/media-token`, also returned by sign-in): signed, read-only, valid 48 hours, only for these routes, and it ends with the sign-in it came from. The sign-in token itself still works there from the home network only (older apps). Nothing else takes `?token=`.

**Languages** (1.24.0): messages meant for people (`detail` of an error, For you reasons, chapter labels such as "Chapter 12", the list-site sign-in page) are said in the language of the request's `Accept-Language`, from the same `locales/*.json` files the app uses (`server/i18n.ts`); the app sends the language it shows. A series' description comes in that language where MangaDex has one (1.25.1). Anything else (codes, statuses, names from the sites) stays as it is.

**Home network or internet** (1.5.0): a request counts as the home network when it comes straight from a private address (10.x, 192.168.x, 172.16-31.x, loopback, link-local, Tailscale's 100.64/10, IPv6 ULA) with no proxy headers. Anything through a tunnel or reverse proxy (`X-Forwarded-For`, `CF-Connecting-IP`...) is the internet; behind one on the home network, the visitor's address is the last `X-Forwarded-For` entry. Admin routes from the internet need an admin signed in with two-step sign-in (or never work, by the admin's choice); the first account and the download webhook only come from the home network (the first account also with the setup code from the server log). Every answer carries `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and a Content-Security-Policy; HSTS when a proxy says the visitor used https. See [On the internet](internet.md).

**Open**

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/server` | `{"app": "ManhuaReader", "version", "setup_required", "setup_code_required", "authenticated", "min_password", "media_tokens", "two_factor"}`. |
| `POST` | `/api/setup` | `{"username", "password", "setup_code"}`: the first account, an admin, only while there is none (`409` after). From the home network, or with `setup_code` (printed in the server log; `403` with `setup_code_required` without it). Returns `{"token", "expires_at", "media_token", "media_expires_at", "user"}`. |
| `POST` | `/api/login` | `{"username", "password", "device", "code"}` → `{"token", "expires_at", "media_token", "media_expires_at", "username", "user_id", "role", "two_factor", "version"}`. `401` wrong password; `401` with `two_factor_required: true` when the account has two-step sign-in and `code` (6 digits, or a recovery code) is missing or wrong; `429` (with `Retry-After`) after 10 wrong ones in 15 minutes from one address, or for one account after 5 (from any address: waits of 1 s, 2 s, 4 s... at most a minute); tries are counted before the password is checked, so tries sent at once are limited too (1.34.0); `429` (with `Retry-After: 2`) also when the server is busy checking other passwords (two at once, eight waiting; this applies wherever a password is checked); `409` while there is no account. |
| `POST` | `/api/library/changed` | For ManhuaScraper's download webhook (or any tool), from the home network only (`403` otherwise): `Authorization: Bearer <secret from Settings › Library>`, body `{"series": {"folder"}, "chapter": {"file"}}`. Scans that folder now (everything when it names none). `401` without the secret. Chaptarr's or Readarr's webhook (HTTP Basic, any user name, the secret as the password; or `?secret=`) reads the book folders again. |

**Signed in**

| Method | Path | What |
| --- | --- | --- |
| `POST` | `/api/logout` | Ends this device's sign-in. |
| `GET` | `/api/media-token` | `{"token", "expires_at", "hours"}`: a new picture token for this sign-in (1.5.0). |
| `GET` | `/api/me` | The account: `id`, `username`, `role`, `admin`, `allow_adult`, `show_adult` (shown now), `show_adult_choice`, `server_shows_adult`, `version`, `scraper` (ManhuaScraper is connected: requests and the calendar work), `two_factor`, `recovery_codes_left`, `admin_here` (admin routes work from where this request came), `home_network`, `language` (the app language this reader chose, or `null` for the device's own; 1.24.0). |
| `GET` | `/api/me/stats` | This reader's totals, for the apps' cultivation realm (1.31.0): `{"chapters_read", "series_finished", "longest_sitting": {"minutes", "chapters"}, "reading_since"}`. `chapters_read` counts marked-read chapters too; `series_finished` counts finished series this reader may see with every chapter read; the longest sitting is the most chapters read to their end one after another, each within 30 minutes of the last; `reading_since` is the first progress saved (`null`: nothing yet). |
| `GET` | `/api/me/sessions` | Signed-in devices: `[{"id", "device", "ip", "created_at", "last_used_at", "two_factor", "current"}]`. A sign-in unused for 90 days ends (1.5.0). |
| `DELETE` | `/api/me/sessions/{id}` | Signs that device out. `POST /api/me/sessions/logout-others`: every device but this one. |
| `POST` | `/api/me/two-factor` | `{"current_password"}` → `{"secret", "otpauth_url"}`: step 1 of two-step sign-in (TOTP, 6 digits, 30 s). An admin account only from the home network (1.34.0): `403` with `admin_needs: "home"` from the internet. |
| `POST` | `/api/me/two-factor/confirm` | `{"code"}`: the first code turns it on; the answer is the account plus `recovery_codes` (10 one-time codes, shown once). On the home network this device counts as signed in with it; from the internet it doesn't (1.34.0: sign in again with a code), and admins get `403` there. |
| `POST` | `/api/me/two-factor/disable` | `{"current_password", "code"}` (a code or a recovery code). `POST /api/me/two-factor/recovery-codes` `{"current_password"}`: new recovery codes. |
| `PUT` | `/api/me` | `{"show_adult": true/false}` or `{"reset_show_adult": true}` (`403` when not allowed); `{"password", "current_password"}` changes the password, signs out every device and returns a new `token` for this one (a wrong `current_password` counts as a wrong sign-in and locks out the same way, 1.34.0); `{"language": "de"}` keeps the reader's app language (`null`: the device's own; an unknown code is a `400`; 1.24.0). |
| `GET` | `/api/library?scope=server&all=false` | The server library (series with chapters; `all=true`: also those without), or `scope=mine`: the account's library (also series without downloads). Cards: `id`, `title`, `cover`, `poster`, `type`, `status`, `year`, `genres`, `tags` (1.9.0), `adult`, `chapters`, `read`, `unread`, `last_read_at`, `latest_chapter`, `next` (where to continue), `in_library`, `my_status`, `added_at` (when the series was found), `updated_at` (when its newest chapter arrived), and since 1.14.0 `released_at` (when its newest chapter came out: the latest `published_at` of its chapters, a day or a full time, `null` when no chapter says) and `people` (ids of everyone credited, for the filters below). Since 1.17.0 also `released_chapter` and `arrived_chapter`: the label ("Chapter 12") of the chapter that came out last and of the one that arrived last (the highest numbered when several share the date), `null` when there is none; Home's rows show them under the covers. |
| `GET` | `/api/library/people` | The names the Library's Staff and Studios filters offer (1.14.0), for series this account may see, A to Z: `{"staff": [{"name", "ids", "native"?}], "studios": [{"name", "ids"}]}`. `ids` are the entries of a card's `people` the name stands for. Studios are the companies (publishers), credits named like a studio, and the studio in brackets behind a person ("Jang Sung-rak (REDICE Studio)"), who counts for it too. |
| `PUT`, `DELETE` | `/api/shelf/{series_id}` | Add a series to the account's library, or take it out. |
| `GET` | `/api/continue?limit=20` | Series read most recently with something left to read. |
| `GET` | `/api/for-you?limit=20&today=YYYY-MM-DD` | 1.23.0. Discover picked for this reader (`foryou.ts`): `{series, ebooks, audiobooks, mood, season}`; each list `[{id, reason}]` best first, only what they haven't read, saved or started, 18+ only for those who see it. The score: traits (genres, tags, staff and studios, book authors and series) weighted by what they read lately (fades over a few weeks) and most (by chapters), their ratings, saves and drops (count against), and opens; rare traits count more. On top: the mood their last weeks show (guessed, never asked), the time of year (`today`, the reader's own day: winter holidays, Lunar New Year, Valentine's, summer, back to school, Halloween), series turning 5, 10, 15 … years old, picks shown on many days and never opened (sink), opened lately (rise) or opened and left unread (sink), the next book of a series they finished. About one pick in five is something different (new or popular, nothing like their taste), at most two in a row share their "Like", and near ties shuffle each day. `reason`: "Like X", "By <name>", "Next in <series>", "Winter pick", "10 years old this year", "Something different" … |
| `POST` | `/api/for-you/events` | 1.23.0. `{"events": [{"type": "shown" \| "open", "item": "series" \| "book", "id"}]}`, up to 100: a Discover pick on screen (counted once a day) or a page opened. Unknown ids, and 18+ ones for those who hide 18+, are let go. `{"recorded"}`. |
| `GET` | `/api/week?since=` | Chapters the account finished since `since` (an ISO date; default 7 days back, at most 35 days): `{"since", "read": [{"chapter_id", "series_id", "completed_at"}]}`. `400` on a bad date. The app no longer shows a reading week (0.7.0); the endpoint stays for other clients. |
| `GET` | `/api/updates?limit=50&scope=server&per_series=false` | Chapters that arrived most recently (`scope=mine`: of the account's library), with their progress. `per_series=true`: one row per series, its newest chapter, newest series first. |
| `GET` | `/api/releases?before=&days=14&tz=0&scope=server` | What arrived, a day at a time: the `days` days with chapters before `before` (YYYY-MM-DD, default tomorrow), days counted in the reader's time zone (`tz`, minutes east of UTC), one entry per series a day (`count`, `first`, `last` chapter with progress, `unread`, `in_library`). `before` in the answer is the cursor for older days, null at the first day; 18+ left out for those who hide it. The Calendar's agenda. |
| `GET` | `/api/series/{id}` | The card plus description, artwork, tags, cast, staff, related series, links, `metadata` (`pending` until the first look-up, `off`) and `chapter_list` with progress. `credits` (1.9.0): everyone credited, once each: `id`, `name`, `native`, `kind`, `credited` (their roles here), `roles` (on the whole server), `author`, `artist`, `works` (series here), `image`. |
| `GET` | `/api/search?q=` | What the Library's search finds beyond titles (1.9.0, at least 2 letters): `series` (`[{"id", "field": "title" (another title) / "tag" / "person", "text"}]`), the `people` who match (12) and `people_total`, and matching `tags` with how many series have them. |
| `GET` | `/api/people?q=&role=&sort=works&limit=100&offset=0` | People and companies credited on series this account may see (1.9.0): `{"total", "people": [{"id", "name", "native", "kind", "roles", "author", "artist", "works", "image"}]}`. `role`: `author`, `artist`, `staff` (everyone else) or `publisher`; `sort`: `name` or `works`; `q` matches any name they go by. |
| `GET` | `/api/people/{id}` | Their page: the list entry plus `alt_names`, `description`, `born`, `died`, `hometown`, `years_active`, `occupations`, `company_type`, `links`, `works_total` (a publisher's series in all), `details` (`pending` while being looked up) and `works`, oldest first: series here (`series_id`, `cover`, `poster`, `chapters`, `unread`, `in_library`, `my_status`) and works elsewhere (`image`, `url`), with `date`, `roles`, `type`, `format`, `status`, `adult`. `404` for somebody only on series this account can't see. Since 1.13.0 it answers at once with what the server has; `?wait=` (0 to 25 seconds; without it 3) holds the request while details that were never fetched are looked up, and `&ahead=1` says nobody is on the page yet (the look-up stands behind the ones somebody waits for). |
| `GET` | `/api/people/{id}/picture`, `/api/people/{id}/art/work-N` | Their picture; the cover of a work elsewhere. Kept on disk, sent with a year of `immutable` caching (a new picture has a new `?v=`). A path that ends in `&sizes=ms` (or `m`, `s`) has smaller copies: `&size=m` (about 230 pixels wide) or `&size=s` (about 100); a size there is none of gives the picture itself (1.13.0). |
| `GET` | `/api/series/{id}/cover`, `/api/series/{id}/art/{name}` | The cover file (else the first page); `?size=s\|m\|l` (1.25.0): a WebP copy 100, 230 or 480 pixels wide, made by the server and kept in `<data>/shrunk` (the cover itself when no copy would be smaller, or when it isn't ready within 1.5 s). Artwork from the metadata sites (`poster`, `banner`, `character-N`, `staff-N`, `relation-N`), kept on disk, with `&sizes=` and `&size=` as for people's pictures (1.13.0). |
| `GET` | `/api/series/{id}/scraper` | `{"connected", "series"}`: what ManhuaScraper says about it (`missing`, `queued`, `downloading`, `forecast` with the next chapter); `series` is null when not connected or unknown there. |
| `GET` | `/api/chapters/{id}` | Pages (`[{"index", "width", "height", "url"}]`), `prev`, `next`, `progress`. |
| `GET` | `/api/chapters/{id}/pages/{index}`, `/api/chapters/{id}/file` | A page image (from the CBZ or folder, with an `ETag`), the CBZ itself. Pages (1.25.0): `&w=` a WebP copy (quality 82, looks like the scan) at most that wide (480, 720, 1080 or 1440 pixels, the next step up), `&lite=1` a lighter one (WebP quality 58 instead of 82) for mobile data and slow connections; made once and kept in `<data>/shrunk`, with the next twelve pages made ahead; the page itself when that wouldn't be smaller or isn't ready within 4 s. `MANHUAREADER_SHRINK=off` turns copies off. Since 1.34.0 `?v=` only changes the address: copies and `ETag`s are named by the chapter's own version, whatever `v` says; at most 200 copies wait to be made ahead (past that they are skipped, past 400 even asked-for ones get the page itself); `<data>/shrunk` is kept under `MANHUAREADER_SHRUNK_MAX_MB` (default 4096), the least used copies going first (checked a minute after a start and every six hours). Entries of a CBZ that are, or unpack to, more than 64 MB are refused (`500`, the server log says why). |
| `PUT` | `/api/progress/{chapter_id}` | `{"page", "offset", "pages", "completed"}`. `offset` (0.8.0): how far into the page the top of the screen is, 0 to 1; it comes back in `progress.offset`. With `offset`, only `completed: true` finishes the chapter (the top of a long last page is not its end); without it (older apps), reaching the last page does. Reading a finished chapter again keeps it read. |
| `POST` | `/api/progress` | Mark read or unread: `{"chapter_ids": [..], "read": true}` or `{"series_id", "up_to"}`. |
| `PUT` | `/api/series/{id}/rating` | `{"score": 1..100}` or `{"score": null}`: the account's rating (0.9.0). It also comes back as `my_rating` on `/api/series/{id}`. |

### Requests and the release calendar (ManhuaScraper, optional; 1.0.0)

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/discover?q=&sources=all` | 1.18.0. Search every metadata site ManhuaScraper uses (its `GET /api/indexer`, then `GET /api/indexer/search` on each at once): `{"results", "sources", "own"}`. `results`: one list, best match first; the same series on two sites (a title of one is a title of the other, years at most one apart, not a novel next to a comic) is one row under the first site, ManhuaScraper's main one first (`discover.ts`). Each: `indexer`, `indexer_id` (what to ask for), `title`, `alt_titles`, `year`, `type`, `cover` (a picture on the web, or `/api/discover/cover?…` for MangaDex), `adult`, `url`, `source` (the site's name), `also` (other sites that have it), `description`, `latest_chapter`, `series_id` (already here: by its id on any of those sites, from the metadata or `manhua.json`, or by ManhuaScraper's id), `in_scraper` (ManhuaScraper has it), `request` (asked already, under any of its ids). `sources`: `[{key, name, ok, found}]` (`ok` false: that site did not answer; the rest still shows). `own` true: ManhuaScraper did not answer and this server searched MangaUpdates itself. 18+ left out for those who hide it. `503` without ManhuaScraper, `502` when no site answered. Without `sources=all` (apps before 1.18.0): MangaUpdates alone, as a list of the same rows. |
| `GET` | `/api/discover/cover?indexer=&url=&sig=` | 1.18.0, a picture route. A search result's cover from a site that only shows its pictures on its own pages (MangaDex), fetched through ManhuaScraper (`/api/indexer/image`, which checks the address belongs to that site). Since 1.34.0 only addresses this server handed out (`sig`, signed with a key kept in the database) or on MangaDex, MangaUpdates and AniList (asks kept from before) go to ManhuaScraper; anything else is a `404`. |
| `GET` | `/api/discover/books?q=&kind=ebook\|audiobook` | 1.10.0. Search Chaptarr's metadata sources (`/book/lookup`) for a book to ask for: `indexer` (`chaptarr-ebook`/`chaptarr-audiobook`), `indexer_id` (the source's book id), `title`, `author`, `foreign_author_id`, `year`, `cover` (only pictures on the web), `overview`, `book_id` (already here: same title, format and author), `request`. Study guides and summaries left out; `bundle` (several books in one, 1.39.0) come last. `503` without Chaptarr. |
| `GET` | `/api/requests` | `{"connected", "books", "sources", "direct", "requests"}` (`direct`: what this account asks for is added at once, 1.38.0; `connected`: ManhuaScraper, `books`: Chaptarr, `sources`: 1.18.0, the metadata sites a series search looks on, `[{key, name}]`, empty when ManhuaScraper doesn't answer within 1.5 s): admins see everyone's, readers their own. Each: `kind` (`comics`, `ebook`, `audiobook`), `title`, `author` (books), `status` (`pending`, `approved`, `denied`, `available` once it is in the library), `requested_by`, `mine`, `missing` (books: Chaptarr found nothing yet; 1.39.0), `note`, `series_id`, `book_id`. |
| `POST` | `/api/requests` | `{"indexer", "indexer_id", "title", "cover", "year", "type", "adult", "note"}` (`201`; `indexer`: the site it was found on, `mangaupdates` when left out; ManhuaScraper refuses a site it doesn't use when the admin says yes); books: `{"indexer": "chaptarr-ebook"\|"chaptarr-audiobook", "indexer_id", "title", "author", "foreign_author_id", "cover", "year"}`. The request of an admin, or of a reader who downloads without asking (`can_download`, 1.38.0), is added at once. `409` asked already, `403` 18+ for an account without 18+, `503` ManhuaScraper (series) or Chaptarr (books) not connected. |
| `PUT` | `/api/requests/{id}` | Admins: `{"status": "approved"}` adds it to ManhuaScraper (monitor all) or Chaptarr, `{"status": "denied", "note"}`. Chaptarr: the author is added with its catalogue unmonitored (both root folders and all four per-format profiles, picked from Chaptarr's own: root folder with "audio" in it for audiobooks, quality profiles by `profileType`, metadata profiles 2 = ebook, 1 = audiobook) and only this format turned on for new books; an author already there gets the format turned on. Then the book's row for that format (the requested title, a real edition over a "default-" placeholder; looked for up to 30 s while Chaptarr fetches the catalogue) is monitored (`PUT /book/monitor`) and searched (`BookSearch`). Since 1.39.0 `booksearches.ts` follows up every five minutes: when Chaptarr's queue and history show no download, up to three other editions (its `/book/{id}/siblings`: same work, format and language, one monitored at a time) are searched, then all of it again a day later; at most three searches per look. With `whole_author` on (1.40.0), the author's other books in the same language, ebooks and audiobooks, are listed in `author_books` some minutes after the yes and once more a day later (one row per book and format; no box sets, comics, radio plays, unpublished books or rows hardly anyone voted for), and one is searched per look. |
| `DELETE` | `/api/requests/{id}` | Take a request back (admins: any). |
| `GET` | `/api/calendar?start=&end=&scope=server` | ManhuaScraper's release calendar with `series_id` here; series not in the library (or 18+) are left out for those who hide 18+; `scope=mine` keeps only the account's library. `{"connected": false}` without ManhuaScraper. |

### Books and audiobooks (1.6.0)

Book cards: `id`, `kind` (`ebook`, `audiobook`), `title`, `authors`, `narrators`, `series`, `series_index`, `year`, `genres`, `adult`, `cover`, `duration` (seconds), `pages`, `format` (`epub`, `pdf`, `audio`; `null`: download only), `added_at`, `progress` (`position`, `fraction`, `completed`, `updated_at`), `in_library`. 18+ books are left out for those who hide 18+.

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/books?kind=&scope=server` | Every book (`scope=mine`: the account's library). |
| `GET` | `/api/books/continue?kind=&limit=` | Started and not finished, the last touched first. |
| `GET` | `/api/books/recent?kind=&limit=` | The newest books. |
| `GET` | `/api/books/arrived?tz=&after=&before=` | What arrived, a day at a time (`[{"day", "items"}]`), `tz` in minutes east of UTC. |
| `GET` | `/api/books/upcoming?start=&end=` | `{"connected", "items"}`: the books Chaptarr expects (`title`, `author`, `series`, `kind`, `release_date`, `narrators`, `has_file`, `cover`, `adult`: an 18+ genre). 18+ left out for those who hide it (1.34.0); `/api/chaptarr/covers/{id}` then only gives covers of books a calendar showed them, and keeps covers in memory a while. |
| `GET` | `/api/books/{id}` | A card plus `description`, `publisher`, `published`, `language`, `isbn`, `asin`, `files`, `chapters` (`title`, `start`, `file`, `offset`), `other_formats` (the same book as an audiobook or ebook), `series_books`, `folder` (admins). |
| `GET` | `/api/books/{id}/text` | An audiobook's text to read along (1.16.0): `{"ebook": {"id", "title"}, "sections": [{"title", "start", "end", "lines": [{"start", "text", "heading"?}]}]}`, times in seconds on the book's clock (estimates). `ebook` is `null` and `sections` empty when the library has no EPUB of it; `400` for an ebook. A very long chapter comes as several sections (the later ones without a title). |
| `GET` | `/api/books/{id}/cover`, `/api/chaptarr/covers/{id}` | Covers. |
| `GET` | `/api/books/{id}/files/{index}?download=1` | A file, with `Range` (audio seeks). |
| `PUT`, `DELETE` | `/api/books/{id}/progress` | `{"position", "fraction", "completed"}`; `DELETE` starts over. |
| `PUT`, `DELETE` | `/api/books/{id}/shelf` | Add to or take out of the account's library. |

### Lists (AniList, MyAnimeList; 0.9.0)

See [AniList and MyAnimeList](lists.md). `{site}` is `anilist` or `mal`. Since 1.19.0 a reader can link several accounts of a site: where `{site}` names one account (all but `link`'s site and the callback) it can also be that account's `id` (`/api/lists/7/sync`); the site's name means the reader's first account there, as before.

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/lists` | Each site (`?accounts=1`, 1.19.0: each linked account, plus a row for each site not linked; without it the first account of each site): `available` (an admin set it up), `linked`, `account`, `last_sync_at`, `last_error`, `last_summary`, `entries`, `unmatched`, `import_statuses`, `sync_progress`, `sync_ratings`, `add_to_list`, `paste` (the site can't send the reader back here by itself; they paste what it gives them), and since 1.19.0 `id` (the account's), `accounts` (how many of this site are linked) and `content` (`all`, `safe`: no 18+, `adult`: 18+ only). |
| `POST` | `/api/lists/{site}/link` | `{"web": true, "content": "adult"}` → `{"url"}` (`content`: what a new account syncs; an account linked already keeps its choices and only gets a new sign-in): the site's sign-in page. It sends the browser back to `/api/lists/{site}/callback` (no sign-in needed; a one-time state names the account), which links the account and syncs, then shows a page saying so (`web`: redirects to `/settings/lists?list={site}&linked=1`). Since 1.34.0 the answer sets a cookie (`mr_link_{site}`, 15 minutes, only sent to `/api/lists`); a callback without it (another browser) shows a page naming the ManhuaReader account instead, which links only after a `POST /api/lists/{site}/confirm` from its button. Also answers `redirect` (the redirect URL sent) and `paste`. `409` when no admin set the site up. |
| `POST` | `/api/lists/{site}/finish` | `{"input"}`: what the reader copied after allowing ManhuaReader: the whole address the site sent them to (`?code=…&state=…`), the code alone (goes with their latest sign-in, 15 minutes), or a token from AniList's pin page. Links the account like the callback; returns that account, with `again: true` when it was linked already. Takes `content` too. `400` says what was wrong. |
| `PUT` | `/api/lists/{site}` | Any of `import_statuses` (`reading`, `planning`, `completed`, `paused`, `dropped`), `sync_progress`, `sync_ratings`, `add_to_list`, `content` (`all`, `safe`, `adult`, 1.19.0), `sync_adult` (older apps: `false` is `safe`, `true` is `all`; ignored when it already says so). |
| `DELETE` | `/api/lists/{site}` | Unlinks that account: forgets its tokens and what its list held. Returns what is left of the site (its next account, or not linked). |
| `POST` | `/api/lists/{site}/sync` | Syncs now; returns the site plus `summary` (`added`, `listed`, `read_here`, `read_there`, `rated_here`, `rated_there`, `matched`, `unmatched`, `skipped_adult`, `skipped_other`: entries that aren't 18+ on an account for 18+ only). `409` when the sign-in ended. |
| `GET` | `/api/lists/{site}/entries?only=unmatched` | What is on the list, with `series_id` (`null`: not on this server) and `matched_by` (`id`, `title`, `manual`). |
| `GET` | `/api/lists/{site}/search?q=` | Search the site (to pick an entry by hand). |
| `GET` | `/api/series/{id}/lists` | `?accounts=1`: a row per linked account (1.19.0), else per site. `{"rating", "lists": [{"id", "account", "service", "linked", "remote_id", "url", "matched_by", "on_list", "status", "progress", "score", "total_chapters", "adult_off"}]}`. `adult_off`: nothing syncs for it with this account; `left_out` says why: `adult` (18+, and the account leaves 18+ out) or `other` (not 18+, and the account is for 18+ only). `matched_by` `sibling`: the entry was picked for another account of that site. |
| `PUT` | `/api/series/{id}/lists/{site}` | `{"remote_id": 105398}` picks the entry for the series; `{"remote_id": null}`: it isn't on that site. |

18+ series, chapters, tags and related series are left out for accounts that don't see 18+ (not allowed, their own choice, or the server default).

**Admins**

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/users` | Accounts with `you`, `can_download` (in effect), `can_download_choice` (set for the account, or `null`), `chapters_read`, `last_read_at`, `devices`. |
| `POST` | `/api/users` | `{"username", "password", "role": "reader", "allow_adult": false, "can_download"}` (`201`). |
| `PUT` | `/api/users/{id}` | Any of `username`, `password` (signs their devices out), `role`, `allow_adult`, `can_download` (`true`, `false`, or `null` for the server's default), `reset_two_factor: true` (turns their two-step sign-in off). There is always an admin. |
| `POST` | `/api/users/{id}/logout` | Signs the account out everywhere. |
| `DELETE` | `/api/users/{id}` | Removes the account with its progress and library (not yourself, not the last admin). |
| `GET` | `/api/admin/security-log?limit=100&before=&user=` | Sign-ins, wrong passwords and admin changes, newest first (`id`, `at`, `user_id`, `username`, `ip`, `event`, `detail`); 180 days, at most 20,000 entries (1.5.0). Secrets in settings changes are never logged. |
| `GET` | `/api/admin/adult-check` | `{"series": [{"series_id", "title", "reasons"}], "checked"}`: series not marked 18+ (and no admin choice) that are not matched on any site or have mature genres or tags (1.5.0). `POST /api/admin/adult` `{"series_ids", "adult": true/false/null}` sets many at once. |
| `GET`, `PUT` | `/api/settings` | `scraper_url`, `scraper_api_key` (write only: answers say `scraper_api_key_set` and the last 4 characters), `show_adult_default`, `can_download_default` (readers' asks need no yes; off at first, 1.38.0), `whole_author` (the author's other books are looked for too; off at first, 1.40.0; answers have `whole_author_waiting`), `metadata`, `public_url`, `anilist_client_id`, `anilist_client_secret`, `mal_client_id`, `mal_client_secret` (secrets write only), `anilist_redirect_url`, `mal_redirect_url` (the redirect URL registered on the site, a whole `http(s)://` address; empty: this server's own), `chaptarr_url`, `chaptarr_api_key` (write only, like ManhuaScraper's). Answers have `libraries`, `library_hook` (`url` and `secret` for ManhuaScraper's webhook) and `lists.{site}`: `client_id`, `client_secret_set`, `ready`, `redirect_url` (the one sent), `registered_url`, `callback_url`, `pin_url` (AniList's copy-the-code page) and `paste`. |
| `POST` | `/api/settings/test` | Checks the connection to ManhuaScraper: `{"app", "version"}`. |
| `POST` | `/api/settings/chaptarr/test` | Checks the connection to Chaptarr (`{"app", "version"}`) and matches the books with it. |
| `GET` | `/api/admin/library` | `libraries` (with `kind`), `scan` (`running`, `finished_at`, `error`, `folders`, `changed`), `books_scan`, `counts` (`series`, `chapters`, `with_sidecar`, `orphan_progress`, `matched`, `unmatched`, `pending`, `ebooks`, `audiobooks`), `chaptarr` (`connected`, `at`, `matched`, `error`), `metadata`. |
| `POST`, `DELETE` | `/api/admin/libraries`, `/api/admin/libraries/{id}` | Add a folder `{"path", "kind": "comics"}` (`"books"` for books and audiobooks) (`400` when the server can't see it) or stop reading one (its series are hidden; added back within 30 days, they keep their ids). |
| `POST` | `/api/admin/library/scan` | Read every folder again; `{"wait": true}` answers when done. |
| `GET` | `/api/admin/matches` | Series no site was sure about, with what was found. |
| `GET` | `/api/series/{id}/match?q=` | How the series is matched (`matched_by`, `manual`, `ids`, `adult_override`) and search results (`site`, `id`, `title`, `score`, ...). |
| `PUT` | `/api/series/{id}/match` | `{"anilist"}`, `{"mangaupdates"}`, `{"mal"}`, `{"mangadex"}` (any of them), `{"none": true}` or `{"auto": true}`; looks it up again. |
| `PUT` | `/api/series/{id}/adult` | `{"adult": true / false / null}`: 18+ by hand, or as the files and sites say. |

Anything outside `/api` is the web app (`dist/`), with `/healthz` for the container and `/config.json` telling the web app to use the address it came from.

Since 1.34.0: `GET /api/library` answers with a weak `ETag` and `Cache-Control: private, no-cache`; the same list again answers `304` to `If-None-Match`. Big JSON answers are gzipped off the main thread (the last few kept by content). A path that can't be decoded (`%E0%A4%A`) is a `400`. Files are opened before the answer starts and streamed with error handling: a file taken away meanwhile is a `404`, a reader who goes away closes it. On `SIGTERM`/`SIGINT` the server stops taking connections, gives requests under way up to 10 seconds, then closes the database and exits (a second signal exits at once). `MANHUAREADER_HOME_NETWORKS` and `MANHUAREADER_TRUSTED_PROXIES`: see [On the internet](internet.md#home-network-and-proxies).
