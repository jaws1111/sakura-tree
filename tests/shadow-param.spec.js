/**
 * Reproduce: change trunk height via the same path as the GUI, then check shadows.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'shadows');

test.use({ channel: 'chrome' });

test('trunk height change keeps scene shadows', async ({ page }) => {
  test.setTimeout(180_000);
  fs.mkdirSync(OUT, { recursive: true });

  const telShader = [];
  page.on('console', (m) => {
    const t = m.text();
    if (t.includes('[tel] shader') || t.includes('gl-error')) telShader.push(t.slice(0, 300));
    if (t.startsWith('[tel]') || m.type() === 'error') console.log(t.slice(0, 400));
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__SAKURA_TEL?.snapshot()?.engine?.bark), null, {
    timeout: 90_000
  });
  await page.waitForTimeout(500);

  const probe = async (label) => {
    const data = await page.evaluate(() => {
      const eng = window.__SAKURA_QC.engine;
      const lights = eng.csm?.csm?.lights || [];
      const maps = lights.map((l, i) => ({
        i,
        cast: l.castShadow,
        map: Boolean(l.shadow?.map),
        mapSize: l.shadow?.mapSize?.x,
        bias: l.shadow?.bias,
        intensity: l.intensity,
        posY: l.position?.y,
        pos: l.position ? [l.position.x, l.position.y, l.position.z] : null,
        orthoHalf: l.shadow?.camera ? Math.abs(l.shadow.camera.right) : null
      }));
      const ys = maps.map((m) => m.posY).filter((y) => Number.isFinite(y));
      const ySpread = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
      let stdUnbound = 0;
      const offenders = [];
      eng.scene.traverse((o) => {
        if (!o.isMesh && !o.isInstancedMesh) return;
        if (!o.receiveShadow) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if ((m?.isMeshStandardMaterial || m?.isMeshPhysicalMaterial) && !m.userData?.csmBound) {
            stdUnbound++;
            if (offenders.length < 8) offenders.push(o.name || o.type);
          }
        }
      });
      return {
        mapOn: eng.renderer?.shadowMap?.enabled,
        lights: maps,
        bark: {
          cast: eng.barkMesh?.castShadow,
          recv: eng.barkMesh?.receiveShadow,
          csm: Boolean(eng.barkMesh?.material?.userData?.csmBound)
        },
        cube: (() => {
          let o = null;
          eng.scene.traverse((x) => {
            if (x.name === 'refCube') o = x;
          });
          return o
            ? {
                cast: o.castShadow,
                recv: o.receiveShadow,
                csm: Boolean(o.material?.userData?.csmBound)
              }
            : null;
        })(),
        csmMaxFar: eng.csm?.csm?.maxFar,
        csmMargin: eng.csm?.csm?.lightMargin,
        csmShaders: eng.csm?.csm?.shaders?.size ?? null,
        mainFrustumZ: eng.csm?.csm?.mainFrustum
          ? { zNear: eng.csm.csm.mainFrustum.zNear, zFar: eng.csm.csm.mainFrustum.zFar }
          : null,
        camReversed: Boolean(eng.csm?.csm?.camera?.reversedDepth),
        ySpread,
        stdUnbound,
        offenders,
        fork: eng.treeSpec?.forkYM,
        height: eng.treeSpec?.heightM,
        telShadows: window.__SAKURA_TEL.snapshot()?.engine?.shadows
      };
    });
    console.log(label + ' ' + JSON.stringify(data));
    return data;
  };

  await page.evaluate(() => {
    window.__SAKURA_QC.setPreset?.('day');
    window.__SAKURA_QC.setCameraPreset?.('hero');
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'param-before.png') });
  const before = await probe('BEFORE');

  // Exact GUI rebuildTree path: setTreeSpec(bake:false) then bakeBarkAsync
  await page.evaluate(async () => {
    const eng = window.__SAKURA_QC.engine;
    eng.setTreeSpec({ forkYM: 2.6 }, { bake: false });
    await eng.bakeBarkAsync();
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'param-after-fork.png') });
  const afterFork = await probe('AFTER_FORK');

  // Second change: height (also hits setTreeBounds + possible grass rebuild)
  await page.evaluate(async () => {
    const eng = window.__SAKURA_QC.engine;
    eng.setTreeSpec({ heightM: 9.5, crownRadiusM: 4.2 }, { bake: false });
    await eng.bakeBarkAsync();
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'param-after-height.png') });
  const afterH = await probe('AFTER_HEIGHT');

  fs.writeFileSync(
    path.join(OUT, 'param-report.json'),
    JSON.stringify({ before, afterFork, afterH, telShader }, null, 2)
  );

  for (const s of [afterFork, afterH]) {
    expect(s.mapOn, 'shadowMap enabled').toBeTruthy();
    expect(s.lights.every((l) => l.cast && l.map), 'cascade lights cast with maps').toBeTruthy();
    expect(s.bark.cast && s.bark.recv && s.bark.csm).toBeTruthy();
    expect(s.cube?.cast && s.cube?.recv && s.cube?.csm).toBeTruthy();
    expect(s.stdUnbound, `unbound receivers: ${s.offenders}`).toBe(0);
    expect(s.mainFrustumZ?.zNear, 'reversed-Z CSM near clip').toBe(1);
    expect(s.mainFrustumZ?.zFar, 'reversed-Z CSM far clip').toBe(0);
    // Collapsed cascades (all lights at ~same Y) was the visible failure mode
    expect(s.ySpread, `cascade Y spread after rebuild (${s.ySpread})`).toBeGreaterThan(5);
    expect(
      s.lights.every((l) => l.orthoHalf != null && l.orthoHalf < 200),
      `cascade ortho sizes sane: ${s.lights.map((l) => l.orthoHalf)}`
    ).toBeTruthy();
  }
  expect(telShader, 'no shader/gl errors during param rebuild').toEqual([]);
});
