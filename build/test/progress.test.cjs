const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const run = (from, to) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [day(from + i), 1]));
const record = (r) => JSON.stringify({ v: 1, r });
const path_ = (b) => JSON.stringify({ v: 2, ...b });

/** Every request is answered here, so nothing reaches the real site or its database. */
async function device(t, { saved = {}, clock, solid = false } = {}) {
  const site = 'https://game.test';
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (clock) await page.clock.install({ time: clock });
  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site || (pathname === '/js/board3d.js' && !solid)) return route.abort(); // most checks read the drawn board
    return route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) });
  });
  await page.goto(site + '/robots.txt');
  await page.evaluate((s) => { for (const k in s) localStorage.setItem(k, s[k]); }, saved);
  await page.goto(site + '/');
  page.tally = () => page.evaluate(() => BLPath.tally());
  return page;
}

test('a first visit is worth a point, once a day', async (t) => {
  const page = await device(t);
  assert.equal((await page.tally()).points, 1);
  await page.reload();
  assert.equal((await page.tally()).points, 1);
  assert.deepEqual(page.errors, []);
});

test('a win in any game is a point, in every game; losses and ties only count as played', async (t) => {
  const page = await device(t);
  await page.evaluate(() => {
    BLRecord.add('bl_smiley', 'w'); BLRecord.add('bl_smiley', 'l'); BLRecord.add('bl_smiley', 'd');
    BLRecord.add('og_sharp', 'w'); BLRecord.add('stt_chill', 'w'); BLRecord.add('stt_chill', 'd');
    BLPath.result('mm_solo', true); BLPath.result('mm_solo', false); BLPath.result('og_local', true);
  });
  for (const at of ['/onguard/', '/stactactoe/', '/mastermaze/', '/']) {
    await page.goto('https://game.test' + at);
    const s = await page.tally();
    assert.deepEqual([s.points, s.wins, s.played], [6, 5, 8], at);
    assert.deepEqual(s.smiley, { w: 1, d: 1, l: 1 });
  }
});

test('wins from before the board existed count', async (t) => {
  const page = await device(t, { saved: { 'bl-record': record({ bl_smiley: { w: 7, d: 0, l: 2 } }) } });
  const s = await page.tally();
  assert.deepEqual([s.points, s.wins, s.played], [8, 7, 9]);
});

test('an online game counts once, even if its last screen is shown again after a reload', async (t) => {
  const page = await device(t);
  const end = () => page.evaluate(() => { BLPath.result('bl_online', true, 'ABCD-1'); BLPath.result('bl_online', true, 'ABCD-1'); });
  await end(); await page.reload(); await end();
  assert.equal((await page.tally()).wins, 1);
  await page.evaluate(() => BLPath.result('bl_online', true, 'ABCD-2'));
  assert.equal((await page.tally()).wins, 2);
});

test('streaks: every seventh day in a row pays three more, a missed day starts over', async (t) => {
  const at = (days) => device(t, { saved: { 'bl-path': path_({ days }) } }).then((p) => p.tally());
  const [week, two, broken] = await Promise.all([at(run(-6, -1)), at(run(-13, -1)), at({ ...run(-9, -2) })]);
  assert.deepEqual([week.streak.now, week.points], [7, 10]);
  assert.deepEqual([two.streak.now, two.points], [14, 20]);
  assert.deepEqual([broken.streak.now, broken.streak.best, broken.points], [1, 8, 12]);
});

