const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const site = 'https://game.test';
const root = path.resolve(__dirname, '../..');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// Serve the checked-in files to Playwright without sending stats or contacting Firebase.
async function visit(t, url = '/', date = '2026-12-20T12:00:00') {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  t.after(() => page.close());
  await page.clock.setFixedTime(new Date(date));
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site) return route.abort();
    const file = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.goto(site + url);
  return page;
}

test('Christmas follows the local calendar and previews leave storage unchanged', async t => {
  const page = await visit(t, '/', '2027-01-01T12:00:00');
  assert.equal(await page.locator('.holiday-scene, .holiday-hat, .holiday-toggle').count(), 0);
  await page.goto(site + '/?theme=christmas');
  assert.ok(await page.locator('#menuSmileyIco .holiday-hat').isVisible());
  await page.goto(site + '/');
  assert.equal(await page.locator('.holiday-scene').count(), 0);
});

test('the footer setting follows players across games, including after a preview', async t => {
  const page = await visit(t);
  const toggle = page.locator('.holiday-toggle');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.ok(await page.locator('#menuSmileyIco .holiday-hat').isHidden());
  for (const game of ['onguard', 'stactactoe', 'mastermaze']) {
    await page.goto(site + '/' + game + '/');
    assert.ok(await page.locator('.holiday-scene').isHidden());
  }
  await page.goto(site + '/?theme=christmas');
  assert.ok(await page.locator('.holiday-scene').isVisible());
  await page.goto(site + '/');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await toggle.click();
  await page.reload();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
});

test('greeting Smiley animates the hat and sends out a short flurry', async t => {
  const page = await visit(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#smileyDeal').press('Enter');
  const burst = page.locator('.holiday-burst');
  await burst.waitFor({ state: 'visible' });
  assert.equal(await burst.getAttribute('aria-hidden'), 'true');
  assert.equal(await page.locator('#menuSmileyIco .holiday-pom').evaluate(
    el => getComputedStyle(el).animationName), 'holiday-bob');
  await burst.waitFor({ state: 'hidden', timeout: 3000 });
});

test('reduced motion keeps the hat and stops the seasonal animations', async t => {
  const page = await visit(t, '/?fast');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#smileyDeal').press('Enter');
  assert.equal(await page.locator('.flurry').count(), 0);
  assert.equal(await page.evaluate(() => document.getAnimations()
    .filter(a => a.animationName?.startsWith('holiday-')).length), 0);
  await page.locator('#startBtn').click();
  assert.ok(await page.locator('#smileyAv .holiday-hat').isVisible());
  assert.ok(await page.locator('.holiday-scene').isHidden());
});

for (const [game, actions] of [
  ['onguard', ['cpu', 'cpu-go']], ['stactactoe', ['solo', 'solo-go']], ['mastermaze', ['solo']]
]) {
  test(game + ' shows lights only on the title screen', async t => {
    const page = await visit(t, '/' + game + '/');
    assert.ok(await page.locator('.holiday-lights').isVisible());
    for (const action of actions) await page.locator(`[data-act="${action}"]`).first().click();
    await page.locator('#app[data-screen="game"]').waitFor();
    assert.ok(await page.locator('.holiday-scene').isHidden());
  });
}
