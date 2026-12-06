# The ManhuaReader server

`server/` is ManhuaReader's own backend: TypeScript run directly by Node 22.18 or later (type stripping), with Node's built-in SQLite (`node:sqlite`). No framework and no npm dependencies.

It keeps everything about readers:

| Table | What |
| --- | --- |
| `users` | Accounts: user name (not case sensitive), password hash (PBKDF2-SHA256, 600,000 rounds, the same format as ManhuaScraper 2.x), role (`admin` or `reader`), `allow_adult` (set by an admin), `show_adult` (their own choice, `null` follows the server default), `imported_from` (their id in ManhuaScraper 2.x). |
| `sessions` | One per signed-in device: the SHA-256 of a random token, the device, when it ends (a year). |
| `progress` | Per account and chapter: page, `page_offset` (how far into the page, 0 to 1), pages, completed, when, and `completed_at`: when it was first finished. |
| `shelf` | Per account: the series in their library ("My library"). |
| `settings` | ManhuaScraper's address and API key, the 18+ default, the last import, the public address and the AniList / MyAnimeList client ids and secrets. |
| `trackers` | Per account and list site (0.9.0): the account's name there, its sign-in tokens, what to sync, the last sync. |
| `tracker_entries` | What each linked list held at the last sync: status, chapters read, score, and the series it matched here. Lets a sync tell which side changed. |
| `ratings` | Per account and series: their rating, 1 to 100 (shown out of 10). |

Series, chapters, pages and artwork come from ManhuaScraper's read-only content API (`/api/content/*`, ManhuaScraper 3.0.0+) with its API key. ManhuaScraper's library list is reused for 15 seconds. Chapter and series ids are ManhuaScraper's.

## API

