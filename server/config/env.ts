import dotenv from 'dotenv'
import { durationMs } from '../utils/duration'
import { maxBytesFromEnv } from '../utils/attachmentLimits'
import { previewsFromEnv } from '../previews/config'
dotenv.config()

const req = (key: string): string => {
  const v = process.env[key]
  if (!v) throw new Error(`Missing required env variable: ${key}`)
  return v
}
const opt = (key: string, fallback: string): string => process.env[key] ?? fallback

/**
 * How long a login lasts since the device was last used. Refresh renews it,
 * at most daily (services/sessions.ts), so this is an idle limit, not a
 * lifetime. The cookie, the token and the device row all take it from here,
 * so they cannot disagree about when a login ends.
 */
const REFRESH_TTL_MS = durationMs(opt('JWT_REFRESH_EXPIRES_IN', '90d'), 90 * 24 * 60 * 60 * 1000)

export const config = {
  port:    parseInt(opt('PORT', '3001'), 10),
  nodeEnv: opt('NODE_ENV', 'development'),
  isProd:  opt('NODE_ENV', 'development') === 'production',
  /** The release this build is. Baked into the image; 'dev' anywhere else. Reported by /health. */
  version: opt('SKYCORD_VERSION', 'dev'),
  /**
   * Where the built client lives when this process serves it, as it does in the
   * container. Empty means the API only, which is what a deployment with a web
   * server in front of it wants.
   */
  clientDir: opt('CLIENT_DIR', ''),
  mongo: {
    uri: req('MONGO_URI'),
  },
  jwt: {
    accessSecret:     req('JWT_ACCESS_SECRET'),
    refreshSecret:    req('JWT_REFRESH_SECRET'),
    accessExpiresIn:  opt('JWT_ACCESS_EXPIRES_IN',  '15m'),
    refreshTtlMs:     REFRESH_TTL_MS,
  },
  cookie: {
    domain: opt('COOKIE_DOMAIN', 'localhost'),
    maxAge: REFRESH_TTL_MS,
  },
  cors: {
    clientOrigin: opt('CLIENT_ORIGIN', 'http://localhost:5173'),
  },
  /**
   * The music service, when the host runs it. Absent is the normal case:
   * leave it unset and the feature is simply off, with no error anywhere.
   */
  music: {
    url:    opt('MUSIC_SERVICE_URL', ''),
    secret: opt('MUSIC_INTERNAL_SECRET', ''),
    timeoutMs: parseInt(opt('MUSIC_TIMEOUT_MS', '5000'), 10),
    /** Whether Autoplay may ask ListenBrainz and MusicBrainz which singers go together. Off, it only plays more by the same one. */
    autoplayLookup: opt('MUSIC_AUTOPLAY_LOOKUP', 'on').trim().toLowerCase() !== 'off',
    /** Optional: ListenBrainz answers without one today, and may ask for it one day. */
    listenBrainzToken: opt('LISTENBRAINZ_TOKEN', ''),
  },
  livekit: {
    url:       opt('LIVEKIT_URL', ''),
    /** How this server reaches its OWN LiveKit's admin API — inside the stack,
     *  http://livekit:7880. Without it the public URL is used, which leaves the
     *  machine and comes back, and fails behind a router with no NAT loopback. */
    adminUrl:  opt('LIVEKIT_ADMIN_URL', ''),
    apiKey:    opt('LIVEKIT_API_KEY', ''),
    apiSecret: opt('LIVEKIT_API_SECRET', ''),
    /** Instance-wide voice servers, offered to every guild on this build. See
     *  server/config/instanceVoice.ts. A missing file means none, which is the
     *  normal case for a deployment using only the three variables above. */
    serversFile: opt('VOICE_SERVERS_FILE', 'voice-servers.json'),
  },
  /** Chat attachments. Mutable so tests can lower the cap; nothing else writes it. */
  attachments: {
    maxBytes: maxBytesFromEnv(process.env),
  },

  /** Link previews. Mutable so tests can change it, like attachments. */
  previews: previewsFromEnv(process.env),

  /**
   * Hosts an avatar, banner or sticker may be linked FROM.
   *
   * Empty (the default) means any https host, which preserves today's
   * behaviour — and leaves the tracking-pixel problem open: an avatar pointing
   * at a server its owner controls collects the IP and User-Agent of everyone
   * who views that profile. Set this to your GIF provider's CDN to close it.
   * Comma-separated; a bare domain also matches its subdomains.
   */
  media: {
    imageHosts: opt('IMAGE_HOSTS', '')
      .split(',').map(h => h.trim().toLowerCase()).filter(Boolean),
  },

  /**
   * Trust Cloudflare's `CF-Connecting-IP` header for the client address shown
   * on the devices screen.
   *
   * ON by default in production because `trust proxy: 1` resolves to the
   * Cloudflare edge, not the user — every session would show a datacentre.
   * Turn it OFF if the origin is reachable without going through Cloudflare:
   * the header is then attacker-controlled and anyone can write whatever
   * address they like into their own session row.
   */
  trustCloudflareIp: opt('TRUST_CF_IP', opt('NODE_ENV', 'development') === 'production' ? 'true' : 'false') === 'true',

  geoip: {
    /** GEOIP=off skips loading the ~8MB database entirely. */
    enabled: opt('GEOIP', 'on') !== 'off',
    /** Override with your own .mmdb; empty means the bundled DB-IP Lite file. */
    dbPath: opt('GEOIP_DB', ''),
  },

  email: {
    resendApiKey: opt('RESEND_API_KEY', ''),
    /** Must be an address on a domain verified in Resend, or every send is
     *  rejected. `Skycord <noreply@yourdomain>` is a valid value. */
    from:         opt('EMAIL_FROM', ''),
    /** Where the reset link points. Separate from CLIENT_ORIGIN only because
     *  a self-hoster may serve the app somewhere other than the API's CORS
     *  origin; defaults to it, which is right for a normal setup. */
    appUrl:       opt('APP_URL', opt('CLIENT_ORIGIN', 'http://localhost:5173')),
  },
} as const

