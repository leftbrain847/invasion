// Tests the pure game logic in game/index.html (the <script id="logic"> block). No browser needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'game', 'index.html'), 'utf8');
const logic = html.match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const G = new Function(logic + `
return { CONFIG, PADS, makeState, startWave, spawnInvader, step, buildTower, upgradeTower,
  waveCount, tierStats, nodeIndex, neighbors, isExit, pickNext };`)();

// Deterministic random source for repeatable runs.
function seeded(seed) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return x / 0x7fffffff;
  };
}

test('wave size follows base + (n-1) * step and grows every wave', () => {
  const { base, step } = G.CONFIG.waves;
  assert.equal(G.waveCount(1), base);
  assert.equal(G.waveCount(2), base + step);
  assert.equal(G.waveCount(12), base + 11 * step);
  for (let n = 2; n <= G.CONFIG.waves.total; n++) {
    assert.ok(G.waveCount(n) > G.waveCount(n - 1));
  }
});

test('tier 3 beats tier 1 on damage, range and fire rate', () => {
  const t1 = G.tierStats(1), t3 = G.tierStats(3);
  assert.ok(t3.dmg > t1.dmg);
  assert.ok(t3.range > t1.range);
  assert.ok(t3.interval < t1.interval);
});

test('cannon builds for tier 1 cost and upgrades through tiers 2 and 3', () => {
  const s = G.makeState(seeded(1));
  s.gumdrops = 1000;
  assert.equal(G.buildTower(s, 0), true);
  assert.equal(s.towers[0].tier, 1);
  assert.equal(s.gumdrops, 1000 - G.CONFIG.tiers[0].cost);
  assert.equal(G.buildTower(s, 0), false, 'cannot build twice on one pad');
  assert.equal(G.upgradeTower(s, 0), true);
  assert.equal(s.towers[0].tier, 2);
  assert.equal(G.upgradeTower(s, 0), true);
  assert.equal(s.towers[0].tier, 3);
  assert.equal(G.upgradeTower(s, 0), false, 'tier 3 is the top tier');
});

test('building and upgrading need enough gumdrops', () => {
  const s = G.makeState(seeded(2));
  s.gumdrops = G.CONFIG.tiers[0].cost - 1;
  assert.equal(G.buildTower(s, 0), false);
  assert.equal(s.towers[0], null);
});

test('startWave only starts from idle and increments the wave', () => {
  const s = G.makeState(seeded(3));
  assert.equal(G.startWave(s), true);
  assert.equal(s.wave, 1);
  assert.equal(s.status, 'wave');
  assert.equal(s.toSpawn, G.waveCount(1));
  assert.equal(G.startWave(s), false, 'cannot start a second wave while one runs');
});

test('an invader reaching an exit costs one heart', () => {
  const s = G.makeState(seeded(4));
  const exit = G.nodeIndex(...G.CONFIG.exits[0]);
  const from = G.nodeIndex(3, 1);
  s.invaders.push({ id: 99, hp: 3, node: from, next: exit, t: 0.99, visited: [from], gone: false });
  G.step(s, 0.1);
  assert.equal(s.hearts, G.CONFIG.start.hearts - G.CONFIG.invader.leak);
  assert.equal(s.invaders.length, 0);
});

test('reaching 0 hearts ends the game', () => {
  const s = G.makeState(seeded(5));
  s.hearts = 1;
  const exit = G.nodeIndex(...G.CONFIG.exits[0]);
  const from = G.nodeIndex(3, 1);
  s.status = 'wave';
  s.invaders.push({ id: 98, hp: 3, node: from, next: exit, t: 0.99, visited: [from], gone: false });
  G.step(s, 0.1);
  assert.equal(s.hearts, 0);
  assert.equal(s.status, 'over');
});

test('clearing a wave pays the bonus and returns to idle; the last wave wins', () => {
  const s = G.makeState(seeded(6));
  s.status = 'wave';
  s.wave = 3;
  s.toSpawn = 0;
  s.invaders = [];
  const before = s.gumdrops;
  G.step(s, 0.1);
  assert.equal(s.status, 'idle');
  assert.equal(s.gumdrops, before + G.CONFIG.clearBonus);

  s.wave = G.CONFIG.waves.total;
  s.status = 'wave';
  G.step(s, 0.1);
  assert.equal(s.status, 'won');
});

test('every invader leaves the map eventually, whatever the random branches', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = G.makeState(seeded(seed));
    s.hearts = 1e9;
    s.status = 'wave';
    s.toSpawn = 30;
    let steps = 0;
    while ((s.toSpawn > 0 || s.invaders.length > 0) && steps < 200000) {
      G.step(s, 0.05);
      steps += 1;
    }
    assert.equal(s.toSpawn, 0, 'seed ' + seed + ': all invaders spawned');
    assert.equal(s.invaders.length, 0, 'seed ' + seed + ': all invaders left the map');
    assert.ok(steps < 200000, 'seed ' + seed + ': finished in time');
  }
});
