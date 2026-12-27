/**
 * The host's three settings for link previews. Pure, so it can be read by
 * config/env.ts and tested without a server.
 *
 * A value that cannot be read never makes the server do more than the host
 * meant: a typo in the switch means off.
 */
export type PreviewMode = 'on' | 'known' | 'off'

const DEFAULT_MB = 512
const MB = 1024 * 1024

export const previewsFromEnv = (
  env: NodeJS.ProcessEnv,
): { mode: PreviewMode; steamCountry: string; storageBytes: number } => {
  const asked = (env.LINK_PREVIEWS ?? '').trim().toLowerCase()
  const mode: PreviewMode = asked === '' || asked === 'on' ? 'on' : asked === 'known' ? 'known' : 'off'

  const country = (env.LINK_PREVIEWS_STEAM_COUNTRY ?? '').trim().toLowerCase()

  const storage = (env.LINK_PREVIEWS_STORAGE_MB ?? '').trim()
  const mb = /^\d+$/.test(storage) ? Number(storage) : 0

  return {
    mode,
    steamCountry: /^[a-z]{2}$/.test(country) ? country : 'us',
    storageBytes: (mb >= 1 && Number.isSafeInteger(mb * MB) ? mb : DEFAULT_MB) * MB,
  }
}
