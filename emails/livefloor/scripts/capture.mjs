// Local rendering captures (Chromium via Playwright): desktop/mobile, light/dark, images blocked.
// This is a browser preview, NOT a mail-client test (see the Gmail/Outlook/Apple Mail matrix in the report).
import { mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { TEMPLATES } from '../src/index.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '../../docs/audits/LF-EMAIL-DESIGN-01_assets');
await mkdir(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const DPR = 1.5;

async function shot(id, { width, scheme, blockImages = false }) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: DPR });
  await page.emulateMedia({ colorScheme: scheme });
  if (blockImages) await page.route(/\.png$/, (r) => r.abort());
  await page.goto(pathToFileURL(join(root, 'dist/html', `${id}.html`)).href);
  const png = await page.screenshot({ fullPage: true, type: 'png' });
  await page.close();
  return { png, width };
}

async function sheet(file, title, cells, bg = '#e6ece7') {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 }, deviceScaleFactor: DPR });
  const html = `<html><body style="margin:0;padding:24px;background:${bg};font:600 15px Inter,Arial,sans-serif;color:#103f35;width:max-content">
<h1 style="margin:0 0 16px;font-size:20px">${title}</h1><div style="display:flex;gap:20px;align-items:flex-start">${cells.map((c) => `<figure style="margin:0"><figcaption style="margin:0 0 8px">${c.label}</figcaption><img style="display:block;width:${c.width}px;border-radius:10px;box-shadow:0 2px 10px #0002" src="data:image/png;base64,${c.png.toString('base64')}"></figure>`).join('')}</div></body></html>`;
  await page.setContent(html);
  await page.screenshot({ path: join(out, file), fullPage: true, type: 'jpeg', quality: 82 });
  await page.close();
}

const priority = TEMPLATES.filter((t) => t.priority).sort((a, b) => a.priority - b.priority);
for (const t of priority) {
  const cells = [
    { label: 'Ordinateur · clair', ...(await shot(t.id, { width: 680, scheme: 'light' })) },
    { label: 'Ordinateur · sombre', ...(await shot(t.id, { width: 680, scheme: 'dark' })) },
    { label: 'Mobile · clair', ...(await shot(t.id, { width: 375, scheme: 'light' })) },
    { label: 'Mobile · sombre', ...(await shot(t.id, { width: 375, scheme: 'dark' })) },
    { label: 'Mobile · images bloquées', ...(await shot(t.id, { width: 375, scheme: 'light', blockImages: true })) },
  ];
  await sheet(`${t.priority}-${t.id}.jpg`, `${t.priority}. ${t.label} — ${t.id}`, cells);
  console.log('captured', t.id);
}
// Overview of the 12 other templates (mobile, light).
const others = TEMPLATES.filter((t) => !t.priority);
for (const [i, group] of [others.slice(0, 6), others.slice(6)].entries()) {
  const cells = [];
  for (const t of group) cells.push({ label: t.label, ...(await shot(t.id, { width: 375, scheme: i ? 'dark' : 'light' })) });
  await sheet(`autres-modeles-${i + 1}-${i ? 'sombre' : 'clair'}.jpg`, `Autres modèles (${i + 1}/2) — mobile ${i ? 'sombre' : 'clair'}`, cells);
}
await browser.close();
