const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const site = 'https://game.test', root = path.resolve(__dirname, '../..');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function visit(t, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    return origin === site ? route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) }) : route.abort();
  });
  await page.goto(site + url);
  return page;
}
const MOODS = ['idle', 'thinking', 'asking', 'wink', 'happy', 'oops', 'celebrate', 'gg', 'surprised', 'sad', 'worried', 'smug', 'keen', 'love', 'dizzy', 'sleep'];
const SKINS = ['smiley', 'sam', 'rosie', 'max', 'lou', 'gentle', 'classic', 'sharp', 'chill', 'clever', 'master', 'draw', 'dealer', 'smiley-band', 'smiley-shades', 'smiley-party', 'smiley-top', 'smiley-hearts', 'smiley-cap', 'smiley-crown'];

test('every character can hold every mood, keeping its shape', async (t) => {
  const page = await visit(t, '/onguard/');
  await page.evaluate(() => { const g = document.createElement('div'); g.id = 'all'; g.style.cssText = 'position:fixed;inset:0;z-index:99;display:grid;grid-template-columns:repeat(16,24px)'; document.body.replaceChildren(g); });
  await page.evaluate(([skins, moods]) => { document.querySelector('#all').innerHTML = skins.flatMap((s) => moods.map((m) => BL.faceHTML(s, m))).join(''); }, [SKINS, MOODS]);
  await page.waitForTimeout(900);
  const bad = await page.evaluate(() => [...document.querySelectorAll('#all bl-face')].filter((f) => !f.v || f.dataset.now !== f.dataset.mood || /NaN|undefined|Infinity/.test(f.innerHTML) || f.v.squash < 0.55 || f.v.squash > 1.5).map((f) => f.getAttribute('skin') + ' ' + f.dataset.mood));
  assert.equal(await page.locator('#all bl-face svg').count(), SKINS.length * MOODS.length);
  assert.deepEqual(bad, []);
  assert.deepEqual(page.errors, []);
});

test('glasses sit on the eyes, whichever way the head is turned', async (t) => {
  const page = await visit(t, '/');
  const off = await page.evaluate(async () => {
    const out = [];
    for (const skin of ['sam', 'clever']) for (const [yaw, pitch] of [[0, 0], [26, 8], [-26, -12], [0, 14]]) {
      const f = document.createElement('bl-face');
      f.setAttribute('skin', skin); f.style.width = '200px';
      document.body.append(f);
      f.v.yaw = yaw; f.v.pitch = pitch; f.paint();
      const at = (el) => el.getAttribute('transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/).slice(1).map(Number);
      for (const [eye, lens] of [['el', 'll'], ['er', 'lr']]) { const a = at(f.el[eye]), b = at(f.el[lens]); out.push(Math.hypot(a[0] - b[0], a[1] - b[1])); }
      f.remove();
    }
    return Math.max(...out);
  });
  assert.ok(off < 0.5, `a lens is ${off} away from its eye`);
});

test('changing who it is doesn’t squash a face', async (t) => {
  const page = await visit(t, '/');
  const low = await page.evaluate(async () => {
    const f = document.querySelector('#menuSmileyIco bl-face');
    f.setAttribute('skin', 'sharp');
    let low = 9;
    for (let i = 0; i < 20; i++) { low = Math.min(low, f.v.squash); await new Promise(requestAnimationFrame); }
    return low;
  });
  assert.ok(low > 0.9, `squash fell to ${low}`);
});

test('a reaction plays over the lasting mood and gives it back; five quick taps make it dizzy', async (t) => {
  const page = await visit(t, '/');
  const face = page.locator('#menuSmileyIco bl-face'), now = () => face.getAttribute('data-now');
  await face.evaluate((f) => { f.dataset.mood = 'smug'; f.react('oops', 300); });
  assert.equal(await now(), 'oops');
  await page.waitForTimeout(450);
  assert.equal(await now(), 'smug');
  await face.evaluate((f) => { for (let i = 0; i < 5; i++) f.poke(); });
  assert.equal(await now(), 'dizzy');
});

test('with reduced motion faces change expression but hold still', async (t) => {
  const page = await visit(t, '/', { reducedMotion: 'reduce' });
  const shape = () => page.evaluate(() => document.querySelector('#menuSmileyIco bl-face').innerHTML);
  await page.waitForTimeout(200);
  const a = await shape();
  await page.waitForTimeout(500);
  assert.equal(await shape(), a);
  await page.evaluate(() => { document.querySelector('#menuSmileyIco bl-face').dataset.mood = 'happy'; });
  assert.notEqual(await shape(), a);
});

test('following the pointer never speeds up the clock', async (t) => {
  const page = await visit(t, '/');
  const clock = () => page.evaluate(() => { const f = document.querySelector('#menuSmileyIco bl-face'); return [f.clock, performance.now() / 1000]; });
  await page.mouse.move(50, 500);
  const a = await clock();
  for (let i = 0; i < 12; i++) { await page.mouse.move(60 + i * 20, 500 - i * 10); await page.waitForTimeout(60); }
  const b = await clock(), rate = (b[0] - a[0]) / (b[1] - a[1]);
  assert.ok(rate < 1.15, `ran at ${rate.toFixed(1)}x speed`); // two loops would run it at 2x, then 4x, then 8x
});

test('faces out of sight stop working', async (t) => {
  const page = await visit(t, '/');
  await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.body.scrollHeight); });
  await page.waitForTimeout(500);
  const clock = () => page.evaluate(() => document.querySelector('#menuSmileyIco bl-face').clock);
  const a = await clock();
  await page.waitForTimeout(400);
  assert.equal(await clock(), a);
});

