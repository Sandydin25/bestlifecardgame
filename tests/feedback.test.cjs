const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync('js/feedback.js', 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function backup(game) {
  const cid = '1780000000000-' + game;
  return { game, cid, _cid: cid, t: 1780000000000, rating: 4, note: 'Example', _synced: false };
}

function browser(entries, online = true) {
  let log = JSON.stringify(entries);
  const events = {}, calls = [], navigator = { onLine: online };
  const context = {
    location: { hostname: 'bestlifecards.com', search: '' }, navigator,
    window: { BL_FIREBASE: { databaseURL: 'https://example.invalid' },
      addEventListener: (type, fn) => { events[type] = fn; } },
    localStorage: { getItem: () => log, setItem: (_, value) => { log = value; } },
    fetch: async (url, opts) => {
      calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
      return { ok: true };
    },
    AbortController, setTimeout, clearTimeout
  };
  return { context, events, calls, read: () => JSON.parse(log),
    visit: () => vm.runInNewContext(source, context) };
}

test('return visit recovers all four games and skips synced, test and invalid entries', async () => {
  const b = browser(['bl','mm','og','stt'].map(backup).concat([
    null, backup('../invalid'), { ...backup('bl'), _synced: true, cid: 'done', _cid: 'done' },
    { ...backup('og'), _test: true, cid: 'test', _cid: 'test' }
  ]));
  b.visit();
  await tick();
  assert.equal(b.calls.length, 4);
  for (const {url, method, body} of b.calls) {
    assert.equal(method, 'PUT');
    assert.equal(url, 'https://example.invalid/feedback/' + body.cid + '.json');
    assert.deepEqual(body.t, { '.sv': 'timestamp' });
    assert.equal(body.note, 'Example');
    assert.ok(!('_synced' in body) && !('_cid' in body));
  }
  assert.ok(b.read().slice(0,4).every(row => row._synced));
  b.visit();
  await tick();
  assert.equal(b.calls.length, 4);
});

test('offline, rejected and interrupted deliveries retry at the same path', async () => {
  const b = browser([backup('bl')], false);
  const send = b.context.fetch;
  b.visit();
  assert.equal(b.calls.length, 0);
  b.context.navigator.onLine = true;
  b.context.fetch = async (...args) => { await send(...args); throw Error('lost response'); };
  await b.events.online();
  assert.equal(b.read()[0]._synced, false);
  b.context.fetch = async (...args) => { await send(...args); return {ok:false}; };
  b.events.pageshow({persisted:true});
  await tick();
  assert.equal(b.read()[0]._synced, false);
  b.context.fetch = send;
  await Promise.all([b.events.online(), b.events.online()]);
  assert.equal(b.read()[0]._synced, true);
  assert.equal(b.calls.length, 3);
  assert.equal(new Set(b.calls.map(c => c.url)).size, 1);
});
