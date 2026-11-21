# Sakura Tree

Procedural ornamental cherry (Kanzan-class) in SI metres — Three.js + Vite.

## Run

```bash
npm install
npm run dev
```

Mesher checks: `npm run test:mesh` (invariants, ~15 s), `npm run bench:mesher` (v1.0 vs reference vs hybrid), `npm run test:qc` (Playwright).

Or double-click `start.bat` (Windows) to kill stale Vite ports and launch the TUI.

## Highlights

- Space-colonization skeleton with Leonardo radii
- **v1.1 bark mesher**: filleted flood-fill surface nets for thick wood (one closed shell) + swept tubes for twigs, a single draw call; blossom seats come from the exact bark surface. v1.0 marching cubes stays available (`mesher: 'mc'`, GUI → Bark mesher). Benchmarks and rationale: [doc/mesher_v1.1_review.md](doc/mesher_v1.1_review.md)
- **v1.2 environment**: time-of-day sky/atmosphere, rolling-hill landscape with the tree on a crest and taller distant mountains, moss, multi-scale wind swirl, size/complexity presets (bonsai → ancient)
- Cinematic camera moods (serene / macro / horizon / flyby / tour…) — `[C]` toggle, `[` `]` cycle; FPS/draw/cull HUD — `[F]`
- Dense canopy on thin twigs with peduncle pockets; long-lived ground petal carpet
- Shared blossom mesh/material (edge-fade shader) for canopy + falling petals
- Analysis GUI: bake quality, foliage, time of day, tree size, cinematic, ground
- Post FX: gentle bloom, sunrise/sunset god rays, SMAA (View → Post FX)
- Blossoms/petals sample the sun shadow map (receive + mutual contact); SDF petal shadows
- Roadmap / further work: [doc/threejs_quality_performance.md](doc/threejs_quality_performance.md)
