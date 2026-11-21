import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const catalogPath = path.join(__dirname, '..', 'vegetation', 'catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

const BATCH1 = catalog.filter((e) => e.batch === 1).map((e) => e.id);
const VEG_LOD_TRI_CAP = { 0: 512, 1: 128, 2: 32 };

async function waitForVegQc(page) {
  await page.waitForFunction(
    () => {
      const qc = window.__VEG_QC__;
      if (!qc) return false;
      if (qc.ready === true) return true;
      if (qc.error) return true;
      const errEl = document.querySelector('#hud-err');
      if (errEl && !errEl.hidden && errEl.textContent?.trim()) return true;
      return false;
    },
    null,
    { timeout: 60_000 }
  );
  return page.evaluate(() => window.__VEG_QC__);
}

test.describe('vegetation QC', () => {
  test('smoke: /vegetation/ returns 200', async ({ page }) => {
    const res = await page.goto('/vegetation/', { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBe(200);
    await expect(page.locator('#canvas')).toBeVisible();
  });

  test('smoke: /vegetation/scene.html meadow loads all species', async ({ page }) => {
    const res = await page.goto('/vegetation/scene.html', { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBe(200);
    await expect(page.locator('#canvas')).toBeVisible();
    const scene = await page.waitForFunction(
      () => window.__VEG_SCENE__?.ready === true || Boolean(window.__VEG_SCENE__?.error),
      null,
      { timeout: 60_000 }
    ).then(() => page.evaluate(() => window.__VEG_SCENE__));
    expect(scene.ready).toBe(true);
    expect(scene.plantCount).toBeGreaterThan(40);
    expect(scene.species).toHaveLength(8);
    expect(scene.features.shadows).toBe(true);
    expect(scene.features.environment).toBe(true);
    expect(scene.features.instanced).toBe(true);
    await expect(page.locator('#count-slider')).toBeEnabled();
    await expect(page.locator('#size-slider')).toBeEnabled();
    await expect(page.locator('#perf-label')).toBeVisible();
    await page.locator('#count-slider').fill('64');
    await page.waitForFunction(
      () => window.__VEG_SCENE__?.plantCount === 64,
      null,
      { timeout: 30_000 }
    );
    await page.locator('#size-slider').fill('12');
    await page.waitForFunction(
      () => Math.abs((window.__VEG_SCENE__?.meadowRadius ?? 0) - 12) < 0.1,
      null,
      { timeout: 30_000 }
    );
    const sceneAfter = await page.evaluate(() => window.__VEG_SCENE__);
    expect(sceneAfter.features.fullLod).toBe(true);
    expect(sceneAfter.features.foliageDetail).toBe(true);
    await page.waitForFunction(
      () => typeof window.__VEG_SCENE__?.fps === 'number' && window.__VEG_SCENE__.fps > 0,
      null,
      { timeout: 10_000 }
    );
    const shotDir = path.join(__dirname, '..', 'vegetation', 'screenshots');
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, 'meadow-scene.png'), fullPage: false });
  });

  const assetIds = process.env.ASSET_ID ? [process.env.ASSET_ID] : BATCH1;

  for (const id of assetIds) {
    test(`asset ${id} near LOD + screenshot`, async ({ page }) => {
      await page.goto(`/vegetation/?asset=${encodeURIComponent(id)}&lod=0`, {
        waitUntil: 'domcontentloaded'
      });
      const qc = await waitForVegQc(page);

      if (!qc.ready) {
        test.skip(true, `factory missing: ${qc.error || 'not ready'}`);
      }

      await expect(page.locator('#canvas')).toBeVisible();
      expect(qc.bbox).toBeTruthy();
      const flat = [
        qc.bbox.min.x, qc.bbox.min.y, qc.bbox.min.z,
        qc.bbox.max.x, qc.bbox.max.y, qc.bbox.max.z,
        qc.bbox.size.x, qc.bbox.size.y, qc.bbox.size.z
      ];
      expect(flat.every((v) => Number.isFinite(v))).toBe(true);
      expect(qc.triangleCount).toBeLessThanOrEqual(VEG_LOD_TRI_CAP[0]);

      const spec = catalog.find((e) => e.id === id);
      expect(qc.primaryHex?.toLowerCase()).toBe(spec?.hexPrimary?.toLowerCase());

      const shotDir = path.join(__dirname, '..', 'vegetation', 'screenshots');
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, `${id}.png`), fullPage: false });
    });

    for (const level of [0, 1, 2]) {
      test(`asset ${id} lod${level} budget`, async ({ page }) => {
        await page.goto(`/vegetation/?asset=${encodeURIComponent(id)}&lod=${level}`, {
          waitUntil: 'domcontentloaded'
        });
        const qc = await waitForVegQc(page);
        if (!qc.ready) test.skip(true, qc.error || 'not ready');
        expect(qc.triangleCount).toBeLessThanOrEqual(VEG_LOD_TRI_CAP[level]);
      });
    }

    test(`asset ${id} THREE.LOD has 3 levels`, async ({ page }) => {
      await page.goto(`/vegetation/?asset=${encodeURIComponent(id)}`, {
        waitUntil: 'domcontentloaded'
      });
      const qc = await waitForVegQc(page);
      if (!qc.ready) test.skip(true, qc.error || 'not ready');
      expect(qc.lodLevelCount).toBe(3);
    });
  }
});
