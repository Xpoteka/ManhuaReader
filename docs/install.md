# Installation

ManhuaReader needs **ManhuaScraper 2.1.0 or later**, reachable from your devices (for example `http://10.10.10.47:8787` on your home network). Every app signs in with your ManhuaScraper user name and password.

## Web app (Docker)

The image serves the web app on port 8080 inside the container. `MANHUASCRAPER_URL` is the ManhuaScraper address the sign-in screen suggests (as your browser reaches it).

```bash
docker run -d --name manhuareader -p 8788:8080 \
  -e MANHUASCRAPER_URL=http://10.10.10.47:8787 \
  ghcr.io/xpoteka/manhuareader:stable
```

Open `http://<host>:8788` and sign in.

### TrueNAS SCALE

**Apps › Discover Apps › ⋮ › Install via YAML**, name it `manhuareader`, and paste [deploy/truenas-compose.yaml](../deploy/truenas-compose.yaml) (change `MANHUASCRAPER_URL` if ManhuaScraper runs elsewhere). With the `:stable` tag TrueNAS shows **Update available** for each release.

### Tags

| Tag | What |
| --- | --- |
| `stable` | The newest release (recommended). |
| `X.Y.Z`, `X.Y` | A release. |
| `latest` | The newest build of `main`. |

### HTTPS

When the web app is served over HTTPS (behind a reverse proxy), ManhuaScraper must be reachable over HTTPS too, because browsers block `http://` requests from `https://` pages. Put both behind the same proxy. The native apps don't have this limit.

## Android

Download `ManhuaReader-X.Y.Z.apk` from the [latest release](https://github.com/Xpoteka/ManhuaReader/releases/latest) on the phone and open it. Android asks once to allow installing apps from your browser or file manager. Install newer releases the same way, over the old one. See [Android](android.md).

## iPhone and iPad

Through TestFlight: install the TestFlight app, then open the invitation. Setup for the owner is in [iOS and TestFlight](ios-testflight.md).

## Signing in

1. Enter the ManhuaScraper address (`http://10.10.10.47:8787`). `http://` is added when left out.
2. Enter your ManhuaScraper user name and password, or tap **Use the API key instead** and paste the key from **ManhuaScraper › Settings › Security** (needed when ManhuaScraper runs with `MANHUASCRAPER_AUTH=external`).

The device keeps its own token (the password isn't stored). Changing the password or **Log out everywhere** in ManhuaScraper signs every device out.
