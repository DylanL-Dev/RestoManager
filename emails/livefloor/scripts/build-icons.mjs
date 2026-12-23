// Renders the Lucide icons used by the emails to PNG (SVG is not supported by Gmail/Outlook).
// Source: the repository's local Lucide registry (lucide-local.js, ISC), read only.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { ICONS } from '../src/components.mjs';
import { color } from '../src/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const registry = await readFile(join(root, '../../lucide-local.js'), 'utf8');
const shapes = {};
for (const m of registry.matchAll(/^ '([a-z0-9-]+)':("(?:[^"\\]|\\.)*")/gm)) shapes[m[1]] = JSON.parse(m[2]);

// Not present in the local registry: copied from Lucide (ISC), icons/phone.svg.
shapes.phone ??= '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384" />';

const svg = (name, stroke, size, width = 2) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function png(markup, size, file) {
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup}</body></html>`);
  const el = await page.$('svg');
  await writeFile(file, await el.screenshot({ omitBackground: true, type: 'png' }));
}
await mkdir(join(root, 'assets/icons'), { recursive: true });
for (const name of ICONS) {
  if (!shapes[name]) throw new Error(`Icon ${name} missing from lucide-local.js`);
  await png(svg(name, color.emerald, 96, 2), 96, join(root, 'assets/icons', `${name}.png`));
}
await png(svg('chef-hat', color.mint, 120, 2.1), 120, join(root, 'assets/logo-livefloor.png'));
await browser.close();
console.log(`${ICONS.length} icons + logo written to assets/`);
