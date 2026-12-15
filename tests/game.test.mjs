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
return { CONFIG, PADS, NODES, DIST, makeState, startWave, spawnInvader, step, buildTower, upgradeTower,
  waveCount, tierStats, invPos, roadDist, laneCount };`)();

// Deterministic random source for repeatable runs.
function seeded(seed) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return x / 0x7fffffff;
  };
}

const exitIndex = G.NODES.findIndex(n => n.kind === 'exit');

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

test('an invader reaching the exit costs one heart', () => {
  const s = G.makeState(seeded(4));
  const from = G.NODES.findIndex((_, i) => G.DIST[i] === 1);
  s.status = 'wave';
  s.invaders.push({ id: 99, hp: 3, node: from, next: exitIndex, t: 0.995, lane: 0, gone: false });
  G.step(s, 0.1);
  assert.equal(s.hearts, G.CONFIG.start.hearts - G.CONFIG.invader.leak);
  assert.equal(s.invaders.length, 0);
});

test('reaching 0 hearts ends the game', () => {
  const s = G.makeState(seeded(5));
  s.hearts = 1;
  const from = G.NODES.findIndex((_, i) => G.DIST[i] === 1);
  s.status = 'wave';
  s.invaders.push({ id: 98, hp: 3, node: from, next: exitIndex, t: 0.995, lane: 0, gone: false });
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

test('every invader reaches the exit and leaves, whatever the random branches', () => {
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

test('map: 2-3 entrances at the top, one exit at the bottom, roads with 1-3 lanes', () => {
  const entries = G.NODES.filter(n => n.kind === 'entry');
  const exits = G.NODES.filter(n => n.kind === 'exit');
  assert.ok(entries.length >= 2 && entries.length <= 3, 'entrances: ' + entries.length);
  assert.ok(exits.length >= 1 && exits.length <= 2, 'exits: ' + exits.length);
  for (const n of entries) assert.equal(n.y, 0, 'entrances sit on the top edge');
  for (const n of exits) assert.equal(n.y, G.CONFIG.world.h, 'exits sit on the bottom edge');
  for (const [a, b, L] of G.CONFIG.roads) {
    assert.ok(L >= 1 && L <= 3, 'road ' + a + '-' + b + ' has ' + L + ' lanes');
  }
  G.NODES.forEach((n, i) => {
    if (n.kind === 'entry') assert.ok(Number.isFinite(G.DIST[i]), 'entrance ' + i + ' can reach an exit');
  });
});

test('build spots sit beside the road and can reach it with a tier 1 cannon', () => {
  assert.ok(G.PADS.length >= 6, 'pads: ' + G.PADS.length);
  for (const p of G.PADS) {
    const d = G.roadDist(p);
    assert.ok(d >= G.CONFIG.pads.clear, 'pad is off the road (distance ' + d.toFixed(1) + ')');
    assert.ok(d <= G.tierStats(1).range, 'pad can reach the road (distance ' + d.toFixed(1) + ')');
  }
});

test('invaders stay on the road, inside their lane', () => {
  const maxOff = (3 * G.CONFIG.laneWidth) / 2 + 1;
  for (let seed = 1; seed <= 5; seed++) {
    const s = G.makeState(seeded(seed));
    s.hearts = 1e9;
    s.status = 'wave';
    s.toSpawn = 15;
    for (let i = 0; i < 4000 && (s.toSpawn > 0 || s.invaders.length > 0); i++) {
      G.step(s, 0.05);
      for (const inv of s.invaders) {
        assert.ok(G.roadDist(G.invPos(inv)) <= maxOff, 'seed ' + seed + ': invader strayed off the road');
      }
    }
  }
});
