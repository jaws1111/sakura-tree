import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'v1.2');

const collectErrors = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
};

const meanLuma = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('#app');
    const off = document.createElement('canvas');
    off.width = 64;
    off.height = 36;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0, 64, 36);
    const d = ctx.getImageData(0, 0, 64, 36).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s / (64 * 36);
  });

async function bootQc(page, query = '') {
  await page.goto(`/?qc=1${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 90_000 });
  // QC mode does not auto-bake: grow the (quick) tree here
  await page.evaluate(() => {
    const e = window.__SAKURA_QC.engine;
    if (!e.barkMesh) e.bakeBark();
  });
}

test.describe('v1.2 environment (QC mode)', () => {
  test('terrain, sky, moss and wind exist; the four times of day render differently', async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(OUT, { recursive: true });
    const errors = collectErrors(page);
    await bootQc(page);
    await page.evaluate(() => window.__SAKURA_QC.setPaused(true));

    const snap = await page.evaluate(() => window.__SAKURA_QC.getSnapshot());
    expect(snap.hasTerrain).toBeTruthy();
    expect(snap.hasAtmosphere).toBeTruthy();
    expect(snap.hasMoss).toBeTruthy();
    expect(snap.mossCushions).toBeGreaterThan(20);
    expect(snap.barkMossTris).toBeGreaterThan(100);

    // landscape: tree on hilltop; near land falls away; only far mountains rise higher
    const relief = await page.evaluate(async () => {
      const mod = await import('/src/env/terrain.js');
      let max = -1e9;
      let valleyMin = 1e9;
      let shoulderMax = -1e9;
      for (let a = 0; a < 360; a += 5) {
        const rad = (a * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        for (let r = 1500; r <= 5500; r += 250) {
          const h = mod.heightAt(c * r, s * r);
          if (h > max) max = h;
        }
        for (let r = 40; r <= 180; r += 20) {
          const h = mod.heightAt(c * r, s * r);
          if (h < valleyMin) valleyMin = h;
          if (h > shoulderMax) shoulderMax = h;
        }
      }
      return { max, valleyMin, shoulderMax, collar: mod.heightAt(0, 0) };
    });
    expect(relief.max).toBeGreaterThan(400); // distant mountains higher than the hill
    expect(relief.valleyMin).toBeLessThan(-8); // land drops away from the summit
    expect(relief.shoulderMax).toBeLessThan(2); // no nearby ridge overtopping the tree hill
    expect(Math.abs(relief.collar)).toBeLessThan(0.5); // flat pad under the tree

    const lumas = {};
    for (const id of ['sunrise', 'day', 'sunset', 'night']) {
      await page.evaluate((n) => window.__SAKURA_QC.setPreset(n), id);
      await page.evaluate(() => window.__SAKURA_QC.setCameraPreset?.('horizon') ?? window.__SAKURA_QC.setCamera(9, 1.6, 13, 0, 3, -40));
      await page.waitForTimeout(500);
      const t = await page.evaluate(() => window.__SAKURA_QC.getSnapshot().time);
      expect(t.period).toBe(id);
      lumas[id] = await meanLuma(page);
      await page.screenshot({ path: path.join(OUT, `time-${id}.png`) });
    }
    expect(lumas.day).toBeGreaterThan(lumas.sunset);
    expect(lumas.day).toBeGreaterThan(lumas.night * 2);
    expect(lumas.night).toBeGreaterThan(2); // moonlit, never pitch black
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('wind sways the crown but not the collar', async ({ page }) => {
    await bootQc(page);
    const res = await page.evaluate(() => {
      const q = window.__SAKURA_QC;
      const top = [];
      const foot = [];
      for (let t = 0; t < 12; t += 0.37) {
        top.push(q.swayAt(0.5, 8, 0.5, t).len);
        foot.push(q.swayAt(0.2, 0.2, 0.2, t).len);
      }
      return { topMax: Math.max(...top), topMin: Math.min(...top), footMax: Math.max(...foot) };
    });
    expect(res.topMax).toBeGreaterThan(0.02); // visible
    expect(res.topMax).toBeLessThan(0.6); // but slight
    expect(res.footMax).toBeLessThan(0.005); // trunk base is pinned
    expect(res.topMax).toBeGreaterThan(res.topMin); // and it moves in time
  });

  test('petals keep falling for a long run', async ({ page }) => {
    test.setTimeout(120_000);
    await bootQc(page);
    await page.evaluate(() => {
      const e = window.__SAKURA_QC.engine;
      e.fallingPetals.emissionRate = 40;
      window.__SAKURA_QC.setPaused(false);
    });
    const samples = [];
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(2500);
      samples.push(await page.evaluate(() => window.__SAKURA_QC.getSnapshot().petals));
    }
    // there is always something in the air, and the shower never dries up
    for (const s of samples.slice(1)) expect(s.airborne).toBeGreaterThan(5);
    const last = samples.at(-1);
    expect(last.airborne + last.ground + last.fading).toBeGreaterThan(30);
  });
});

test.describe('v1.2 control panel', () => {
  test('tabs, tree-size presets, time of day, moss and settings', async ({ page }) => {
    test.setTimeout(240_000);
    fs.mkdirSync(OUT, { recursive: true });
    const errors = collectErrors(page);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 90_000 });
    await page.waitForFunction(() => window.__SAKURA_QC.getSnapshot().bakeDone === true, null, { timeout: 120_000 });

    const panel = page.getByTestId('control-panel');
    await expect(panel).toBeVisible();
    for (const id of ['tree', 'foliage', 'scene', 'ground', 'petals', 'view']) {
      await expect(page.getByTestId(`tab-${id}`)).toBeVisible();
    }

    // ── Tree tab (default) ──
    await expect(page.getByTestId('mesher-select')).toBeVisible();
    await expect(page.getByTestId('mesher-select')).toHaveValue('hybrid');
    await expect(page.getByRole('button', { name: 'Rebuild now' })).toBeVisible();
    await expect(page.getByTestId('tree-cost')).toContainText('9.0 m');

    await page.getByTestId('size-preset-sapling').click();
    await expect(page.getByTestId('tree-cost')).toContainText('4.5 m');
    await page.waitForFunction(
      () => {
        const s = window.__SAKURA_QC.getSnapshot();
        return s.skeletonSize && Math.abs(s.skeletonSize.heightM - 4.5) < 0.3 && s.treeSpec.heightM === 4.5;
      },
      null,
      { timeout: 90_000 }
    );
    const small = await page.evaluate(() => window.__SAKURA_QC.getSnapshot());
    expect(small.barkTris).toBeGreaterThan(5_000);

    console.log('lap: preset sapling done', Date.now());
    // complexity changes the amount of wood
    const nodesAt = (c) =>
      page.evaluate((cx) => {
        const q = window.__SAKURA_QC;
        q.engine.setTreeSpec({ complexity: cx }, { bake: false });
        q.engine.bakeBark();
        return q.engine.skeleton.nodes.length;
      }, c);
    const lo = await nodesAt(0.5);
    const hi = await nodesAt(1.8);
    expect(hi).toBeGreaterThan(lo * 1.3);

    console.log('lap: complexity done', Date.now());
    // back to the hero size
    await page.getByTestId('size-preset-mature').click();
    await page.waitForFunction(
      () => Math.abs((window.__SAKURA_QC.getSnapshot().skeletonSize?.heightM ?? 0) - 9) < 0.3,
      null,
      { timeout: 90_000 }
    );

    console.log('lap: mature done', Date.now());
    // ── Scene tab: times of day ──
    await page.getByTestId('tab-scene').click();
    await page.getByTestId('time-night').click();
    await expect.poll(() => page.evaluate(() => window.__SAKURA_QC.getSnapshot().time.period)).toBe('night');
    await page.getByTestId('time-sunset').click();
    await expect.poll(() => page.evaluate(() => window.__SAKURA_QC.getSnapshot().time.period)).toBe('sunset');
    await page.getByTestId('time-day').click();
    await expect.poll(() => page.evaluate(() => window.__SAKURA_QC.getSnapshot().time.period)).toBe('day');
    await expect(page.getByTestId('clock-label')).toBeVisible();

    // ── Moss tab ──
    await page.getByTestId('tab-ground').click();
    await expect(page.getByTestId('moss-ground')).toBeVisible();
    await expect(page.getByTestId('moss-bark')).toBeVisible();
    await page.getByTestId('moss-bark').fill('0.2');
    await page.getByTestId('moss-bark').fill('1');

    // ── Petals tab ──
    await page.getByTestId('tab-petals').click();
    await expect(page.getByTestId('petal-stats')).toBeVisible();
    await page.getByTestId('petal-burst').click();
    await page.waitForTimeout(1500);
    const air = await page.evaluate(() => window.__SAKURA_QC.getSnapshot().petals.airborne);
    expect(air).toBeGreaterThan(0);

    console.log('lap: petals done', Date.now());
    // ── View tab: settings round trip ──
    await page.getByTestId('tab-view').click();
    await page.getByTestId('settings-save').click();
    await expect(page.getByTestId('settings-msg')).not.toHaveText('');
    await page.getByTestId('settings-reset').click();
    await page.getByTestId('settings-load').click();
    await expect(page.getByTestId('live-stats')).toBeVisible();

    await page.screenshot({ path: path.join(OUT, 'gui.png') });
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
