/**
 * Walk the live scene: cast/receive flags, CSM binding, light shadow state.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'shadows');

test.use({ channel: 'chrome' });

test('shadow cast/receive audit', async ({ page }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(OUT, { recursive: true });

  page.on('console', (m) => {
    if (m.text().startsWith('[tel]') || m.type() === 'error') console.log(m.text().slice(0, 400));
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__SAKURA_TEL?.snapshot()?.engine?.bark), null, {
    timeout: 90_000
  });
  await page.waitForTimeout(800);

  const report = await page.evaluate(() => {
    const eng = window.__SAKURA_QC.engine;
    const scene = eng.scene;
    const csm = eng.csm;
    const rows = [];
    scene.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) {
        if (!mat) continue;
        rows.push({
          name: o.name || o.type,
          type: o.type,
          cast: Boolean(o.castShadow),
          receive: Boolean(o.receiveShadow),
          visible: o.visible,
          count: o.isInstancedMesh ? o.count : 1,
          matType: mat.type,
          matReceive: mat.receiveShadow !== false,
          lights: Boolean(mat.lights),
          csmBound: Boolean(mat.userData?.csmBound),
          depthMat: Boolean(o.customDepthMaterial),
          transparent: Boolean(mat.transparent)
        });
      }
    });

    const lights = (csm?.csm?.lights || eng.sun?.lights || [eng.sun]).map((l, i) => ({
      i,
      castShadow: l?.castShadow,
      mapSize: l?.shadow?.mapSize?.x,
      bias: l?.shadow?.bias,
      normalBias: l?.shadow?.normalBias,
      intensity: l?.intensity,
      map: Boolean(l?.shadow?.map)
    }));

    const missingReceive = rows.filter((r) => r.cast && !r.receive && r.visible);
    const missingCast = rows.filter(
      (r) =>
        r.receive &&
        !r.cast &&
        r.visible &&
        !/terrain|ground|sky|river$|grassBlade|moss/i.test(r.name)
    );
    const standardNoCsm = rows.filter(
      (r) =>
        r.visible &&
        r.receive &&
        /MeshStandard|MeshPhysical/.test(r.matType) &&
        !r.csmBound
    );

    return {
      renderer: {
        shadowMap: eng.renderer?.shadowMap?.enabled,
        type: eng.renderer?.shadowMap?.type,
        reversedZ: Boolean(eng.renderer?.capabilities?.reversedDepthBuffer)
      },
      lights,
      totals: {
        meshes: rows.length,
        casting: rows.filter((r) => r.cast).length,
        receiving: rows.filter((r) => r.receive).length,
        csmBound: rows.filter((r) => r.csmBound).length
      },
      missingReceive,
      missingCastInteresting: missingCast,
      standardNoCsm,
      rows
    };
  });

  fs.writeFileSync(path.join(OUT, 'audit.json'), JSON.stringify(report, null, 2));
  console.log(
    'SHADOW_AUDIT ' +
      JSON.stringify({
        totals: report.totals,
        lights: report.lights,
        missingReceive: report.missingReceive.map((r) => r.name),
        standardNoCsm: report.standardNoCsm.map((r) => `${r.name}:${r.matType}`)
      })
  );

  await page.evaluate(() => {
    // Low sun so casts are long and obvious (noon hides cube/human under themselves)
    window.__SAKURA_QC.setPreset?.('sunrise');
    window.__SAKURA_QC.setCameraPreset?.('hero');
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'hero-sunrise.png') });

  await page.evaluate(() => {
    window.__SAKURA_QC.setTime?.(16);
    window.__SAKURA_QC.setCamera?.(-1.2, 1.8, 5.5, -2.2, 0.8, 3.0);
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'refs-afternoon.png') });

  await page.evaluate(() => {
    window.__SAKURA_QC.setPreset?.('day');
    window.__SAKURA_QC.setCameraPreset?.('hero');
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'hero.png') });

  const flags = await page.evaluate(() => {
    const scene = window.__SAKURA_QC.engine.scene;
    const want = ['refCube', 'refHuman', 'BarkVolume', 'terrain', 'sakura-canopy-lod0', 'fallingPetals'];
    const out = {};
    scene.traverse((o) => {
      if (want.includes(o.name)) {
        out[o.name] = {
          cast: o.castShadow,
          recv: o.receiveShadow,
          csm: Boolean(
            (Array.isArray(o.material) ? o.material[0] : o.material)?.userData?.csmBound
          )
        };
      }
    });
    return { ...out, tel: window.__SAKURA_TEL.snapshot()?.engine?.shadows };
  });
  console.log('FLAGS ' + JSON.stringify(flags));

  expect(report.renderer.shadowMap).toBeTruthy();
  expect(report.lights.every((l) => l.castShadow)).toBeTruthy();
  expect(report.standardNoCsm, 'all standard receivers need CSM binding').toEqual([]);
  expect(report.missingReceive.filter((r) => r.name !== 'grassShadowCasters')).toEqual([]);
  expect(flags.refCube?.cast && flags.refCube?.recv).toBeTruthy();
  expect(flags.refHuman?.cast && flags.refHuman?.recv).toBeTruthy();
  expect(flags.BarkVolume?.cast && flags.BarkVolume?.recv).toBeTruthy();
  expect(flags.tel?.stdRecvUnbound ?? 1).toBe(0);
});
