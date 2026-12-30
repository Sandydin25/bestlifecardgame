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
const board = (r, me = null) => JSON.stringify({ v: 1, me, old: true, b: { guest: { r, send: {}, s: {}, c: {} } } });
const guest = (b) => JSON.stringify({ v: 1, dev: 'device01', b: { guest: b } });

/** A tiny Firebase: one account ("sam"), and a database that only takes writes the rules would. */
function fakeCloud(opts = {}) {
  const db = { progress: {}, lb: {} };
  const at = (p) => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), db);
  const set = (p, v) => { const ks = p.split('/'), last = ks.pop(); let o = db; for (const k of ks) o = o[k] = o[k] || {}; o[last] = v; };
  return {
    db,
    answer(req) {
      const url = new URL(req.url());
      if (/identitytoolkit/.test(url.hostname)) return { localId: 'uid-sam', idToken: 'token', refreshToken: 'again', expiresIn: '3600', displayName: 'sam' };
      if (/securetoken/.test(url.hostname)) return { id_token: 'token', refresh_token: 'again', expires_in: '3600' };
      const p = url.pathname.slice(1).replace(/\.json$/, '');
      if (opts.noRule && p.startsWith('progress')) return undefined;
      if (req.method() !== 'PUT') return at(p) ?? null;
      const v = JSON.parse(req.postData());
      if (v && v.at && v.at['.sv']) v.at = Date.now();
      if (!p.startsWith('stats')) set(p, v);
      return v;
    },
  };
}
/** Every request is answered here, so nothing reaches the real site or its database. */
async function device(t, { site = 'https://game.test', cloud, saved = {}, clock, solid = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (cloud) await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  if (clock) await page.clock.install({ time: clock });
  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (pathname === '/js/board3d.js' && !solid) return route.abort(); // most checks read the drawn board
    if (origin === site) return route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) });
    const body = cloud && cloud.answer(route.request());
    if (!cloud) return route.abort();
    return route.fulfill({ status: body === undefined ? 401 : 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body === undefined ? { error: 'Permission denied' } : body) });
  });
  await page.goto(site + '/robots.txt');
  await page.evaluate((s) => { for (const k in s) localStorage.setItem(k, s[k]); }, saved);
  await page.goto(site + '/');
  page.tally = () => page.evaluate(() => BLPath.tally());
  page.until = (points) => page.waitForFunction((n) => BLPath.tally().points === n, points, { timeout: 8000 });
  return page;
}
const signIn = (page, name = 'sam') => page.evaluate(() => BLBoard.open({ form: 'old' })).then(async () => {
  await page.fill('#blbName', name); await page.fill('#blbPass', 'secret1'); await page.click('.blb-form .blb-go');
  await page.waitForFunction(() => BLBoard.account.me());
  await page.keyboard.press('Escape');
});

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
    BLBoard.record('bl_smiley', 'w'); BLBoard.record('bl_smiley', 'l'); BLBoard.record('bl_smiley', 'd');
    BLBoard.record('og_sharp', 'w'); BLBoard.record('stt_chill', 'w'); BLBoard.record('stt_chill', 'd');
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
  const page = await device(t, { saved: { 'bl-board': board({ bl_smiley: { w: 7, d: 0, l: 2 } }) } });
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
  const at = (days) => device(t, { saved: { 'bl-path': guest({ days }) } }).then((p) => p.tally());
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
  await page.evaluate(() => { BLPath.result('mm_solo', true); BLBoard.record('bl_smiley', 'w'); });
  assert.equal((await page.tally()).wins, 0);
});

