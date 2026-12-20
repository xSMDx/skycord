/**
 * What the Share button's tooltip says (spec, Part 3A "Privacy line").
 *
 * Sharing starts from one button and the OS picker, so there is no options
 * panel to explain this in. In a voice channel, a still of your screen is kept
 * for the people who can see the channel (the hover card), so the button says
 * so. A DM or group call shows nobody outside it anything, so it keeps the
 * plain words.
 */
export const shareTip = (kind: 'dm' | 'group' | 'channel' | null | undefined, sharing: boolean): string =>
  sharing ? 'Stop sharing'
  : kind === 'channel' ? 'Share your screen · people who can see this channel see a small preview'
  : 'Share your screen'
