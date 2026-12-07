# On the internet

ManhuaReader can be used away from home. Since 1.5.0 the server is built for it: picture links carry short-lived picture tokens instead of the sign-in, wrong passwords are counted per visitor and per account behind a proxy, admin pages from the internet need two-step sign-in, and every answer carries security headers and `noindex`.

What stays yours to do is below. ManhuaScraper, the TrueNAS web UI, SSH and SMB never go on the internet: only ManhuaReader does.

## 1. Put a tunnel or proxy in front

**Cloudflare Tunnel** (recommended when the domain is on Cloudflare): no router port is opened and your home address stays hidden.

1. Cloudflare Zero Trust › **Networks › Tunnels › Create a tunnel** (cloudflared). Copy the token.
2. Add the `cloudflared` service from [deploy/truenas-compose.yaml](../deploy/truenas-compose.yaml) (commented out there) with that token, or install cloudflared as its own TrueNAS app.
3. In the tunnel, add **one** public hostname, for example `read.example.com`, with the service `http://10.10.10.47:8788`. Nothing else.
4. In the Cloudflare dashboard for the domain: **SSL/TLS › Edge Certificates**: Always Use HTTPS on, HSTS on.
5. Optional: **Security › WAF › Rate limiting rules**: one rule for `/api/login` and `/api/setup` (for example 20 requests a minute per address).

Cloudflare's CDN terms for the free plan forbid serving "a disproportionate percentage of pictures". A reader for a few people is unlikely to be noticed, but if Cloudflare limits the site, use a reverse proxy instead.

**Reverse proxy** (Caddy, nginx, Traefik...): forward port 443 on the router to the proxy, never port 8788 itself. The proxy must add `X-Forwarded-For` (all of them do by default). Caddy, as an example:

```
read.example.com {
  reverse_proxy 10.10.10.47:8788
}
```

**Only for you and a few people?** [Tailscale](https://tailscale.com) puts nothing on the internet at all: everyone installs the Tailscale app and uses the NAS's Tailscale address. ManhuaReader treats Tailscale addresses as the home network.

## 2. Set up ManhuaReader

1. **Settings › Admin › Security › Public address**: the https address, like `https://read.example.com`. AniList and MyAnimeList send readers back to it; without it, linking a list from the internet is refused.
2. **Settings › Account › Two-step sign-in**: turn it on for every admin account (any authenticator app). Keep the recovery codes. From the internet, admin pages only work on a device signed in with a code. If you never want admin pages away from home: **Settings › Admin › Security › Admin pages from the internet › Home network only**.
3. **AniList and MyAnimeList**: register the new address on each site (`https://read.example.com/api/lists/anilist/callback` and `.../mal/callback`), and in **Settings › Admin › List sites** clear the redirect address or set it to the same. See [AniList and MyAnimeList](lists.md).
4. **Settings › Admin › Library folders › 18+ check**: series shown to accounts without 18+ that might be 18+ (not matched on any site, or with mature genres or tags). Mark them before you give out accounts.
5. **Phones**: change the server address in the app to the https address and sign in again. It works at home too.

## 3. How it behaves

- **Home network or internet.** A request counts as the home network only when it comes straight from a private address (10.x, 192.168.x, 172.16-31.x, Tailscale) with no proxy headers. Anything through the tunnel or proxy is the internet, even when you are at home and use the public address.
- **First account**: only from the home network, or with the setup code printed in the server log.
- **Wrong passwords**: 10 in 15 minutes from one address blocks that address for 15 minutes. After 5 for one account, from anywhere, each try waits longer (1 second, 2, 4... at most a minute). There is never a hard lock, so a stranger can't lock you out.
- **Sign-ins** last a year while used; a device unused for 90 days is signed out. Everyone sees their devices in **Settings › Account** and can sign any of them out.
- **Picture links** (covers, pages) carry a picture token that only opens pictures, lasts two days and ends when that device signs out. The sign-in itself is never in a picture link, except for apps older than 1.5.0 on the home network.
- **Security log**: **Settings › Admin › Security** lists sign-ins, wrong passwords (with the address) and admin changes for 180 days.
- **Download webhook** (`/api/library/changed`): home network only.
- **Search engines**: every page says `noindex`, and `robots.txt` turns them away.

## 4. The NAS

- The image runs read-only, without Linux capabilities and with memory and process limits ([deploy/truenas-compose.yaml](../deploy/truenas-compose.yaml)). Keep the library mounted read-only.
- Strong, different passwords on the TrueNAS UI (with two-factor), ManhuaScraper and every admin account.
- **Backups**: `reader.db` holds password hashes, AniList and MyAnimeList sign-ins, the list-site client secrets and the ManhuaScraper key. Snapshot its dataset daily and keep an encrypted copy elsewhere. Restore it once to see that it works.
- A separate network (VLAN) for apps on the internet keeps a broken-into app away from the rest of the NAS. Worth it if you have the router for it.

## 5. Who you let in

Accounts are made by admins only; there is no sign-up and no share link. Keep it that way, and keep the address to yourself. Hosting downloaded series for people outside your family and closest friends is where private use ends in most countries.
