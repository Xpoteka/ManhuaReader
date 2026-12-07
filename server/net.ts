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
 */
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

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

/** The request passed through a proxy or tunnel. */
export function viaProxy(req: IncomingMessage): boolean {
  return PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
}

function header(req: IncomingMessage, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v.join(',') : (v ?? '')).trim();
}

export type Origin = {
  /** The reader's address: from the proxy's headers when a proxy on the home network forwarded it. */
  ip: string;
  /** Came straight from the home network (no proxy in between). */
  home: boolean;
  /** Came through a proxy that says the reader used https. */
  https: boolean;
};

export function originOf(req: IncomingMessage): Origin {
  const socket = normalizeIp(req.socket.remoteAddress ?? '');
  const proxied = viaProxy(req);
  const local = isPrivateIp(socket);
  let ip = socket;
  if (local && proxied) {
    // The proxy appends the address it saw as the last X-Forwarded-For entry; earlier entries are the visitor's own words.
    const xff = header(req, 'x-forwarded-for')
      .split(',')
      .map((s) => normalizeIp(s))
      .filter(Boolean);
    const forwarded = xff[xff.length - 1] || normalizeIp(header(req, 'cf-connecting-ip')) || normalizeIp(header(req, 'x-real-ip'));
    if (forwarded && isIP(forwarded)) ip = forwarded;
  }
  const proto = header(req, 'x-forwarded-proto').split(',').pop()?.trim().toLowerCase();
  return { ip: ip || 'unknown', home: local && !proxied, https: proxied && proto === 'https' };
}
