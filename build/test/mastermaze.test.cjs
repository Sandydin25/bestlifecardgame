const test = require('node:test');
const assert = require('node:assert/strict');
const maze = require('../../mastermaze/engine.js');

test('Classic cup 2 scores from the upper stretch of the path', () => {
  const cup = maze.cupByN(2);
  for (const offset of [-5, 0, 5]) {
    const game = maze.createGame();
    game.launch();
    // Steer out of the chute, left along the path, then straight down through the rails.
    const x = cup.x + offset;
    const route = [[maze.LAYOUT.start.x, 153], [x, 150], [x, cup.y]];
    const tilt = (distance, speed) => (Math.min(240, Math.max(-240, 5 * distance)) - speed) * .004;
    for (let frame = 0; frame < 600 && !game.results.length; frame++) {
      const m = game.marble;
      if (m.state === 'rolling') {
        assert.ok(game.onPath, 'the lamp should stay on through the top approach');
        const dx = route[0][0] - m.x, dy = route[0][1] - m.y;
        game.setTilt(tilt(dx, m.vx), tilt(dy, m.vy));
        if (route.length > 1 && Math.hypot(dx, dy) < 7 && Math.hypot(m.vx, m.vy) < 35) route.shift();
      }
      game.stepN(4);
    }
    assert.deepEqual(game.results, [{ cup: 2, points: 2, onPath: true }]);
  }
});

test('Classic cup 2 still accepts a marble rolling in from the side', () => {
  const game = maze.createGame();
  game.launch();
  let approachedFromLeft = false;
  for (let frame = 0; frame < 600 && !game.results.length; frame++) {
    const tilt = maze.autopilot(game, 2);
    game.setTilt(tilt.x, tilt.y);
    game.stepN(4);
    if (game.marble.x < 200 && game.marble.y > 300) approachedFromLeft = true;
  }
  assert.ok(approachedFromLeft);
  assert.deepEqual(game.results, [{ cup: 2, points: 2, onPath: true }]);
});

test('Entering 2 without following the path still scores zero', () => {
  const game = maze.createGame();
  game.place(300, 175, 0, 220);
  game.stepN(800);
  assert.deepEqual(game.results, [{ cup: 2, points: 0, onPath: false }]);
});
