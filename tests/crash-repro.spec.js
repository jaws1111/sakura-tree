/**
 * Read in-app telemetry, then shoot the live frame for visual control.
 * System Chrome: the sandbox Playwright build is not installed.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('qc-artifacts', 'telemetry');

test.use({ channel: 'chrome' });

test('read telemetry and capture the frame', async ({ page }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(OUT, { recursive: true });

  const consoleLines = [];
  page.on('console', (m) => {
    const line = `[${m.type()}] ${m.text().slice(0, 700)}`;
    consoleLines.push(line);
    if (m.text().startsWith('[tel]') || m.type() === 'error' || m.type() === 'pageerror') {
      console.log(line);
    }
  });
  page.on('pageerror', (e) => {
    const line = `[pageerror] ${String(e.stack || e).slice(0, 1500)}`;
    consoleLines.push(line);
    console.log(line);
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForFunction(() => typeof window.__SAKURA_TEL?.snapshot === 'function', null, {
    timeout: 20_000
  });
  await page.waitForFunction(() => window.__SAKURA_QC?.ready === true, null, { timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__SAKURA_TEL.snapshot()?.engine?.bark), null, {
    timeout: 90_000
  });
  await page.waitForTimeout(1000);

  const snap = await page.evaluate(() => window.__SAKURA_TEL.snapshot());
  const shaderEvents = (snap.events || []).filter((e) => e.kind === 'shader');
  console.log(
    'STATUS ' +
      JSON.stringify({
        badPrograms: snap.badPrograms,
        glError: snap.glError,
        lastError: snap.lastError,
        engine: snap.engine,
        shaderEvents: shaderEvents.map((e) => e.text.slice(0, 240))
      })
  );

  expect(snap.badPrograms, 'no failed GL programs').toBe(0);
  expect(shaderEvents, 'no shader compile failures in __SAKURA_TEL').toEqual([]);
  expect(snap.engine?.blossomCompiled, 'blossom program linked').toBeTruthy();
  expect(snap.engine?.canopy ?? 0, 'blossoms placed').toBeGreaterThan(500);
  if (snap.engine?.packing) {
    expect(snap.engine.packing.fill, 'packing fill').toBeGreaterThan(0.8);
  }

  await page.evaluate(() => {
    window.__SAKURA_QC.setPreset?.('day');
    window.__SAKURA_QC.setCameraPreset?.('under');
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, '05-under.png') });

  await page.evaluate(() => window.__SAKURA_QC.setCameraPreset?.('hero'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, '04-hero.png') });

  fs.writeFileSync(
    path.join(OUT, 'report.json'),
    JSON.stringify(
      {
        snap,
        consoleLines: consoleLines.filter((l) => /tel|error|shader/i.test(l)).slice(-60)
      },
      null,
      2
    )
  );
});
