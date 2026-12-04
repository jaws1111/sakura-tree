/**
 * Shadows must survive a tree rebuild (CSM stale-material bug).
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'shadows');

test.use({ channel: 'chrome' });

test('shadows survive tree rebuild', async ({ page }) => {
  test.setTimeout(180_000);
  fs.mkdirSync(OUT, { recursive: true });

  page.on('console', (m) => {
    if (m.text().startsWith('[tel]') || m.type() === 'error') console.log(m.text().slice(0, 400));
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__SAKURA_TEL?.snapshot()?.engine?.bark), null, {
    timeout: 90_000
  });
  await page.waitForTimeout(600);

  const before = await page.evaluate(() => {
    const eng = window.__SAKURA_QC.engine;
    const tel = window.__SAKURA_TEL.snapshot();
    return {
      shadows: tel.engine?.shadows,
      barkCast: eng.barkMesh?.castShadow,
      barkRecv: eng.barkMesh?.receiveShadow,
      barkCsm: Boolean(eng.barkMesh?.material?.userData?.csmBound),
      mossCsm: Boolean(eng.barkMoss?.mesh?.material?.userData?.csmBound),
      lights: (eng.csm?.csm?.lights || []).map((l) => l.castShadow),
      shaderEvents: (tel.events || []).filter((e) => e.kind === 'shader').length
    };
  });
  console.log('BEFORE ' + JSON.stringify(before));

  await page.evaluate(() => window.__SAKURA_QC.setCameraPreset?.('hero'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'before-rebuild.png') });

  // Rebuild once (same path as GUI "grow")
  await page.evaluate(async () => {
    const eng = window.__SAKURA_QC.engine;
    await eng.bakeBarkAsync();
  });
  await page.waitForTimeout(800);

  const after = await page.evaluate(() => {
    const eng = window.__SAKURA_QC.engine;
    const tel = window.__SAKURA_TEL.snapshot();
    let stdUnbound = 0;
    eng.scene.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      if (!o.receiveShadow) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if ((m?.isMeshStandardMaterial || m?.isMeshPhysicalMaterial) && !m.userData?.csmBound) {
          stdUnbound++;
        }
      }
    });
    return {
      shadows: tel.engine?.shadows,
      barkCast: eng.barkMesh?.castShadow,
      barkRecv: eng.barkMesh?.receiveShadow,
      barkCsm: Boolean(eng.barkMesh?.material?.userData?.csmBound),
      mossCsm: Boolean(eng.barkMoss?.mesh?.material?.userData?.csmBound),
      mossTris: eng.barkMoss?.shellTriangles ?? eng.barkMoss?.triangles ?? 0,
      lights: (eng.csm?.csm?.lights || []).map((l) => l.castShadow),
      stdUnbound,
      mapOn: eng.renderer?.shadowMap?.enabled,
      shaderEvents: (tel.events || []).filter((e) => e.kind === 'shader').length,
      petalPrimary: eng.canopy?.material?.uniforms?.uColorPrimary?.value?.getHexString?.(),
      petalCenter: eng.canopy?.material?.uniforms?.uColorCenter?.value?.getHexString?.()
    };
  });
  console.log('AFTER ' + JSON.stringify(after));

  await page.screenshot({ path: path.join(OUT, 'after-rebuild.png') });

  expect(after.mapOn).toBeTruthy();
  expect(after.lights.every(Boolean)).toBeTruthy();
  expect(after.barkCast && after.barkRecv && after.barkCsm).toBeTruthy();
  expect(after.mossCsm).toBeTruthy();
  expect(after.stdUnbound).toBe(0);
  expect(after.shadows?.stdRecvUnbound ?? 1).toBe(0);
  expect(after.shaderEvents).toBe(0);
  // Swapped defaults: primary pale, center pink
  expect(after.petalPrimary).toBe('fff2f7');
  expect(after.petalCenter).toBe('ff8fb8');
});