test('a tab left open overnight counts the next day', async (t) => {
  const page = await device(t, { clock: new Date('2027-03-13T22:00:00') }); // the night clocks change in the US
  await page.clock.setSystemTime(new Date('2027-03-14T09:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const s = await page.tally();
  assert.deepEqual([s.streak.now, s.points], [2, 2]);
});

test('sped-up and automated games never count', async (t) => {
  const page = await device(t);
  await page.goto('https://game.test/?fast');
  await page.evaluate(() => { BLPath.result('mm_solo', true); BLRecord.add('bl_smiley', 'w'); });
  assert.equal((await page.tally()).wins, 0);
});

test('records kept under the old leaderboard, guest or signed in, become this device’s', async (t) => {
  const old = { v: 1, me: { uid: 'u1', name: 'sam', rt: 'x' }, b: { guest: { r: { og_gentle: { w: 1, d: 0, l: 0 } } }, u1: { r: { bl_smiley: { w: 1, d: 0, l: 0 } }, send: { bl_smiley: { q: 'abcdef', w: 2, d: 0, l: 0 } }, c: { bl_smiley: { w: 4, d: 1, l: 3, r: 9, n: 'sam' }, mm_classic: { s: 40 } } } } };
  const page = await device(t, { saved: { 'bl-board': JSON.stringify(old) } });
  const s = await page.tally();
  assert.deepEqual([s.wins, s.smiley], [8, { w: 7, d: 1, l: 3 }]);
  await page.reload();
  assert.equal((await page.tally()).wins, 8);
  assert.equal(await page.evaluate(() => localStorage.getItem('bl-board')), null);
});

test('no page offers a leaderboard or an account', async (t) => {
  const page = await device(t);
  for (const at of ['/', '/onguard/', '/stactactoe/', '/mastermaze/']) {
    await page.goto('https://game.test' + at);
    await page.evaluate(() => BLPath.open());
    assert.doesNotMatch(await page.evaluate(() => document.body.textContent), /leaderboard|sign in|password/i, at);
  }
});

for (const at of ['/', '/onguard/', '/stactactoe/', '/mastermaze/']) {
  test(at + ' opens the board, shows a set, and hands focus back', async (t) => {
    const page = await device(t, { saved: { 'bl-record': record({ bl_smiley: { w: 5, d: 0, l: 0 } }) } });
    await page.goto('https://game.test' + at);
    const open = page.locator('[data-path]:visible').last();
    await open.click();
    await page.getByRole('heading', { name: 'Your Best Life' }).waitFor();
    assert.equal(await page.locator('.blp-tile.on').count(), 6);
    await page.locator('.blp-site[data-set="0"]').click();
    assert.equal(await page.locator('.blp-found li').count(), 4);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => BLPath.isOpen()), false);
    assert.ok(await open.evaluate((el) => el === document.activeElement));
    assert.deepEqual(page.errors, []);
  });
}

test('the Hall of Fame: the whole deck stays lit and the piece goes around again', async (t) => {
  const page = await device(t, { saved: { 'bl-record': record({ og_gentle: { w: 49, d: 0, l: 0 } }) } });
  await page.evaluate(() => BLPath.open());
  assert.equal(await page.locator('.blp-tile.on').count(), 48);
  assert.match(await page.locator('.blp-rank').innerText(), /50 points[\s\S]*Hall of Fame, lap 2/);
  assert.match(await page.locator('.blp-found').innerText(), /GOALS[\s\S]*card 2 of 4/);
});

test('the 3D board shows the same score, answers taps, and survives closing, reopening and resizing', async (t) => {
  const page = await device(t, { solid: true, saved: { 'bl-record': record({ bl_smiley: { w: 13, d: 0, l: 0 } }) } });
  const made = page.evaluate(() => new Promise((ok) => { let lib; Object.defineProperty(window, 'BLBoard3D', { configurable: true, get: () => lib, set: (v) => { lib = { create: async (...a) => { const b = await v.create(...a); window.boards = (window.boards || []).concat(b); ok(); return b; } }; } }); }));
  await page.evaluate(() => BLPath.open());
  await made;
  await page.waitForFunction(() => document.querySelector('.blp-gl') && document.querySelector('.blp-gl').style.opacity === '', null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => [boards[0].lit(), boards[0].built()]), [14, [0, 1, 2]]);
  // every landmark can be tapped where it stands
  const found = await page.evaluate(() => { const b = boards[0], r = b.canvas.getBoundingClientRect(), seen = new Set(); for (let y = 4; y < r.height; y += 10) for (let x = 4; x < r.width; x += 10) { const k = b.pick(r.left + x, r.top + y); if (k != null) seen.add(k); } return seen.size; });
  assert.equal(found, 12);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.blp-gl').isVisible(), false); // kept ready, out of sight
  await page.evaluate(() => BLPath.open());
  await page.locator('.blp-gl').waitFor();
  assert.equal(await page.evaluate(() => boards.length), 1);
  await page.setViewportSize({ width: 1200, height: 800 }); // the wide layout is a different board
  await page.waitForFunction(() => boards.length === 2 && document.querySelectorAll('.blp-gl').length === 1, null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => boards[1].built()), [0, 1, 2]);
  assert.deepEqual(page.errors, []);
});

