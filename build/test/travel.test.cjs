const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const site = 'https://game.test', root = path.resolve(__dirname, '../..');
const PAGES = { bl: '/', og: '/onguard/', stt: '/stactactoe/', mm: '/mastermaze/' }, FROM = { bl: 'mm', og: 'bl', stt: 'og', mm: 'stt' };
const LOGO = { bl: '.home h1', og: '#title .lg', stt: '#heroMark', mm: '#titleScreen .mark' };
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function visit(t, url, { patch, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site) return route.abort();
    const file = path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    if (patch && pathname === '/js/travel.js') return route.fulfill({ contentType: 'text/javascript', body: patch(fs.readFileSync(file, 'utf8')) });
    return route.fulfill({ path: file });
  });
  await page.goto(site + url);
  return page;
}
const go = (page, to) => page.evaluate((u) => { BLTravel.go(u); }, PAGES[to]).catch(() => {});

for (const [w, h] of [[390, 844], [320, 568], [844, 390], [768, 1024], [1280, 800], [411, 731]]) {
  test(`${w}x${h}: a cover at rest hides every pixel of the page under it`, async (t) => {
    const page = await visit(t, '/robots.txt', { viewport: { width: w, height: h }, patch: (s) => { const cut = '      location.href = url;\n      setTimeout'; assert.ok(s.includes(cut)); return s.replace(cut, '      window.rested = 1;\n      setTimeout'); } });
    for (const to of Object.keys(PAGES)) {
      await page.goto(site + PAGES[FROM[to]]);
      await page.evaluate(() => { sessionStorage.clear(); const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;background:#f0f;z-index:2147482000'; document.body.append(d); });
      await go(page, to);
      await page.waitForFunction(() => window.rested);
      const shot = (await page.screenshot()).toString('base64');
      const through = await page.evaluate(async (b) => {
        const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + b)).blob()), c = new OffscreenCanvas(i.width, i.height).getContext('2d');
        c.drawImage(i, 0, 0);
        const d = c.getImageData(0, 0, i.width, i.height).data;
        let n = 0;
        for (let k = 0; k < d.length; k += 4) if (d[k] > 200 && d[k + 1] < 90 && d[k + 2] > 200) n++;
        return n;
      }, shot);
      assert.equal(through, 0, `${to}: ${through} pixels show through`);
    }
  });
}

for (const to of Object.keys(PAGES)) {
  test(`${FROM[to]} to ${to}: arrives covered, opens, and leaves a clean page`, async (t) => {
    const page = await visit(t, PAGES[FROM[to]]);
    await Promise.all([page.waitForURL(site + PAGES[to], { waitUntil: 'commit' }), go(page, to)]);
    await page.waitForFunction(() => document.querySelector('.tv') && document.documentElement.classList.contains('tv-title'), null, { polling: 'raf', timeout: 5000 });
    await page.waitForFunction(() => !document.querySelector('.tv'), null, { timeout: 9000 });
    const left = await page.evaluate((logo) => ({
      classes: [...document.documentElement.classList].filter((c) => c === 'tv-hold' || c === 'tv-title'), bg: document.documentElement.style.background,
      logo: getComputedStyle(document.querySelector(logo)).visibility, theme: document.querySelector('meta[name="theme-color"]').content, stored: sessionStorage.getItem('bl-travel'),
    }), LOGO[to]);
    assert.deepEqual({ ...left, theme: '' }, { classes: [], bg: '', logo: 'visible', theme: '', stored: null });
    assert.notEqual(left.theme, { bl: '#3b3d92', og: '#ff2a3d', stt: '#121316', mm: '#e2651e' }[to]);
    assert.deepEqual(page.errors, []);
  });
}

test('tapping another game while one is still opening goes there', async (t) => {
  const page = await visit(t, '/');
  await Promise.all([page.waitForURL(site + PAGES.og, { waitUntil: 'commit' }), go(page, 'og')]);
  await page.waitForFunction(() => window.BLTravel && document.querySelector('.tv'));
  await Promise.all([page.waitForURL(site + PAGES.mm, { waitUntil: 'commit' }), go(page, 'mm')]);
  await page.waitForFunction(() => !document.querySelector('.tv'), null, { timeout: 9000 });
  assert.deepEqual(page.errors, []);
});

test('coming in from outside, reloading and going back never show a cover', async (t) => {
  const page = await visit(t, '/onguard/');
  assert.equal(await page.locator('.tv').count(), 0);
  await Promise.all([page.waitForURL(site + PAGES.stt), go(page, 'stt')]);
  await page.waitForFunction(() => !document.querySelector('.tv'), null, { timeout: 9000 });
  await page.reload();
  assert.equal(await page.locator('.tv').count(), 0);
  await page.goBack();
  assert.equal(await page.locator('.tv').count(), 0);
  assert.equal(await page.locator('#gameSwitch.go').count(), 0);
});

test('with reduced motion the change is a plain fade', async (t) => {
  const page = await visit(t, '/', { reducedMotion: 'reduce' });
  await Promise.all([page.waitForURL(site + PAGES.mm, { waitUntil: 'commit' }), go(page, 'mm')]);
  await page.waitForFunction(() => !document.querySelector('.tv'), null, { timeout: 9000 });
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#titleScreen .mark')).visibility), 'visible');
  assert.deepEqual(page.errors, []);
});

test('the game tabs never open another tab', async (t) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  let extra = -1;
  context.on('page', () => { extra++; });
  const page = await context.newPage();
  await context.route('**/*', (route) => { const { origin, pathname } = new URL(route.request().url()); return origin === 'https://game.test' ? route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) }) : route.abort(); });
  await page.goto('https://game.test/');
  for (const [tab, at] of [['.gs-og', '/onguard/'], ['.gs-stt', '/stactactoe/'], ['.gs-mm', '/mastermaze/'], ['.gs-bl', '/']]) {
    await page.locator(tab).first().click();
    await page.waitForURL('https://game.test' + at, { waitUntil: 'commit', timeout: 15000 });
    await page.waitForFunction(() => !document.documentElement.classList.contains('tv-hold'));
    await page.waitForTimeout(700);
  }
  assert.equal(extra, 0);
});
