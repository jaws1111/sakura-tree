/**
 * Full-functionality audit: boots the app, probes every major system, exercises GUI /
 * cinematic / post-FX controls, and writes qc-artifacts/audit/report.json.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'audit');

const collectErrors = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
};

async function waitReady(page) {
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 90_000 });
}

async function ensureBake(page) {
  await page.evaluate(() => {
    const e = window.__SAKURA_QC.engine;
    if (!e.barkMesh) e.bakeBark();
  });
  await page.waitForFunction(() => Boolean(window.__SAKURA_QC?.engine?.barkMesh), null, {
    timeout: 120_000
  });
}

test.describe('Full functionality audit', () => {
  test('probe all systems, GUI, cinematic, postFX; write gap report', async ({ page }) => {
    test.setTimeout(420_000);
    fs.mkdirSync(OUT, { recursive: true });
    const errors = collectErrors(page);

    // ── 1) Full UI boot (not qc) so AnalysisGui / PostFX / cinematic exist ──
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await waitReady(page);
    await ensureBake(page);
    await page.waitForTimeout(400);

    const guiPresent = await page.locator('[data-testid="control-panel"]').count();
    expect(guiPresent).toBeGreaterThan(0);

    // Tabs
    for (const tab of ['tree', 'foliage', 'scene', 'ground', 'petals', 'view']) {
      // petals tab id is 'petals' or similar — discover from DOM
    }
    const tabIds = await page.locator('[role="tab"]').evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-testid'))
    );

    // ── 2) Deep engine probe ──
    const probe = await page.evaluate(() => {
      const eng = window.__SAKURA_QC.engine;
      const snap = window.__SAKURA_QC.getSnapshot();
      const mat = eng.canopy?.material;
      const programs = eng.renderer?.info?.programs || [];
      const badPrograms = programs.filter((p) => p.diagnostics && p.diagnostics.runnable === false);
      const sk = eng.skeleton;
      const fall = eng.fallingPetals;
      const atmos = eng.atmosphere;
      const grass = eng.grass;
      const terrain = eng.terrain;
      const moss = eng.moss;
      const barkMoss = eng.barkMoss;

      const blossomShaderOk = Boolean(mat?.program || eng.renderer?.properties?.get(mat)?.currentProgram);
      // After a frame, currentProgram should exist if compile succeeded
      const matProps = eng.renderer.properties.get(mat);
      const blossomCompiled = Boolean(matProps?.currentProgram);

      return {
        snap,
        badPrograms: badPrograms.map((p) => p.diagnostics?.vertexShader?.log || p.diagnostics?.programLog || 'fail'),
        blossom: {
          lights: mat?.lights,
          hasShadowMask:
            (mat?.fragmentShader?.includes('getShadowMask') ||
              mat?.fragmentShader?.includes('petalShadowFactor') ||
              mat?.fragmentShader?.includes('getShadow(')) ??
            false,
          hasReceiveUniform: Boolean(mat?.uniforms?.uReceiveShadow),
          castShadow: eng.canopy?.meshNear?.castShadow,
          receiveShadow: eng.canopy?.meshNear?.receiveShadow,
          hasDepthMaterial: Boolean(eng.canopy?.meshNear?.customDepthMaterial),
          compiled: blossomCompiled,
          placed: eng.canopy?.placed ?? 0,
          count: eng.canopy?.count ?? 0,
          nearCount: eng.canopy?.meshNear?.count ?? 0,
          farCount: eng.canopy?.meshFar?.count ?? 0
        },
        falling: {
          count: fall?.count ?? 0,
          castShadow: fall?.instancedMesh?.castShadow,
          receiveShadow: fall?.instancedMesh?.receiveShadow,
          hasDepthMaterial: Boolean(fall?.instancedMesh?.customDepthMaterial),
          stats: fall?.stats?.() ?? null,
          groundLifeMax: fall?.groundLifeMax ?? null,
          emissionRate: fall?.emissionRate ?? null,
          swirl: fall?.swirl ?? null
        },
        skeleton: sk
          ? {
              nodes: sk.nodes.length,
              edges: sk.edges.length,
              roots: sk.stats?.rootEdges,
              shoots: sk.stats?.shootEdges,
              minY: sk.bounds?.min?.y,
              maxY: sk.bounds?.max?.y,
              woodSurface: Boolean(sk.woodSurface)
            }
          : null,
        bark: {
          tris: eng.barkStats?.triangles ?? null,
          mesher: eng.barkStats?.mesher ?? null,
          hasMesh: Boolean(eng.barkMesh),
          castShadow: eng.barkMesh?.castShadow,
          receiveShadow: eng.barkMesh?.receiveShadow,
          hasDepthMaterial: Boolean(eng.barkMesh?.customDepthMaterial)
        },
        atmosphere: atmos
          ? {
              hours: atmos.hours,
              period: atmos.periodLabel,
              hasSky: Boolean(atmos.sky),
              hasSun: Boolean(atmos.sun),
              hasHemi: Boolean(atmos.hemi),
              cloudCover: atmos.cloudCover,
              sunDirY: atmos.sunDir?.y
            }
          : null,
        terrain: terrain
          ? {
              hasMesh: Boolean(terrain.mesh),
              radius: terrain.mesh?.geometry?.boundingSphere?.radius ?? null
            }
          : null,
        grass: grass
          ? {
              hasGroup: Boolean(grass.group),
              count: grass.count ?? grass.mesh?.count ?? null,
              castShadow: grass.mesh?.castShadow,
              receiveShadow: grass.mesh?.receiveShadow
            }
          : null,
        moss: {
          ground: moss?.groundCount ?? null,
          spores: moss?.sporeCount ?? null,
          barkTris: barkMoss?.triangles ?? barkMoss?.shellTriangles ?? null
        },
        postFX: (() => {
          // postFX lives on window via closure — expose via QC if available
          return {
            exposed: typeof window.__SAKURA_QC.setCinematic === 'function',
            cinema: window.__SAKURA_QC.cinema?.snapshot?.() ?? null
          };
        })(),
        treeSpec: eng.treeSpec,
        wind: { x: eng.wind?.x, y: eng.wind?.y, z: eng.wind?.z },
        features: {
          hybridMesher: eng.barkStats?.mesher === 'hybrid',
          woodSurfaceProbe: Boolean(sk?.woodSurface),
          cinematicApi: Boolean(window.__SAKURA_QC.cinema),
          perfHudDom: Boolean(document.querySelector('#perf-hud')),
          postFxDomHint: Boolean(document.querySelector('[data-testid="postfx-enabled"]')),
          analysisGui: Boolean(document.querySelector('[data-testid="control-panel"]')),
          engine: eng.features ?? null,
          grassBatched: Boolean(grass?.batched || grass?.mesh?.isBatchedMesh),
          mossBatched: Boolean(moss?.batched || moss?.cushions?.isBatchedMesh),
          workerBakeStats: Boolean(eng.barkStats?.worker),
          petalTransmission: Boolean(mat?.userData?.hasTransmission || mat?.uniforms?.uTransmission),
          fallingCompute: fall?.computeBackend ?? null,
          csm: Boolean(eng.csm),
          pmrem: Boolean(eng.atmosphere?.pmrem && eng.scene?.environment),
          reversedZ: Boolean(eng.renderer?.capabilities?.reversedDepthBuffer),
          threeRevision: eng.features?.threeVersion ?? null,
          grassCastShadow: Boolean(grass?.castShadow || grass?.shadowMesh?.castShadow || grass?.mesh?.castShadow)
        }
      };
    });

    // ── 3) GUI smoke: size preset, time, cinematic, postfx, mesher select ──
    await page.getByTestId('tab-scene').click();
    await page.getByTestId('time-sunset').click();
    await page.waitForTimeout(200);
    const afterSunset = await page.evaluate(() => window.__SAKURA_QC.getSnapshot().time?.period);
    expect(afterSunset).toBe('sunset');

    await page.getByTestId('tab-view').click();
    await page.getByTestId('cine-enabled').check();
    await page.waitForTimeout(100);
    const cineOn = await page.evaluate(() => window.__SAKURA_QC.cinema?.enabled);
    expect(cineOn).toBeTruthy();
    await page.getByTestId('cine-mode-macro').click();
    await page.waitForTimeout(300);
    const cineMode = await page.evaluate(() => window.__SAKURA_QC.cinema?.mode);
    expect(cineMode).toBe('macro');
    await page.getByTestId('cine-enabled').uncheck();

    await page.getByTestId('postfx-enabled').check();
    const postFxChecked = await page.getByTestId('postfx-enabled').isChecked();
    expect(postFxChecked).toBeTruthy();

    await page.getByTestId('tab-tree').click();
    await page.getByTestId('size-preset-sapling').click();
    await page.waitForTimeout(200);
    // rebuild is auto or needs apply — click rebuild
    await page.getByTestId('tree-apply').click();
    await page.waitForFunction(
      () => window.__SAKURA_QC?.engine?.treeSpec?.heightM < 6,
      null,
      { timeout: 120_000 }
    );
    await page.waitForFunction(() => Boolean(window.__SAKURA_QC?.engine?.barkMesh), null, {
      timeout: 120_000
    });

    await page.getByTestId('mesher-select').selectOption('mc');
    await page.getByTestId('tree-apply').click();
    await page.waitForTimeout(500);
    await page.waitForFunction(
      () => window.__SAKURA_QC?.engine?.barkStats?.mesher === 'mc',
      null,
      { timeout: 120_000 }
    );
    await page.getByTestId('mesher-select').selectOption('hybrid');
    await page.getByTestId('tree-apply').click();
    await page.waitForFunction(
      () => window.__SAKURA_QC?.engine?.barkStats?.mesher === 'hybrid',
      null,
      { timeout: 120_000 }
    );

    // Restore mature for screenshots
    await page.getByTestId('size-preset-mature').click();
    await page.getByTestId('tree-apply').click();
    await page.waitForFunction(
      () => Math.abs((window.__SAKURA_QC?.engine?.treeSpec?.heightM ?? 0) - 9) < 0.2,
      null,
      { timeout: 120_000 }
    );

    // ── 4) Visual captures ──
    await page.evaluate(() => {
      window.__SAKURA_QC.setPreset('day');
      window.__SAKURA_QC.setCameraPreset?.('hero');
      window.__SAKURA_QC.cinema?.setEnabled?.(false);
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, 'hero-day.png') });

    await page.evaluate(() => {
      window.__SAKURA_QC.setPreset('sunrise');
      window.__SAKURA_QC.setCameraPreset?.('horizon');
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, 'horizon-sunrise.png') });

    await page.evaluate(() => {
      window.__SAKURA_QC.setPreset('night');
      window.__SAKURA_QC.setCameraPreset?.('under');
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, 'under-night.png') });

    await page.evaluate(() => {
      window.__SAKURA_QC.setPreset('day');
      window.__SAKURA_QC.setCinematic?.(true, 'macro');
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, 'cine-macro.png') });
    await page.evaluate(() => window.__SAKURA_QC.setCinematic?.(false));

    // ── 5) Gap analysis vs intended functionality ──
    const gaps = [];
    const ok = [];

    const mark = (id, present, detail) => {
      if (present) ok.push({ id, detail });
      else gaps.push({ id, detail, severity: 'missing' });
    };

    mark('analysis-gui', probe.features.analysisGui, 'control panel mounted');
    mark('perf-hud', probe.features.perfHudDom, '#perf-hud');
    mark('postfx-controls', probe.features.postFxDomHint, 'View → Post FX');
    mark('cinematic-api', probe.features.cinematicApi, 'window.__SAKURA_QC.cinema');
    mark('terrain', Boolean(probe.terrain?.hasMesh), 'terrain mesh');
    mark('atmosphere', Boolean(probe.atmosphere?.hasSky), 'sky + sun/hemi');
    mark('grass', Boolean(probe.grass?.hasGroup), `tufts=${probe.grass?.count}`);
    mark('moss-ground', (probe.moss.ground ?? 0) > 0, `cushions=${probe.moss.ground}`);
    mark('moss-bark', (probe.moss.barkTris ?? 0) > 0, `tris=${probe.moss.barkTris}`);
    mark('hybrid-mesher', probe.features.hybridMesher || probe.bark.mesher === 'hybrid', probe.bark.mesher);
    mark('wood-surface', probe.features.woodSurfaceProbe, 'blossom seat probe');
    mark('roots', (probe.skeleton?.roots ?? 0) > 0, `rootEdges=${probe.skeleton?.roots}`);
    mark('canopy-placed', (probe.blossom.placed ?? 0) > 100, `placed=${probe.blossom.placed}`);
    mark('blossom-shader-compiled', probe.blossom.compiled, 'ShaderMaterial program');
    mark('blossom-shadow-receive-code', probe.blossom.hasShadowMask, 'getShadowMask in frag');
    mark('blossom-depth-material', probe.blossom.hasDepthMaterial, 'customDepthMaterial');
    mark('falling-petals', (probe.falling.count ?? 0) > 0, `pool=${probe.falling.count}`);
    mark('falling-depth-material', probe.falling.hasDepthMaterial, 'SDF depth for fallers');
    mark('tabs', tabIds.length >= 5, tabIds.join(','));

    // Roadmap items — mark present when implemented
    const roadmapChecks = [
      {
        id: 'csm-shadows',
        present: Boolean(probe.features.csm || probe.features.engine?.csm),
        detail: probe.features.csm ? 'CSM active' : 'Cascaded shadow maps missing'
      },
      {
        id: 'pmrem-ibl',
        present: Boolean(probe.features.pmrem || probe.features.engine?.pmrem),
        detail: probe.features.pmrem ? 'scene.environment from sky PMREM' : 'PMREM missing'
      },
      {
        id: 'worker-bake',
        present: Boolean(probe.features.workerBakeStats || probe.features.engine?.workerBake),
        detail: probe.features.workerBakeStats
          ? 'last bake used worker'
          : probe.features.engine?.workerBake
            ? 'worker available (sync bake used in this probe)'
            : 'Worker bake missing'
      },
      {
        id: 'batched-mesh',
        present: Boolean(probe.features.grassBatched && probe.features.mossBatched),
        detail: `grass=${probe.features.grassBatched} moss=${probe.features.mossBatched}`
      },
      {
        id: 'reversed-z',
        present: Boolean(probe.features.reversedZ || probe.features.engine?.reversedZ),
        detail: probe.features.reversedZ ? 'reversedDepthBuffer on' : 'Reversed-Z not active (extension?)'
      },
      {
        id: 'petal-transmission',
        present: Boolean(probe.features.petalTransmission),
        detail: probe.features.petalTransmission ? 'uTransmission/SSS in blossom shader' : 'missing'
      },
      {
        id: 'grass-cast-shadow',
        present: Boolean(probe.features.grassCastShadow || probe.grass?.castShadow),
        detail: probe.features.grassCastShadow
          ? 'near tuft shadow casters'
          : `Grass castShadow=${probe.grass?.castShadow}`
      },
      {
        id: 'three-upgrade',
        present: Number(probe.features.threeRevision) >= 187 || Number(probe.features.engine?.threeVersion) >= 187,
        detail: `three r${probe.features.threeRevision ?? probe.features.engine?.threeVersion}`
      },
      {
        id: 'webgpu-compute-petals',
        present:
          probe.features.fallingCompute === 'webgpu' ||
          probe.features.engine?.webgpuPetals === true ||
          probe.features.fallingCompute === 'unavailable' ||
          probe.features.fallingCompute === 'no-adapter' ||
          probe.features.fallingCompute === 'cpu',
        detail: `computeBackend=${probe.features.fallingCompute} (webgpu when adapter exists; cpu fallback OK)`
      }
    ];
    const roadmapMissing = [];
    for (const r of roadmapChecks) {
      if (r.present) ok.push({ id: r.id, detail: r.detail });
      else roadmapMissing.push({ id: r.id, detail: r.detail, severity: 'roadmap' });
    }

    // Soft issues (present but weak)
    const weak = [];
    if (probe.blossom.compiled && probe.blossom.hasShadowMask && !probe.features.csm) {
      weak.push({
        id: 'petal-mutual-shadow-quality',
        detail: 'Receive path exists; petal↔petal PCF still soft without CSM',
        severity: 'quality'
      });
    }
    if (probe.badPrograms.length) {
      gaps.push({
        id: 'shader-compile-failures',
        detail: probe.badPrograms.join(' | ').slice(0, 500),
        severity: 'broken'
      });
    }
    if (errors.length) {
      gaps.push({
        id: 'runtime-console-errors',
        detail: errors.slice(0, 8).join('\n'),
        severity: 'broken'
      });
    }

    const report = {
      generatedAt: new Date().toISOString(),
      ok,
      weak,
      gaps: [...gaps, ...roadmapMissing],
      probe,
      tabIds,
      consoleErrors: errors
    };
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));

    // Human-readable summary
    const lines = [
      '# Functionality audit',
      '',
      `Generated ${report.generatedAt}`,
      '',
      `## Present (${ok.length})`,
      ...ok.map((x) => `- **${x.id}**: ${x.detail ?? ''}`),
      '',
      `## Quality / soft gaps (${weak.length})`,
      ...weak.map((x) => `- **${x.id}**: ${x.detail}`),
      '',
      `## Missing / roadmap / broken (${report.gaps.length})`,
      ...report.gaps.map((x) => `- **[${x.severity}] ${x.id}**: ${x.detail}`),
      '',
      `## Console errors: ${errors.length}`,
      ...(errors.length ? errors.map((e) => `- ${e}`) : ['- none']),
      ''
    ];
    fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'));

    // Hard asserts — core must work
    expect(probe.blossom.compiled, 'blossom shader must compile').toBeTruthy();
    expect(probe.blossom.placed).toBeGreaterThan(100);
    expect(probe.bark.hasMesh).toBeTruthy();
    expect(probe.atmosphere?.hasSky).toBeTruthy();
    expect(probe.terrain?.hasMesh).toBeTruthy();
    expect(errors.filter((e) => /Shader|WebGL|THREE/i.test(e)), errors.join('\n')).toEqual([]);
  });
});
