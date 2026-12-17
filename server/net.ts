/**
 * Where a request comes from: the reader's address (behind a tunnel or reverse proxy too) and whether
 * it reached the server straight from the home network.
 *
 * "Home" means: the connection itself comes from a private address (10.x, 192.168.x, 172.16-31.x,
 * loopback, link-local, Tailscale's 100.64/10, IPv6 ULA) and carries no proxy headers. Anything that
 * came through a tunnel or proxy (Cloudflare Tunnel, Caddy, nginx...) carries X-Forwarded-For or
 * CF-Connecting-IP and counts as the internet, even when the proxy itself runs on the NAS. A visitor
 * can add such headers but never remove the ones a proxy adds, so they can only make a request look
 * less trusted, never more.
 *
 * Two settings (1.34.0, environment variables, see docs/internet.md):
 *
 *   MANHUAREADER_HOME_NETWORKS     which connections count as the home network: "private" (the default:
 *                                  every private address), a list of addresses and ranges
 *                                  ("192.168.1.0/24, fd00::/8"), or "none". Narrow it when the internet
 *                                  can reach the server through something that hides the visitor's
 *                                  address (Docker's userland proxy makes every visitor 172.17.0.1).
 *   MANHUAREADER_TRUSTED_PROXIES   whose X-Forwarded-For entries are believed: "private,cloudflare" (the
 *                                  default), or a list of addresses, ranges and those two words. The
 *                                  reader's address is the right-most entry that isn't a trusted proxy,
 *                                  so a reverse proxy behind Cloudflare counts the visitor, not
 *                                  Cloudflare's shared edge address.
 */
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

/** Cloudflare's addresses (https://www.cloudflare.com/ips/): its edge forwards the visitor's address. */
export const CLOUDFLARE_RANGES = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'cf-ray'];

/** "::ffff:10.0.0.5" -> "10.0.0.5"; brackets and zone ids off. */
export function normalizeIp(ip: string): string {
  let s = ip.trim().replace(/^\[|\]$/g, '');
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  return (mapped ? mapped[1] : s).toLowerCase();
}

function v4(ip: string): number[] | null {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : null;
}

/** Private, loopback, link-local or CGNAT/Tailscale addresses. */
export function isPrivateIp(raw: string): boolean {
  const ip = normalizeIp(raw);
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b] = v4(ip)!;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (kind === 6) {
    if (ip === '::1') return true;
    const first = parseInt(ip.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 /* fc00::/7 */ || (first & 0xffc0) === 0xfe80 /* fe80::/10 */;
  }
  return false;
}

/** An address range: IPv4 or IPv6, as a number and the bits that count. */
type Range = { v6: boolean; base: bigint; bits: number };

function toBig(ip: string): { v6: boolean; n: bigint } | null {
  const a = normalizeIp(ip);
  const kind = isIP(a);
  if (kind === 4) {
    const p = v4(a)!;
    return { v6: false, n: BigInt(((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) };
  }
  if (kind !== 6) return null;
  // an IPv4 tail ("64:ff9b::1.2.3.4") as its two groups
  const text = a.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_m, p, q, r, t) => `${((+p << 8) | +q).toString(16)}:${((+r << 8) | +t).toString(16)}`);
  const halves = text.split('::');
  const left = halves[0].split(':').filter(Boolean);
  const right = halves.length > 1 ? halves[1].split(':').filter(Boolean) : [];
  const groups = halves.length > 1 ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  if (groups.length !== 8) return null;
  return { v6: true, n: groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g, 16)), 0n) };
}

/** "10.0.0.0/8", "fd00::/8" or one address; null when it isn't one. */
export function parseRange(text: string): Range | null {
  const [addr, len] = text.trim().split('/');
  const ip = toBig(addr ?? '');
  if (!ip) return null;
  const max = ip.v6 ? 128 : 32;
  const bits = len === undefined ? max : Number(len);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) return null;
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(max - bits);
  return { v6: ip.v6, base: ip.n & mask, bits };
}