test('the opponent only sits in for games against the computer', async (t) => {
  const page = await visit(t, '/stactactoe/');
  const seated = () => page.evaluate(() => document.querySelector('.bl-rival').classList.contains('on'));
  await page.locator('[data-act="local"]').click();
  assert.equal(await seated(), false);
  await page.goto(site + '/stactactoe/');
  await page.locator('[data-act="solo"]').click();
  await page.locator('[data-diff="master"]').click();
  await page.locator('[data-act="solo-go"]').click();
  assert.equal(await seated(), true);
  assert.equal(await page.locator('.bl-rival bl-face').getAttribute('skin'), 'master');
  assert.deepEqual(page.errors, []);
});

test('tapping a card in a set opens that card, and it fits under the top bar', async (t) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const page = await visit(t, '/', { viewport, hasTouch: true, reducedMotion: 'reduce' });
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#setGrid').scrollIntoView(); scrollBy(0, -90); });
    await page.locator('.fan-set.in').first().waitFor();
    for (let i = 0; i < 4; i++) {
      const spot = await page.evaluate((k) => { // somewhere only this card is showing
        const fan = document.querySelector('.fan-set'), card = fan.querySelectorAll('.flatcard')[k], r = fan.getBoundingClientRect();
        for (let y = r.top + 6; y < Math.min(r.bottom, innerHeight); y += 6) for (let x = r.left + 2; x < r.right; x += 6) { const hit = document.elementFromPoint(x, y); if (hit && hit.closest('.flatcard') === card) return [x, y]; }
      }, i);
      await page.touchscreen.tap(...spot);
      const got = await page.evaluate(() => { const c = document.querySelector('.flatcard.on'), r = c.getBoundingClientRect(); return { i: [...c.parentNode.children].indexOf(c), top: r.top - document.querySelector('#nav').getBoundingClientRect().bottom, under: innerHeight - r.bottom }; });
      assert.equal(got.i, i);
      assert.ok(got.top >= 0 && got.under >= 0, JSON.stringify(got));
      await page.locator('.flatcard.on').tap();
    }
  }
});

test('On Guard’s opponent is in plain view, clear of the score', async (t) => {
  for (const options of [{ viewport: { width: 1280, height: 720 } }, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }]) {
    const page = await visit(t, '/onguard/?test', options);
    await page.locator('[data-act="cpu"]').click();
    await page.locator('[data-act="cpu-go"]').click();
    await page.waitForFunction(() => document.querySelector('.bl-rival').classList.contains('on'), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    const at = await page.evaluate(() => { const r = document.querySelector('.bl-rival').getBoundingClientRect(), b = document.querySelector('#bug').getBoundingClientRect(); return { size: r.width, over: Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 ? Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) : 0 }; });
    assert.ok(at.size >= 60, `only ${at.size}px`);
    assert.ok(at.over < 4, `${at.over}px under the score`);
  }
});

test('faces behind an open dialog rest, and carry on when it closes', async (t) => {
  const page = await visit(t, '/');
  const clock = () => page.evaluate(() => document.querySelector('#menuSmileyIco bl-face').clock);
  await page.evaluate(() => BLPath.open());
  await page.waitForTimeout(600);
  const a = await clock();
  await page.waitForTimeout(400);
  assert.equal(await clock(), a);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  assert.ok(await clock() > a);
});

test('a game rests behind the open board and carries on after', async (t) => {
  for (const url of ['/stactactoe/', '/mastermaze/', '/onguard/']) {
    const page = await visit(t, url);
    await page.waitForTimeout(600);
    await page.evaluate(() => { BLPath.open(); });
    assert.equal(await page.evaluate(() => BLPath.isOpen()), true);
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => BLPath.isOpen()), false);
    await page.locator(url === '/onguard/' ? '[data-act="cpu"]' : url === '/stactactoe/' ? '[data-act="local"]' : '[data-act="solo"]').first().click();
    await page.waitForTimeout(400);
    assert.deepEqual(page.errors, [], url);
  }
});