test('a guest’s board follows them into an account and onto a second device', async (t) => {
  const cloud = fakeCloud(), site = 'https://bestlifecards.com';
  const phone = await device(t, { site, cloud, saved: { 'bl-board': board({ bl_smiley: { w: 4, d: 0, l: 1 } }), 'bl-path': guest({ mine: { og_online: { w: 2, p: 3 } }, days: run(-2, -1) }) } });
  assert.equal((await phone.tally()).points, 9); // 6 wins, 3 days
  await signIn(phone);
  await phone.until(9);
  await phone.waitForFunction(() => JSON.parse(localStorage['bl-path']).b['uid-sam'].cloud);
  await assert.doesNotReject(async () => { for (let i = 0; i < 40 && Object.keys(cloud.db.progress['uid-sam']?.days || {}).length < 3; i++) await phone.waitForTimeout(100); });
  assert.deepEqual(cloud.db.progress['uid-sam'].dev.device01, { og_online: { w: 2, p: 3 } });

  const laptop = await device(t, { site, cloud, saved: { 'bl-path': JSON.stringify({ v: 1, dev: 'device02', b: {} }) } });
  await signIn(laptop);
  await laptop.until(9); // today was already counted on the phone
  await laptop.evaluate(() => BLPath.result('stt_online', true, 'WXYZ-9'));
  await laptop.until(10);
  for (let i = 0; i < 40 && !cloud.db.progress['uid-sam'].dev.device02; i++) await laptop.waitForTimeout(100);

  await phone.reload();
  await phone.until(10);
  await phone.reload(); // syncing again must not add anything
  await phone.waitForTimeout(1200);
  assert.equal((await phone.tally()).points, 10);
  assert.deepEqual([...phone.errors, ...laptop.errors], []);
});

test('until the database rule is published, a signed-in board still works on the device and says so', async (t) => {
  const page = await device(t, { site: 'https://bestlifecards.com', cloud: fakeCloud({ noRule: true }) });
  await signIn(page);
  await page.evaluate(() => { BLPath.result('mm_solo', true); BLPath.open(); });
  assert.equal((await page.tally()).points, 2);
  assert.match(await page.locator('.blp-save').innerText(), /saved on this device/);
});

for (const at of ['/', '/onguard/', '/stactactoe/', '/mastermaze/']) {
  test(at + ' opens the board, shows a set, and hands focus back', async (t) => {
    const page = await device(t, { saved: { 'bl-board': board({ bl_smiley: { w: 5, d: 0, l: 0 } }) } });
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
  const page = await device(t, { saved: { 'bl-board': board({ og_gentle: { w: 49, d: 0, l: 0 } }) } });
  await page.evaluate(() => BLPath.open());
  assert.equal(await page.locator('.blp-tile.on').count(), 48);
  assert.match(await page.locator('.blp-rank').innerText(), /50 points[\s\S]*Hall of Fame, lap 2/);
  assert.match(await page.locator('.blp-found').innerText(), /GOALS[\s\S]*card 2 of 4/);
});

test('the 3D board shows the same score, answers taps, and survives closing, reopening and resizing', async (t) => {
  const page = await device(t, { solid: true, saved: { 'bl-board': board({ bl_smiley: { w: 13, d: 0, l: 0 } }) } });
  const made = page.evaluate(() => new Promise((ok) => { let lib; Object.defineProperty(window, 'BLBoard3D', { configurable: true, get: () => lib, set: (v) => { lib = { create: (...a) => { const b = v.create(...a); window.boards = (window.boards || []).concat(b); ok(); return b; } }; } }); }));
  await page.evaluate(() => BLPath.open());
  await made;
  await page.waitForFunction(() => document.querySelector('.blp-gl') && document.querySelector('.blp-gl').style.opacity === '', null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => [boards[0].lit(), boards[0].built()]), [14, [0, 1, 2]]);
  // every landmark can be tapped where it stands
  const found = await page.evaluate(() => { const b = boards[0], r = b.canvas.getBoundingClientRect(), seen = new Set(); for (let y = 4; y < r.height; y += 10) for (let x = 4; x < r.width; x += 10) { const k = b.pick(r.left + x, r.top + y); if (k != null) seen.add(k); } return seen.size; });
  assert.equal(found, 12);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.blp-gl'));
  await page.evaluate(() => BLPath.open());
  await page.locator('.blp-gl').waitFor();
  assert.equal(await page.evaluate(() => boards.length), 1);
  await page.setViewportSize({ width: 1200, height: 800 }); // the wide layout is a different board
  await page.waitForFunction(() => boards.length === 2 && document.querySelectorAll('.blp-gl').length === 1, null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => boards[1].built()), [0, 1, 2]);
  assert.deepEqual(page.errors, []);
});

test('pieces unlock by playing and stay chosen', async (t) => {
  const page = await device(t, { saved: { 'bl-path': guest({ days: run(-2, -1) }) } });
  await page.evaluate(() => BLPath.open());
  await page.locator('[data-piece="globe"]').click({ force: true });
  assert.equal(await page.locator('[data-piece="pawn"]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-piece="shoe"]').click();
  await page.reload();
  assert.equal((await page.tally()).piece, 'shoe');
});
