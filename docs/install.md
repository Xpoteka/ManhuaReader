# Installation

ManhuaReader has two parts:

- **The ManhuaReader server** (Docker image `ghcr.io/xpoteka/manhuareader`). It keeps the accounts, sign-ins, reading progress, everyone's library and 18+ choices in its own database, and serves the web app. It reads series, chapters and pages from ManhuaScraper with ManhuaScraper's API key.
- **The apps**: the web app (served by the server), Android and iOS. They only talk to the ManhuaReader server, never to ManhuaScraper.

It needs **ManhuaScraper 3.0.0 or later** (it has the read-only content API), reachable from the ManhuaReader server. ManhuaScraper itself only indexes and downloads; it has no reader accounts.

## Server and web app (Docker)

The image listens on port 8080 inside the container and keeps its database in `/data` (mount a volume there, or everything is lost with the container).

```bash
docker run -d --name manhuareader -p 8788:8080 \
  -v /path/to/manhuareader:/data \
  -e MANHUASCRAPER_URL=http://10.10.10.47:8787 \
  -e MANHUASCRAPER_API_KEY=<ManhuaScraper › Settings › Security › API key> \
  ghcr.io/xpoteka/manhuareader:stable
```

| Variable | What |
| --- | --- |
| `MANHUASCRAPER_URL` | ManhuaScraper's address, as the container reaches it (not `localhost`). |
| `MANHUASCRAPER_API_KEY` | ManhuaScraper's API key. |
| `PORT` | 8080. |

Both ManhuaScraper settings can also be set (and changed later) by an admin in the app: **Settings › ManhuaScraper**. What is saved there wins over the variables.

Open `http://<host>:8788`.

### TrueNAS SCALE

1. Create a dataset for the database, for example `HDDs/Applications/manhuareader` (the YAML mounts `/mnt/HDDs/Applications/manhuareader`). The app runs as user 568 (`apps`), which must be able to write there.
2. **Apps › Discover Apps › ⋮ › Install via YAML**, name it `manhuareader`, and paste [deploy/truenas-compose.yaml](../deploy/truenas-compose.yaml). Put ManhuaScraper's API key in `MANHUASCRAPER_API_KEY` (or leave it empty and set it in the app).

With the `:stable` tag TrueNAS shows **Update available** for each release.

### Tags

| Tag | What |
| --- | --- |
| `stable` | The newest release (recommended). |
| `X.Y.Z`, `X.Y` | A release. |
| `latest` | The newest build of `main`. |

### HTTPS

Put the ManhuaReader server behind your reverse proxy like any web app. ManhuaScraper doesn't need to be reachable from outside: only the ManhuaReader server talks to it.

## First start

- **Updating from ManhuaScraper 2.x** (where readers signed in to ManhuaScraper): on its first start, the server imports the accounts, reading progress and libraries that ManhuaScraper kept. Everyone signs in with the user name and password they had. An admin can import again from **Settings › ManhuaScraper › Import** (nothing is duplicated).
- **New install**: the sign-in screen asks to **Create the first account**. It is an admin, who adds the others in **Settings › Users** and connects ManhuaScraper in **Settings › ManhuaScraper**.

## Android

Download `ManhuaReader-X.Y.Z.apk` from the [latest release](https://github.com/Xpoteka/ManhuaReader/releases/latest) on the phone and open it. Android asks once to allow installing apps from your browser or file manager. Install newer releases the same way, over the old one. See [Android](android.md).

## iPhone and iPad

Through TestFlight: install the TestFlight app, then open the invitation. Setup for the owner is in [iOS and TestFlight](ios-testflight.md).

## Signing in

1. In the apps, enter the ManhuaReader server's address (`http://10.10.10.47:8788`, not ManhuaScraper's). `http://` is added when left out. The web app skips this: it uses the server it was opened from.
2. Enter your ManhuaReader user name and password.

The device keeps its own sign-in for a year (the password isn't stored). Changing your password, or an admin signing you out, ends it.
