'use strict';

const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const files = {
  '/booking-availability.js': 'text/javascript',
  '/ui/reception/availability-panel.mjs': 'text/javascript',
  '/ui/reception/availability-panel.css': 'text/css',
};
const fixture = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Recette Réception</title><link rel="stylesheet" href="/ui/reception/availability-panel.css">
<style>html { color-scheme: light dark; }</style>
<form><label>Chambre <input name="chambre" value="101"></label>
<label>Couverts <input name="couverts" value="4"></label>
<output id="slot"></output><section id="availability"></section></form>
<script src="/booking-availability.js"></script>
<script type="module">
import { createReceptionAvailabilityPanel } from '/ui/reception/availability-panel.mjs';
let selections = 0;
const panel = createReceptionAvailabilityPanel(document.getElementById('availability'), slot => {
  selections++;
  document.getElementById('slot').value = slot.date + ' ' + slot.time;
});
const choices = [{ choiceId: 'private-test-table', label: 'Table 42' }];
const alternatives = [{ date: '2032-11-09', time: '00:15', count: 3 }, { date: '2032-11-09', time: '00:30' }];
window.paint = online => panel.render(RestoAvailability.evaluate({
  connected: true, online, choices, assess: () => ({ valid: false })
}), alternatives);
window.selections = () => selections;
window.paint(true);
</script></html>`;

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; form-action 'none'");
      if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
      if (!Object.hasOwn(files, req.url)) return res.writeHead(404).end();
      const content = await readFile(path.join(root, req.url.slice(1)));
      return res.writeHead(200, { 'Content-Type': files[req.url] }).end(content);
    } catch { return res.writeHead(500).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
    for (const width of [390, 834, 1440]) for (const colorScheme of ['light', 'dark']) {
      const touch = width <= 834;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, hasTouch: touch, isMobile: width === 390, serviceWorkers: 'block' });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', err => pageErrors.push(err.message));
      await page.goto(origin);
      const option = page.getByRole('button', { name: /00:15/ });
      await option.waitFor();
      assert.ok((await option.boundingBox()).height >= 44);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await option.focus();
      await page.evaluate(() => window.paint(true));
      assert.equal(await option.evaluate(el => el === document.activeElement), true, 'An identical refresh keeps focus');
      if (touch) await option.tap(); else await page.keyboard.press('Enter');
      assert.equal(await page.locator('#slot').textContent(), '2032-11-09 00:15');
      assert.equal(await page.locator('[name=chambre]').inputValue(), '101');
      assert.equal(await page.locator('[name=couverts]').inputValue(), '4');
      const old = await option.elementHandle();
      await option.focus();
      await page.evaluate(() => window.paint(false));
      assert.equal(await page.getByRole('button', { name: /00:15/ }).count(), 0);
      assert.match(await page.locator('#availability').getByRole('status').textContent(), /à revérifier/);
      assert.equal(await page.locator('#availability').getByRole('status').evaluate(el => el === document.activeElement), true);
      await old.evaluate(el => el.click());
      assert.equal(await page.evaluate(() => window.selections()), 1);
      assert.doesNotMatch(await page.locator('#availability').innerText(), /Table 42|private-test-table/);
      assert.deepEqual(pageErrors, []);
      await context.close();
      console.log(width + 'px ' + colorScheme + ' OK');
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
