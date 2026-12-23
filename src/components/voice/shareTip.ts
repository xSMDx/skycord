/**
 * What the Share button's tooltip says (spec, Part 3A "Privacy line").
 *
 * Sharing starts from one button and the OS picker, so there is no options
 * panel to explain this in. In a voice channel, a still of your screen is kept
 * for the people who can see the channel (the hover card), so the button says
 * so. A DM or group call shows nobody outside it anything, so it keeps the
 * plain words. So does a voice channel when you have turned "Let others see a
 * preview of my screen" off: there is no preview to warn about.
 */
export const shareTip = (
  kind: 'dm' | 'group' | 'channel' | null | undefined, sharing: boolean, previewOn = true,
): string =>
  sharing ? 'Stop sharing'
  : kind === 'channel' && previewOn ? 'Share your screen · people who can see this channel see a small preview'
  : 'Share your screen'
