const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const site = 'https://game.test', root = path.resolve(__dirname, '../..');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });
async function visit(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    return origin === site ? route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) }) : route.abort();
  });
  await page.goto(site + '/');
  return page;
}
const myTurn = (page) => page.waitForFunction(() => /your turn/i.test(document.querySelector('#turnBanner').textContent), null, { timeout: 20000 });
const settled = (page) => page.evaluate(() => ({ flying: document.querySelectorAll('.table-fly').length, seat: document.querySelector('#smileyAv').style.opacity, pile: document.querySelector('#pileWrap').style.opacity, cards: document.querySelectorAll('#handThem .gcard').length }));

test('the table opens without the browser’s full screen, and leaves nothing behind', async (t) => {
  const page = await visit(t);
  await page.click('#startBtn');
  await myTurn(page);
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  assert.deepEqual(await settled(page), { flying: 0, seat: '', pile: '', cards: 7 });
  assert.deepEqual(page.errors, []);
});

test('going back to the menu while the table is still opening, then playing again, works', async (t) => {
  const page = await visit(t);
  await page.click('#startBtn');
  await page.waitForSelector('.table-fly', { state: 'attached' });
  await page.evaluate(() => { const b = document.querySelector('#stBack'); b.click(); b.click(); });
  await page.waitForFunction(() => !document.querySelector('#startScreen').hidden);
  await page.waitForTimeout(700);
  await page.click('#startBtn');
  await myTurn(page);
  assert.deepEqual(await settled(page), { flying: 0, seat: '', pile: '', cards: 7 });
  assert.deepEqual(page.errors, []);
});

test('with reduced motion the table is simply there', async (t) => {
  const page = await visit(t, { reducedMotion: 'reduce' });
  await page.click('#startBtn');
  assert.equal(await page.evaluate(() => document.querySelector('#playStage').hidden), false);
  assert.equal(await page.locator('.table-fly').count(), 0);
  await myTurn(page);
});

test('hand cards stay a good size on upright screens, and don’t shrink when measured again', async (t) => {
  for (const [width, height, least] of [[390, 844, 60], [768, 1024, 110], [820, 1180, 120]]) {
    const page = await visit(t, { viewport: { width, height }, reducedMotion: 'reduce' });
    await page.click('#startBtn');
    await myTurn(page);
    const size = () => page.evaluate(() => document.querySelector('#handYou .hand-group').offsetWidth);
    const a = await size();
    for (let i = 0; i < 4; i++) { await page.evaluate(() => dispatchEvent(new Event('resize'))); await page.waitForTimeout(80); }
    assert.equal(await size(), a);
    assert.ok(a >= least, `${width}px wide: ${a}px cards`);
  }
});

test('every set in the gallery fans its four cards, and one opens at a time', async (t) => {
  const page = await visit(t, { hasTouch: true });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.fan-set')].map((f) => new Set([...f.querySelectorAll('.f-cp p')].map((p) => p.textContent)).size)), Array(12).fill(4));
  for (const n of [0, 3]) {
    const fan = page.locator('.fan-set').nth(n);
    await fan.scrollIntoViewIfNeeded();
    await fan.tap();
    assert.equal(await page.locator('.fan-set .on').count(), 1);
  }
  await page.locator('.fan-set').nth(3).locator('.on').press('Escape');
  assert.deepEqual(page.errors, []);
});
