# Installation

ManhuaReader has two parts:

- **The ManhuaReader server** (Docker image `ghcr.io/xpoteka/manhuareader`). It reads the library folder itself (a folder per series, with CBZ/ZIP files or folders of pictures; since 1.6.0 also books and audiobooks), looks up covers and details on AniList, MangaUpdates and MangaDex, keeps the accounts, sign-ins, reading progress, everyone's library and 18+ choices in its own database, and serves the web app.
- **The apps**: the web app (served by the server), Android and iOS. They only talk to the ManhuaReader server.

ManhuaReader works on its own. **ManhuaScraper is optional**: it downloads into the library folder (and writes a `manhua.json` per series that makes matching sure and keeps chapter names), and when connected it adds requests for new series and "next chapter" dates. ManhuaReader never needs it to read. Any other tool that puts CBZ files in folders works too.

## Server and web app (Docker)

The image listens on port 8080 inside the container, keeps its database and artwork in `/data` (mount a volume there, or everything is lost with the container), and reads the library from `/library`.

```bash
docker run -d --name manhuareader -p 8788:8080 \
  -v /path/to/manhuareader:/data \
  -v /path/to/manga:/library:ro \
  -v /path/to/books:/books:ro \
  -e MANHUAREADER_BOOKS=/books \
  ghcr.io/xpoteka/manhuareader:stable
```

| Variable | What |
| --- | --- |
| `MANHUAREADER_LIBRARY` | Library folders inside the container, separated by `:` (default `/library`). Added on the first start; admins add or remove folders in **Settings › Library**. |
| `MANHUAREADER_BOOKS` | Book and audiobook folders inside the container, separated by `:` (1.6.0), like `/books:/audiobooks`. Added on the first start; admins add more in **Settings › Admin › Library folders** (kind **Books and audiobooks**). |
| `CHAPTARR_URL`, `CHAPTARR_API_KEY` | Optional (1.6.0). Chaptarr's address and API key: book details, covers and the books it expects on the Calendar. Better set in **Settings › Admin › Chaptarr**; what is saved there wins. |
| `MANHUAREADER_METADATA` | `off`: never look anything up on AniList, MangaUpdates or MangaDex. Also a switch in **Settings › Library**. |
| `MANHUAREADER_LIBRARY_ROOTS` | Folders admins may add libraries in, separated by `:` (`/library` in the image), besides every folder mounted into the container (1.22.0). Empty: any folder. |
| `MANHUASCRAPER_URL` | Optional. ManhuaScraper's address, as the container reaches it (not `localhost`). |
| `MANHUASCRAPER_API_KEY` | Optional. ManhuaScraper's API key. |
| `PORT` | 8080 (the health check follows it). |
| `MANHUAREADER_SHRUNK_MAX_MB` | How much disk the smaller copies of covers and pages in `/data/shrunk` may take, in MB (default 4096, 1.34.0); the least used go first. |
| `MANHUAREADER_HOME_NETWORKS`, `MANHUAREADER_TRUSTED_PROXIES` | Which addresses are the home network, and whose `X-Forwarded-For` counts (1.34.0). The defaults (`private`; `private,cloudflare`) suit most setups; read [On the internet](internet.md#home-network-and-proxies) before the server can be reached from outside some other way than a tunnel or reverse proxy. |

Both ManhuaScraper settings can also be set (and changed later) by an admin in the app: **Settings › ManhuaScraper**. What is saved there wins over the variables.

Read-only access to the library is enough: ManhuaReader never writes there. The folders are read again every 15 minutes (only changed series folders are opened). For new chapters at once, paste the address and secret from **Settings › Library › New chapters at once** into ManhuaScraper's **Settings › Reader apps**. For new books at once, add a **Webhook** in Chaptarr's **Settings › Connect** with the same address, any user name, and the secret as the password.

Open `http://<host>:8788`.

[docker-compose.yml](../docker-compose.yml) runs the same with the container read-only, without Linux capabilities and with memory and process limits (1.34.0). The bind-mounted `./data` must be writable by the image's user (`node`, uid 1000) or by the `user:` you give it. On a stop the server lets requests under way finish for up to 10 seconds.

### TrueNAS SCALE

1. Create a dataset for the database, for example `HDDs/Applications/manhuareader` (the YAML mounts `/mnt/HDDs/Applications/manhuareader`). The app runs as user 568 (`apps`), which must be able to write there, and to read the library (`/mnt/HDDs/Media/manga` in the YAML) and the book folders (`/mnt/HDDs/Media/books` and `/mnt/HDDs/Media/audiobooks`; Chaptarr also runs as 568).
2. **Apps › Discover Apps › ⋮ › Install via YAML**, name it `manhuareader`, and paste [deploy/truenas-compose.yaml](../deploy/truenas-compose.yaml). ManhuaScraper's API key in `MANHUASCRAPER_API_KEY` is optional (it can also be set in the app).

With the `:stable` tag TrueNAS shows **Update available** for each release.

### Tags

| Tag | What |
| --- | --- |
| `stable` | The newest release (recommended). |
| `X.Y.Z`, `X.Y` | A release. |
| `latest` | The newest build of `main`. |

### HTTPS and the internet

See [On the internet](internet.md): a Cloudflare Tunnel or a reverse proxy with https in front, the public address, two-step sign-in for admins. ManhuaScraper doesn't need to be reachable from outside: only the ManhuaReader server talks to it.

## First start

- **New install**: the sign-in screen asks to **Create the first account**. It is an admin, who adds the others in **Settings › Users**. Do this from the home network; from anywhere else it also asks for the setup code printed in the server's log (TrueNAS: **Apps › manhuareader › Logs**). The library shows up while the first scan runs; covers and details follow, a few series a minute.
- **Updating from 0.9 or earlier** (when the library came from ManhuaScraper's content API): update ManhuaScraper to 4.0.0 first, so every series folder has its `manhua.json`, then ManhuaReader. The first start keeps a copy of the old database (`reader.db.pre-1.0`), and series and chapters keep the ids they had, so reading progress, My library, ratings and chapters saved on phones stay where they were. Series that were never in a folder keep their progress in the database until they show up.

## Android

Download `ManhuaReader-X.Y.Z.apk` from the [latest release](https://github.com/Xpoteka/ManhuaReader/releases/latest) on the phone and open it. Android asks once to allow installing apps from your browser or file manager. Install newer releases the same way, over the old one. See [Android](android.md).

## iPhone and iPad

Through TestFlight: install the TestFlight app, then open the invitation. Setup for the owner is in [iOS and TestFlight](ios-testflight.md).

## Signing in

1. In the apps, enter the ManhuaReader server's address (`http://10.10.10.47:8788`, not ManhuaScraper's). `http://` is added when left out. The web app skips this: it uses the server it was opened from.
2. Enter your ManhuaReader user name and password.

The device keeps its own sign-in for a year (the password isn't stored). Changing your password, or an admin signing you out, ends it.

## More libraries (1.22.0)

**Settings › Library › Add a library** lists the folders mounted into the container and lets you open them and add one (or a folder inside one) as a manhua or a book library. A container only sees what is mounted, so a new disk folder needs a volume first: add a line like `- /mnt/HDDs/Media/manga-latest:/manga-latest:ro` under `volumes` in ManhuaReader's YAML, restart the app, and `/manga-latest` shows up in the list. Mounted folders can be added without changing `MANHUAREADER_LIBRARY_ROOTS`. The data folder and the system's own folders are never offered.
