# Three.js quality & performance roadmap (for Sakura Tree)

Researched against **three.js r187** (current on [threejs.org](https://threejs.org/), 2026-10-30). This project now pins **`three@^0.187.0`**. Official examples: [threejs.org/examples](https://threejs.org/examples/). Migration notes: [Migration Guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide).

Goal: raise visual quality *and* frame time for a scene heavy on **InstancedMesh** (canopy, grass, moss, falling petals), custom ShaderMaterials, a 6 km terrain, and PCF soft shadows.

Perf HUD (`[F]`) reports FPS, update/render split, draw calls, tris, frustum vis/culled — use it when judging each upgrade.

---

## Priority visual enhancements (requested)

These are first-class targets for the next quality pass, not afterthoughts.

### A. Gentle bloom
Soft highlight bloom on back-lit blossoms and the sun disk — never a neon haze.

| Approach | Source |
|---|---|
| `EffectComposer` + `UnrealBloomPass` (low strength/threshold) | [jsm/postprocessing](https://github.com/mrdoob/three.js/tree/master/examples/jsm/postprocessing) |
| Selective / emissive bloom (MRT mask) so only petals + sun glow | WebGPU bloom / lab selective-bloom demos |
| Gate to Beauty / Cinematic; off in QC | project policy |

**Fit:** threshold ~0.85–0.95, strength ~0.15–0.35, radius small. Feed blossom `uBrightBoost` / back-lit translucency into the bright pass so pinks glow without washing the meadow.

### B. Rays of God (crepuscular / light shafts)
Sunrise/sunset shafts through the crown and between hills.

| Approach | Source |
|---|---|
| Shadow-map raymarch godrays (samples sun shadow map) | [three-good-godrays](https://github.com/Ameobea/three-good-godrays) (works with `PCFSoftShadowMap`) |
| Radial-blur “sun shafts” post (cheaper fake) | classic light-shaft / volumetric scattering demos |
| Additive cone shafts (very cheap fake) | volumetric light-shaft demos |

**Fit:** strongest at low sun elevation (already keyed in `atmosphere.js`). Use the **directional sun’s shadow map** so shafts are occluded by trunk + canopy. Keep density low; pair with gentle bloom, not instead of it.

### C. Anti-aliasing (beyond default MSAA)
We already create the renderer with `antialias: true` (MSAA). Distant hills, grass edges, and petal silhouettes still shimmer.

| Approach | When |
|---|---|
| Keep MSAA for beauty orbit | default desktop |
| `SMAAPass` or `FXAAPass` after post stack | when using EffectComposer (MSAA is often lost on the composer RT) |
| `TAARenderPass` / `SSAARenderPass` | cinematic / still shots (costly) |
| Temporal resolve + motion vectors (WebGPU later) | after renderer bump |

**Fit:** once bloom/godrays use a composer, **re-add SMAA as the last pass** — otherwise AA regresses. For horizon shots, SMAA matters more than raising petal tris.

### D. More detailed grass
Current: instanced tufts, no cast shadows, distance density cull (`grass.js`).

| Upgrade | Note |
|---|---|
| Extra blade segments + tip taper LOD (near only) | cheap visual win |
| Wind already multi-scale — add per-blade twist from `sampleWind` eddies | matches petal swirl |
| Cast soft contact shadows only for near tufts (`customDepthMaterial` + alpha) | discourse: ShaderMaterial needs custom depth for alpha casters |
| Clump variation / species tint from `groundMaps` | already have control maps |
| Don’t blanket-raise `grassCount` — raise **near** detail, keep far cheap | PerfHud instance counts |

### E. Smooth distant mountains
Terrain is a polar grid with analytic ridged noise (`terrain.js`). Far rings are coarse (~3.5 % of radius), so ridges stair-step.

| Upgrade | Note |
|---|---|
| Finer far ring spacing or a second low-res mountain shell | more verts only where silhouette needs it |
| Shader-side slope/normal smoothing + longer haze blend | hides geo faceting |
| Reversed-Z (post–r182) for 12 km far plane | less z-fighting on ridges |
| Optional impostor / skyline card beyond ~4 km | extreme cheap |

### F. Advanced sun & atmosphere
Today: procedural sky dome, solar-elevation colour stops, analytic key/hemi, height haze in terrain/grass shaders (`atmosphere.js`).

| Upgrade | Note |
|---|---|
| Physically scaled sun disk + limb darkening in the sky shader | sharper godray source |
| Aerial perspective that matches Rayleigh/Mie curves more closely | especially sunrise pink/orange |
| PMREM from sky → `scene.environment` for bark/moss specular | r181+ GGX VNDF PMREM |
| Volumetric / height fog unified with post shafts | one density model |
| Moon + starfield already present — add soft lunar fill on night blossoms | uses existing `uNight` |

---

## Bug research: why blossoms & petals don’t receive / mutual-shadow

**Symptom:** canopy blossoms and falling petals cast shadows on the **ground** (and bole), but they do **not** darken each other and do **not** receive trunk/canopy shadows on their surfaces — even when the GUI toggles “Blossoms receive shadow” / cast are on.

### Root cause (code)

1. **Lighting is fully custom — shadow maps are never sampled.**  
   `SakuraMaterialFactory` builds a raw `THREE.ShaderMaterial` (`lights` defaults to **false**). The fragment shader lights with uniforms only:

   - `uKeyDir`, `uSunLight`, `uSkyLight` (+ fake contact AO / translucency)

   There are **no** Three.js chunks such as `#include <lights_pars_begin>`, `#include <shadowmap_pars_fragment>`, or `getShadowMask()`.  

   Setting `mesh.receiveShadow = true` on an `InstancedMesh` only tells the renderer the object is *eligible*; the **material shader must actually sample** the shadow map. Ours never does → receive appears broken for blossoms and falling petals.

2. **Cast onto the ground works because the *ground* samples shadows.**  
   Terrain / bole use `MeshStandardMaterial` (with `onBeforeCompile` but still the standard lighting model) and `receiveShadow = true`. The canopy writes the sun’s shadow map via `castShadow` + `customDepthMaterial` (`createSwayDepthMaterial`). Falling petals also `castShadow = true`, so their depth hits the map and darkens Standard materials. That matches “they cast on the ground only.”

3. **Falling petals lack a petal-shaped depth material.**  
   Canopy has a sway-aware `MeshDepthMaterial`. Falling petals do not set `customDepthMaterial` with the petal SDF / alpha discard, so they cast as **opaque cards** (full plane tris). Ground still gets a blob shadow; mutual petal contact would look wrong even after receive is fixed unless depth uses the same SDF discard as the colour pass.

4. **Petal↔petal self-shadowing is a second problem after (1).**  
   Even with shadow sampling wired up:
   - transparent / alpha-tested double-sided instances are prone to shadow acne and “shadow acne through self”;
   - one shadow map sized to the crown (`atmosphere.setTreeBounds`) has limited resolution for hundreds of overlapping petals;
   - Three discourse threads note InstancedMesh + custom ShaderMaterial needs careful `customDepthMaterial` (and historically quirks for receive).

   So fix **receive sampling first**, then tune bias / use a contact-AO or screen-space soft shadow for petal-on-petal rather than expecting crisp PCF self-shadows.

### Fix plan (shadows)

| Step | Work |
|---|---|
| 1 | Add shadow map sampling to the blossom fragment shader (`lights: true` **or** manual `DirectionalLightShadow` uniforms + `getShadowMask()`), multiply `lightTerm` by shadow factor. Keep artistic translucency. |
| 2 | Give falling petals a `customDepthMaterial` that discards outside the petal SDF (and skips sway). |
| 3 | Raise `alphaTest` slightly on depth vs colour to reduce acne; tune `sun.shadow.bias` / `normalBias`. |
| 4 | Optional: cheap screen-space contact shadows for canopy macro instead of full mutual PCF. |
| 5 | Verify GUI cast/receive toggles still drive `InstancedMesh` flags **and** a shader uniform `uReceiveShadow`. |

References: [Cast shadows with ShaderMaterial + alpha](https://discourse.threejs.org/t/cast-shadows-in-shader-material-with-alpha-map/59152), [Add shadows to custom shader / InstancedMesh](https://discourse.threejs.org/t/add-shadows-to-custom-shader-material-instance-mesh/51615), [InstancedMesh receive quirks](https://discourse.threejs.org/t/receive-shadow-doesnt-work-for-all-instances-of-instancedmesh/46362).

---

## Where we are today

| Area | Current | Gap |
|---|---|---|
| Renderer | `WebGLRenderer` r187, reversed-Z, ACES, PCF soft + PostFX | — |
| Blossoms | ShaderMaterial + shadow receive + thin-film transmission | — |
| Shadows | CSM (3 cascades) + petal cascade-0 sample | — |
| Grass | `BatchedMesh` tufts, cast + receive | — |
| Mountains | Analytic ridges, denser far rings, reversed-Z | — |
| Atmosphere | Sky + sun disk + PMREM IBL | — |
| Post | Bloom + god rays + SMAA | — |
| Bake | Web Worker (`bakeWorker.js`) with main-thread fallback | — |
| Petals sim | CPU + optional WebGPU compute | — |

---

## Other high-value Three.js upgrades

### Cascaded shadow maps (CSM)
One map cannot serve bole contact *and* 6 km terrain.  
Examples: [`webgl_shadowmap_csm`](https://threejs.org/examples/#webgl_shadowmap_csm), [`webgpu_shadowmap_csm`](https://threejs.org/examples/#webgpu_shadowmap_csm).

### BatchedMesh / fewer draws
Moss + grass families → `BatchedMesh` (`optimize()`, sort, shadow fixes through r187).  
Examples: [`webgpu_mesh_batch`](https://threejs.org/examples/#webgpu_mesh_batch), [`webgpu_instance_mesh`](https://threejs.org/examples/#webgpu_instance_mesh).

### Reversed-Z for landscape
`far = 12000` needs reversed depth (post–r182 shadow fixes). Don’t combine with logarithmic depth (r187).

### Transmission / thin-film petals (macro only)
[`webgpu_materials_transmission`](https://threejs.org/examples/#webgpu_materials_transmission) — near LOD / cine macro only.

### Three r170 → r187
Physical lighting, BatchedMesh, modern shadows, Timer (Clock deprecated r183), PMREM rewrite, Inspector. Walk the [Migration Guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide). Keep WebGL default; WebGPU opt-in later for compute petals.

### GPU compute petals (WebGPU later)
Move `FallingPetalDriftSystem` integration to storage buffers + indirect draw.

---

## Suggested implementation sequence

1. **Fix blossom/petal shadow receive** — **done** (`lights: true` + `getShadowMask()`, SDF depth for canopy & fallers).
2. **Gentle UnrealBloom + SMAA** — **done** (`src/debug/PostFX.js`; View → Post FX).
3. **God rays** at low sun — **done** (radial bright-pass shafts; strongest at sunrise/sunset).
4. **Advanced sun disk** — **done**. **PMREM** from sky — **done** (`pmremSky.js`).
5. **Grass near-detail + cast** — **done** (BatchedMesh + custom depth).
6. **Smoother mountain silhouette + reversed-Z** — **done**.
7. **CSM** — **done** (`csmShadows.js`, 3 cascades).
8. **Bump Three → r187** — **done**.
9. **BatchedMesh** moss/grass + **worker bake** + **WebGPU compute petals** (with CPU fallback) — **done**.

Each step: PerfHud + `tests/scene-v12.spec.js` + `tests/mesher-v11.spec.js`.

---

## Key official links

- [threejs.org](https://threejs.org/) (r187) · [Examples](https://threejs.org/examples/)
- Post: [UnrealBloomPass / SMAAPass / FXAAPass / GTAOPass](https://github.com/mrdoob/three.js/tree/master/examples/jsm/postprocessing)
- [CSM](https://threejs.org/examples/#webgl_shadowmap_csm) · [SSS](https://threejs.org/examples/#webgpu_postprocessing_sss) · [BatchedMesh](https://threejs.org/examples/#webgpu_mesh_batch) · [Transmission](https://threejs.org/examples/#webgpu_materials_transmission)
- Godrays (community, shadow-map based): [three-good-godrays](https://github.com/Ameobea/three-good-godrays)
- [r187](https://github.com/mrdoob/three.js/releases/tag/r187) · [Migration Guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide)