Everything is under `/api` and answers JSON. Send the token as `Authorization: Bearer <token>`, or `?token=` on `GET` (images, which can't send headers). CORS is open (`*`): no cookies are used, so only a token gets in.

**Open**

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/server` | `{"app": "ManhuaReader", "version", "setup_required", "authenticated", "min_password"}`. While there is no account, it first tries to import ManhuaScraper 2.x's. |
| `POST` | `/api/setup` | `{"username", "password"}`: the first account, an admin, only while there is none (`409` after). Returns `{"token", "expires_at", "user"}`. |
| `POST` | `/api/login` | `{"username", "password", "device"}` → `{"token", "expires_at", "username", "user_id", "role", "version"}`. `401` wrong password, `429` (with `Retry-After`) after 10 wrong ones in 15 minutes from one address, `409` while there is no account. |

**Signed in**

| Method | Path | What |
| --- | --- | --- |
| `POST` | `/api/logout` | Ends this device's sign-in. |
| `GET` | `/api/me` | The account: `id`, `username`, `role`, `admin`, `allow_adult`, `show_adult` (shown now), `show_adult_choice`, `server_shows_adult`, `imported`, `version`. |
| `PUT` | `/api/me` | `{"show_adult": true/false}` or `{"reset_show_adult": true}` (`403` when not allowed); `{"password", "current_password"}` changes the password, signs out every device and returns a new `token` for this one. |
| `GET` | `/api/library?scope=server&all=false` | The server library (series with downloaded chapters; `all=true`: every series), or `scope=mine`: the account's library (also series without downloads). Cards: `id`, `title`, `cover`, `poster`, `type`, `status`, `year`, `genres`, `adult`, `chapters`, `read`, `unread`, `last_read_at`, `latest_chapter`, `next` (where to continue), `in_library`. |
| `PUT`, `DELETE` | `/api/shelf/{series_id}` | Add a series to the account's library, or take it out. |
| `GET` | `/api/continue?limit=20` | Series read most recently with something left to read. |
| `GET` | `/api/week?since=` | Chapters the account finished since `since` (an ISO date; default 7 days back, at most 35 days): `{"since", "read": [{"chapter_id", "series_id", "completed_at"}]}`. `400` on a bad date. The app no longer shows a reading week (0.7.0); the endpoint stays for other clients. |
| `GET` | `/api/updates?limit=50&scope=server` | Chapters downloaded most recently (`scope=mine`: of the account's library), with their progress. |
| `GET` | `/api/series/{id}` | The card plus description, artwork, tags, cast, staff, related series, links and `chapter_list` with progress. |
| `GET` | `/api/series/{id}/cover`, `/api/series/{id}/art/{name}` | Pictures, streamed from ManhuaScraper with its caching headers. |
| `GET` | `/api/chapters/{id}` | Pages (`[{"index", "width", "height", "url"}]`), `prev`, `next`, `progress`. |
| `GET` | `/api/chapters/{id}/pages/{index}`, `/api/chapters/{id}/file` | A page image, the CBZ. |
| `PUT` | `/api/progress/{chapter_id}` | `{"page", "offset", "pages", "completed"}`. `offset` (0.8.0): how far into the page the top of the screen is, 0 to 1; it comes back in `progress.offset`. With `offset`, only `completed: true` finishes the chapter (the top of a long last page is not its end); without it (older apps), reaching the last page does. Reading a finished chapter again keeps it read. |
| `POST` | `/api/progress` | Mark read or unread: `{"chapter_ids": [..], "read": true}` or `{"series_id", "up_to"}`. |
| `PUT` | `/api/series/{id}/rating` | `{"score": 1..100}` or `{"score": null}`: the account's rating (0.9.0). It also comes back as `my_rating` on `/api/series/{id}`. |

### Lists (AniList, MyAnimeList; 0.9.0)

See [AniList and MyAnimeList](lists.md). `{site}` is `anilist` or `mal`.

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/lists` | Each site: `available` (an admin set it up), `linked`, `account`, `last_sync_at`, `last_error`, `last_summary`, `entries`, `unmatched`, `import_statuses`, `sync_progress`, `sync_ratings`, `add_to_list`. |
| `POST` | `/api/lists/{site}/link` | `{"web": true}` → `{"url"}`: the site's sign-in page. It sends the browser back to `/api/lists/{site}/callback` (no sign-in needed; a one-time state names the account), which links the account and syncs, then shows a page saying so (`web`: redirects to `/settings?list={site}&linked=1`). `409` when no admin set the site up. |
| `PUT` | `/api/lists/{site}` | Any of `import_statuses` (`reading`, `planning`, `completed`, `paused`, `dropped`), `sync_progress`, `sync_ratings`, `add_to_list`, `sync_adult` (`false`: 18+ series are left out both ways; their entries are not counted or listed). |
| `DELETE` | `/api/lists/{site}` | Unlinks: forgets the tokens and what the list held. |
| `POST` | `/api/lists/{site}/sync` | Syncs now; returns the site plus `summary` (`added`, `listed`, `read_here`, `read_there`, `rated_here`, `rated_there`, `matched`, `unmatched`, `skipped_adult`). `409` when the sign-in ended. |
| `GET` | `/api/lists/{site}/entries?only=unmatched` | What is on the list, with `series_id` (`null`: not on this server) and `matched_by` (`id`, `title`, `manual`). |
| `GET` | `/api/lists/{site}/search?q=` | Search the site (to pick an entry by hand). |
| `GET` | `/api/series/{id}/lists` | `{"rating", "lists": [{"service", "linked", "remote_id", "url", "matched_by", "on_list", "status", "progress", "score", "total_chapters", "adult_off"}]}`. `adult_off`: an 18+ series on a list with 18+ switched off. |
| `PUT` | `/api/series/{id}/lists/{site}` | `{"remote_id": 105398}` picks the entry for the series; `{"remote_id": null}`: it isn't on that site. |

18+ series, chapters, tags and related series are left out for accounts that don't see 18+ (not allowed, their own choice, or the server default).

**Admins**

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/users` | Accounts with `you`, `chapters_read`, `last_read_at`, `devices`. |
| `POST` | `/api/users` | `{"username", "password", "role": "reader", "allow_adult": false}` (`201`). |
| `PUT` | `/api/users/{id}` | Any of `username`, `password` (signs their devices out), `role`, `allow_adult`. There is always an admin. |
| `POST` | `/api/users/{id}/logout` | Signs the account out everywhere. |
| `DELETE` | `/api/users/{id}` | Removes the account with its progress and library (not yourself, not the last admin). |
| `GET`, `PUT` | `/api/settings` | `scraper_url`, `scraper_api_key` (write only: answers say `scraper_api_key_set` and the last 4 characters), `show_adult_default`, `last_import`, `public_url`, `anilist_client_id`, `anilist_client_secret`, `mal_client_id`, `mal_client_secret` (secrets write only). Answers have `lists.{site}`: `client_id`, `client_secret_set`, `ready`, `redirect_url`. |
| `POST` | `/api/settings/test` | Checks the connection: ManhuaScraper's version and how many series it has. |
| `POST` | `/api/settings/import` | Imports ManhuaScraper 2.x's accounts, progress and libraries from `/api/content/reader-export`. Accounts are matched by name (an existing one is kept as it is), newer progress wins, nothing is duplicated. |

Anything outside `/api` is the web app (`dist/`), with `/healthz` for the container and `/config.json` telling the web app to use the address it came from.
