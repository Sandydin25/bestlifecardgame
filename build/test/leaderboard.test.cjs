const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const site = 'https://game.test';
const root = path.resolve(__dirname, '../..');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// Serve the checked-in files. This address isn't the live site, so nothing is ever sent to Firebase.
async function visit(t, url, saved = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  t.after(() => page.close());
  const away = [];
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site) { away.push(route.request().url()); return route.abort(); }
    return route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) });
  });
  await page.goto(site + '/robots.txt');
  await page.evaluate(s => { for (const k in s) localStorage.setItem(k, s[k]); }, saved);
  await page.goto(site + url);
  return { page, away };
}
const mine = (page, board) => page.evaluate(b => BLBoard.mine(b), board);

test('Master Maze scores saved before leaderboards existed are brought in once', async t => {
  const { page } = await visit(t, '/', {
    'mm-best': '47', 'mm-daily-2026-12-10': '{"best":61,"plays":2}', 'mm-daily-2099-01-01': '{"best":120}', 'mm-daily-2026-12-11': 'broken',
  });
  assert.deepEqual(await mine(page, 'mm_classic'), { s: 47 });
  assert.deepEqual(await mine(page, 'mm_daily_2026-12-10'), { s: 61 });
  assert.deepEqual(await mine(page, 'mm_daily_2099-01-01'), { s: 0 });
  await page.evaluate(() => localStorage.setItem('mm-best', '80'));
  await page.reload();
  assert.deepEqual(await mine(page, 'mm_classic'), { s: 47 });
});

test('a guest record is shared by all four games and needs no connection', async t => {
  const { page, away } = await visit(t, '/');
  await page.evaluate(() => { BLBoard.record('bl_smiley', 'w'); BLBoard.record('bl_smiley', 'd'); BLBoard.score('mm_classic', 30); BLBoard.score('mm_classic', 12); });
  await page.goto(site + '/onguard/');
  assert.deepEqual(await mine(page, 'bl_smiley'), { w: 1, d: 1, l: 0 });
  assert.deepEqual(await mine(page, 'mm_classic'), { s: 30 });
  assert.deepEqual(away, []);
});

test('sped-up games never count', async t => {
  const { page } = await visit(t, '/?fast');
  await page.evaluate(() => { BLBoard.record('bl_smiley', 'w'); BLBoard.score('mm_classic', 89); });
  assert.deepEqual(await mine(page, 'bl_smiley'), { w: 0, d: 0, l: 0 });
  assert.deepEqual(await mine(page, 'mm_classic'), { s: 0 });
});

for (const [url, open] of [['/', '[data-leaderboard]'], ['/onguard/', '[data-act="board"]'], ['/stactactoe/', '[data-leaderboard]'], ['/mastermaze/', '[data-act="leaders"]']]) {
  test(url + ' opens the leaderboard and hands focus back', async t => {
    const { page } = await visit(t, url);
    await page.locator(open).first().click();
    await page.getByRole('heading', { name: 'Leaderboard' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => BLBoard.isOpen()), false);
    assert.ok(await page.locator(open).first().evaluate(el => el === document.activeElement));
  });
}
