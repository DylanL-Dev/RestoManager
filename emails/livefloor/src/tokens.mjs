// LF-EMAIL-DESIGN-01 — design tokens of the LiveFloor email library.
// Palette taken from the LiveFloor showcase (#379/#396): deep green, emerald, mint, white.
export const color = Object.freeze({
  deep: '#0b2a23',      // header, dark-mode card
  forest: '#103f35',    // headings
  ink: '#183f33',       // body text
  muted: '#4a6359',     // secondary text on white
  emerald: '#087f5b',   // buttons, links, icons
  emeraldDark: '#066247', // button border / hover-less fallback
  mint: '#3ddc97',      // accent on dark backgrounds
  mintSoft: '#dff3e8',  // icon tiles
  cloth: '#f3f6f1',     // page background, panels
  line: '#dce7df',      // borders
  white: '#ffffff',
  // dark mode
  night: '#061c17',
  nightCard: '#0f3229',
  nightPanel: '#164539',
  nightLine: '#2a6655',
  nightText: '#e8f1ec',
  nightMuted: '#a9c3b9',
  // tones
  infoBg: '#e7f4ee', infoText: '#0b4f3c',
  warnBg: '#fff4dc', warnText: '#7a4b00', warnLine: '#e3b44f',
  dangerBg: '#fdecea', dangerText: '#9b1c1c', dangerLine: '#e59a9a',
});

// No remote web font: system stacks only (privacy, no third-party request, Outlook-safe).
export const font = Object.freeze({
  body: "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif",
  heading: "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif",
});

export const layout = Object.freeze({ width: 600, radius: 20, panelRadius: 14, buttonRadius: 12, pad: 32, padMobile: 20 });

export const brand = Object.freeze({
  name: 'LiveFloor',
  tagline: 'Simplifiez votre service',
  maker: 'Web Labs',
  signature: 'LiveFloor, une solution Web Labs',
  poweredBy: 'Propulsé par LiveFloor',
});