test('Smiley climbs the steps on the home page and is the piece on the board', async (t) => {
  const page = await device(t, { saved: { 'bl-record': record({ bl_smiley: { w: 4, d: 0, l: 0 } }) } });
  assert.equal(await page.locator('#homePath .step-b.lit').count(), 5);
  assert.equal(await page.locator('#homePath .blp-climber bl-face').getAttribute('skin'), 'smiley');
  await page.evaluate(() => BLPath.open());
  assert.equal(await page.locator('.blp-cast .me bl-face').getAttribute('skin'), 'smiley');
});

test('what Smiley wears unlocks by playing and stays chosen', async (t) => {
  const page = await device(t, { saved: { 'bl-path': path_({ days: run(-2, -1) }) } });
  await page.evaluate(() => BLPath.open());
  await page.locator('[data-piece="globe"]').click({ force: true });
  assert.equal(await page.locator('[data-piece="pawn"]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-piece="shoe"]').click();
  await page.reload();
  assert.equal((await page.tally()).piece, 'shoe');
  assert.equal(await page.locator('#homePath .blp-climber bl-face').getAttribute('skin'), 'smiley-band');
});

test('reaching a medal leaves Smiley standing on it, and the Hall of Fame says so', async (t) => {
  for (const [w, sub] of [[12, '12 to Silver'], [48, '48 cards collected']]) {
    const page = await device(t, { saved: { 'bl-record': record({ bl_smiley: { w: w - 1, d: 0, l: 0 } }) } });
    assert.equal(await page.locator('#homePath .step-b.lit').count(), 11);
    assert.equal(await page.locator('#homePath .goal.lit').count(), 1);
    assert.match(await page.locator('#homePath .blp-say').innerText(), new RegExp(sub));
  }
});

test('the top bar is just the games, with Play once you scroll', async (t) => {
  const page = await device(t);
  for (const width of [320, 390, 844, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, 0); });
    await page.waitForFunction(() => !document.querySelector('#nav').classList.contains('solid'));
    assert.equal(await page.locator('#nav a:visible').count(), 4, `${width}`);
    await page.evaluate(() => document.querySelector('#sets').scrollIntoView());
    await page.locator('.nav-play').waitFor();
    await page.waitForTimeout(400); // it slides a few pixels into place
    assert.ok(await page.evaluate(() => document.querySelector('.nav-play').getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth), `${width}`);
  }
});

test('the board is built ahead of time, out of sight, and opens straight away', async (t) => {
  const page = await device(t, { solid: true });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.reload();
  await page.locator('#homePath').hover();
  await page.waitForFunction(() => window.BLBoard3D);
  assert.equal(await page.locator('dialog.blp').isVisible(), false);
  await page.waitForTimeout(4000);
  assert.equal(await page.locator('dialog.blp').isVisible(), false);
  await page.evaluate(() => BLPath.open());
  await page.waitForFunction(() => document.querySelector('.blp-gl') && document.querySelector('.blp-gl').style.opacity === '' && !document.querySelector('.blp-wait'), null, { timeout: 2500 });
  assert.equal(await page.locator('.blp-road').count(), 0);
  assert.equal(await page.locator('.blp-cast .me bl-face').count(), 1);
  assert.deepEqual(page.errors, []);
});