/**
 * Refuse to boot a public instance in development mode.
 *
 * `isProd` is not a logging switch — `secure` and `sameSite` on both auth
 * cookies are derived from it (utils/cookie.ts). Running a reachable server
 * with NODE_ENV unset or "development" serves session cookies with no `Secure`
 * flag and `SameSite=Lax`: readable by anything on the network path, and
 * attached to cross-site requests.
 *
 * The default is "development" so that `git clone && npm run dev` still works
 * with no .env at all, and that is exactly what makes it dangerous the moment
 * someone deploys — the failure is silent and looks like a working install.
 * So it is only tolerated while every origin is loopback.
 *
 * Deliberately a throw, not a warning. A warning scrolls past in a pm2 log
 * nobody reads, and the instance keeps serving insecure cookies for months.
 */
const isLoopback = (value: string): boolean => {
  const host = value.includes('://') ? (() => { try { return new URL(value).hostname } catch { return value } })() : value
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0' || host === ''
}

if (!config.isProd) {
  const exposed = [
    ['CLIENT_ORIGIN', config.cors.clientOrigin],
    ['COOKIE_DOMAIN', config.cookie.domain],
  ].filter(([, v]) => !isLoopback(String(v)))

  if (exposed.length) {
    throw new Error(
      `Refusing to start: NODE_ENV is "${config.nodeEnv}" but this instance is reachable ` +
      `beyond localhost (${exposed.map(([k, v]) => `${k}=${v}`).join(', ')}).\n` +
      `Auth cookies would be sent without the Secure flag and with SameSite=Lax.\n` +
      `Set NODE_ENV=production in your .env — see .env.example.`
    )
  }
}