function inRange(ip: string, r: Range): boolean {
  const a = toBig(ip);
  if (!a || a.v6 !== r.v6) return false;
  const max = r.v6 ? 128 : 32;
  const mask = r.bits === 0 ? 0n : ((1n << BigInt(r.bits)) - 1n) << BigInt(max - r.bits);
  return (a.n & mask) === r.base;
}

/** A list of addresses as an environment variable gives it: ranges and the words private, cloudflare, none. */
export type AddressList = { private: boolean; ranges: Range[] };

export function parseAddressList(text: string | undefined, fallback: string): AddressList {
  const out: AddressList = { private: false, ranges: [] };
  const words = (text?.trim() ? text : fallback).split(/[\s,]+/).filter(Boolean);
  for (const w of words) {
    const word = w.toLowerCase();
    if (word === 'none' || word === 'off') continue;
    if (word === 'private') out.private = true;
    else if (word === 'cloudflare') out.ranges.push(...CLOUDFLARE_RANGES.map((x) => parseRange(x)!));
    else {
      const r = parseRange(w);
      if (r) out.ranges.push(r);
      else console.error(`ManhuaReader: "${w}" isn't an address or range; left out`);
    }
  }
  return out;
}

export function listHas(list: AddressList, ip: string): boolean {
  return (list.private && isPrivateIp(ip)) || list.ranges.some((r) => inRange(ip, r));
}

/** Where requests may come from: the home network, and the proxies whose X-Forwarded-For counts. */
export type NetworkConfig = { home: AddressList; trusted: AddressList };

export function networkConfig(env: Record<string, string | undefined> = process.env): NetworkConfig {
  return {
    home: parseAddressList(env.MANHUAREADER_HOME_NETWORKS, 'private'),
    trusted: parseAddressList(env.MANHUAREADER_TRUSTED_PROXIES, 'private,cloudflare'),
  };
}

let config: NetworkConfig = networkConfig();

/** Replaces the settings read from the environment at start (tests). */
export function setNetworkConfig(c: NetworkConfig): void {
  config = c;
}

/** The request passed through a proxy or tunnel. */
export function viaProxy(req: IncomingMessage): boolean {
  return PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
}

function header(req: IncomingMessage, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v.join(',') : (v ?? '')).trim();
}

export type Origin = {
  /** The reader's address: from the proxy's headers when a trusted proxy forwarded it. */
  ip: string;
  /** Came straight from the home network (no proxy in between). */
  home: boolean;
  /** Came through a proxy that says the reader used https. */
  https: boolean;
};

export function originOf(req: IncomingMessage, c: NetworkConfig = config): Origin {
  const socket = normalizeIp(req.socket.remoteAddress ?? '');
  const proxied = viaProxy(req);
  let ip = socket;
  if (proxied && listHas(c.trusted, socket)) {
    // Each proxy appends the address it saw; entries further left are only what the hop before said.
    // Walk from the right past the proxies we trust: the first one that isn't one is the reader.
    const xff = header(req, 'x-forwarded-for')
      .split(',')
      .map((s) => normalizeIp(s))
      .filter((s) => isIP(s));
    let forwarded = '';
    for (let i = xff.length - 1; i >= 0; i--) {
      forwarded = xff[i];
      if (!listHas(c.trusted, xff[i])) break;
    }
    // a tunnel (cloudflared) that only says it in its own header
    if (!forwarded) forwarded = [header(req, 'cf-connecting-ip'), header(req, 'x-real-ip')].map((s) => normalizeIp(s)).find((s) => isIP(s)) ?? '';
    if (forwarded) ip = forwarded;
  }
  const proto = header(req, 'x-forwarded-proto').split(',').pop()?.trim().toLowerCase();
  return { ip: ip || 'unknown', home: listHas(c.home, socket) && !proxied, https: proxied && proto === 'https' };
}
