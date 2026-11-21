# Vegetation sub-app — master plan

## 1. Goal

Build a reusable `vegetation/` mini-app inside sakura_tree: twenty procedural, instancing-friendly flower/grass/groundcover assets tuned for mid-distance garden/park shots. Colors span the full hue wheel plus whites, silvers, and foliage greens. Every asset is built **part-by-part** into a `THREE.LOD` (near / mid / far) so dense scenes stay cheap at distance.

**Organic form rule:** no square/sharp-corner cards for living tissue. Use `organic.js` (`softPetalGeometry`, `softBladeGeometry`, `curvedStemGeometry`, `softBellGeometry`, `smallBlossomGroup`). Prefer rounded outlines and bent stems. Several catalog entries are **multi-blossom** (forget-me-not, lavender, foxglove, heather, bluebell) with many florets per plant.

## 2. Architecture

```
vegetation/
  MASTER_PLAN.md
  catalog.json
  index.html                  # ?asset=&lod=&part= mini-viz (Vite :5188)
  scene.html                  # meadow sample — all batch-1 in bunches
  src/
    constants.js              # VEG_LOD_TRI_CAP {0:512,1:128,2:32}
    lodParts.js               # PartDef + assembleLodAsset (THREE.LOD)
    AssetSpec.js
    hueBands.js
    registry.js               # id → create(opts)
    viz.js
    scene.js                  # field lighting: shadows, sky IBL, GTAO
    fieldLayout.js            # bunch / drift placements
    assets/<id>.js            # parts[] + create() → assembleLodAsset
  screenshots/
tests/vegetation-qc.spec.js
```

Mount: `/vegetation/` on parent Vite **5188**.

### Recursive part subloop (mandatory per asset)

For each catalog `proceduralParts` entry, run this loop before release:

1. **Research** — silhouette role at near / mid / far.
2. **Design** — Three.js primitive or BufferGeometry recipe per LOD level (far may be a billboard quad or omitted).
3. **Code** — `part.build(level)` only; no whole-plant shortcuts.
4. **Measure** — `countTriangles` ≤ `VEG_LOD_TRI_CAP[level]` for that part, then for the assembled level.
5. **Optimize** — drop segments, merge, or null the part at far; re-measure.
6. **QC** — mini-viz `?asset=<id>&part=<name>&lod=<0|1|2>` + full `THREE.LOD` screenshot.

Then `assembleLodAsset({ parts, lodBias, ... })` wires `THREE.LOD` with distances `VEG_LOD_DIST_M[level] * lodBias`.

**AssetSpec** fields stay as in `catalog.json`. `lodBias` pulls mid/far switches closer (higher = simplify sooner).

| LOD | Cap (tris) | Intent |
|-----|------------|--------|
| 0 near | 512 | Close inspection |
| 1 mid | 128 | Garden framing |
| 2 far | 32 | Mass instances |
## 3. Dependency graph / PR sequence

```mermaid
flowchart TD
  PR00[PR-00 scaffold] --> PR01[PR-01 veg-poppy-01]
  PR00 --> PR02[PR-02 veg-marigold-02]
  PR00 --> PR03[PR-03 veg-dandelion-03]
  PR00 --> PR04[PR-04 veg-meadow-grass-04]
  PR00 --> PR05[PR-05 veg-lady-fern-05]
  PR01 --> GATE{Human review batch 1}
  PR02 --> GATE
  PR03 --> GATE
  PR04 --> GATE
  PR05 --> GATE
  GATE --> PR06[PR-06+ remaining 15 one asset per PR]
```

| PR | Scope | Depends on |
|----|--------|------------|
| PR-00 | `vegetation/index.html` + `AssetSpec` + empty registry + viz + Playwright stub on :5188 | — |
| PR-01 … PR-05 | One batch-1 asset each (mesh + material + instancer + viz route + screenshot) | PR-00 |
| PR-06 … PR-25 | Batch-2 assets `veg-clover-06` … `veg-snowdrop-20` (one per PR) | PR-00 + **human sign-off on batch 1** |

No batch-2 PR merges until batch-1 QC green and operator review recorded in PR comment.

## 4. Catalog (20 assets)

| id | common name | botanical hint | category | hue band | primary hex | visual (one sentence) | batch |
|----|-------------|----------------|----------|----------|-------------|----------------------|-------|
| veg-poppy-01 | Field poppy | *Papaver rhoeas* | flower | red | `#C41E3A` | Paper-thin red petals with dark basal blotch around a knob stamen read as a warm scarlet disk at mid distance. | 1 |
| veg-marigold-02 | French marigold | *Tagetes patula* | flower | orange | `#E85D04` | Double orange pom with mahogany streaks on short stems; silhouette is a dense hemisphere, easy to instance in beds. | 1 |
| veg-dandelion-03 | Common dandelion | *Taraxacum officinale* | flower | yellow | `#F4D03F` | Single hollow stem supporting a fibonacci seed-head disc of thin yellow ligules with a bright chartreuse center. | 1 |
| veg-meadow-grass-04 | Meadow fescue tuft | *Festuca pratensis* | grass | yellow-green | `#6B8E23` | Nine to twelve tapered blades fanning from a 6 cm crown with subtle height variance and exponential wind bend. | 1 |
| veg-lady-fern-05 | Lady fern | *Athyrium filix-femina* | fern | foliage-green | `#2D6A4F` | Arching bipinnate fronds in a vase silhouette; mid-LOD uses paired delta lobes instead of full pinnae. | 1 |
| veg-clover-06 | White clover patch | *Trifolium repens* | groundcover | green | `#3A7D44` | Low carpet of triple leaflets with occasional white globular blooms on 5 cm stalks for park lawns. | 2 |
| veg-forget-me-not-07 | Forget-me-not | *Myosotis sylvatica* | flower | cyan | `#5DADE2` | Tiny five-petal sky-blue flowers with yellow eye in loose cymes; reads as a cyan sparkle field when instanced. | 2 |
| veg-cornflower-08 | Cornflower | *Centaurea cyanus* | flower | blue | `#4169E1` | Fringed blue ray petals around a darker disk on wiry gray-green stems, classic meadow blue accent. | 2 |
| veg-lavender-09 | English lavender | *Lavandula angustifolia* | shrub | violet | `#7B68EE` | Square purple flower spikes above narrow silver-green linear leaves on a compact 0.35 m mound. | 2 |
| veg-cosmos-10 | Garden cosmos | *Cosmos bipinnatus* | flower | magenta | `#E056FD` | Open saucer bloom with eight broad pink-magenta petals and yellow center on long swaying peduncle. | 2 |
| veg-daisy-11 | Oxeye daisy | *Leucanthemum vulgare* | flower | white | `#F5F5F5` | White ray petals around a golden disk; high contrast neutral for testing exposure and histogram whites. | 2 |
| veg-pampas-12 | Dwarf pampas plume | *Cortaderia selloana* cv. | grass | neutral | `#C4A77D` | Feathery tan inflorescence on stiff culms; late-season accent, low chroma neutral for balance shots. | 2 |
| veg-heather-13 | Scotch heather | *Calluna vulgaris* | shrub | magenta | `#C71585` | Low hummock of scale leaves with massed magenta bell flowers along terminal racemes. | 2 |
| veg-hosta-14 | Plantain lily | *Hosta sieboldiana* | groundcover | blue-green | `#4F7942` | Broad ribbed leaves in a rosette with glaucous blue-green wash; no bloom required at mid LOD. | 2 |
| veg-boxwood-15 | Boxwood globe | *Buxus sempervirens* | shrub | dark-green | `#1B4332` | Tight ellipsoid of tiny leaves for formal garden edging; nearly rigid wind response. | 2 |
| veg-bluebell-16 | English bluebell | *Hyacinthoides non-scripta* | flower | violet-blue | `#6A5ACD` | Drooping one-sided raceme of tubular violet-blue bells on a flexing arching scape. | 2 |
| veg-lambs-ear-17 | Lamb's ear | *Stachys byzantina* | groundcover | silver-neutral | `#B8B8AA` | Fuzzy silver rosette leaves with minimal spike; matte neutral groundcover for path edges. | 2 |
| veg-sedum-18 | Stonecrop mat | *Sedum acre* | groundcover | cyan-green | `#52B788` | Succulent coin leaves in a dense mat with occasional yellow star flowers; chunky low relief. | 2 |
| veg-foxglove-19 | Common foxglove | *Digitalis purpurea* | flower | pink | `#FF69B4` | Tall spike of spotted tubular pink bells with large basal rosette; strong vertical rhythm in borders. | 2 |
| veg-snowdrop-20 | Snowdrop | *Galanthus nivalis* | flower | white-green | `#E8F5E9` | Pendant white tepals with green markings on a short bulbous base; early-spring ground story. | 2 |

## 5. Per-asset QC gates

Each PR that adds an asset must pass `vegetation/tests/vegetation-qc.spec.js` for that `id`:

1. **Mini-viz load** — `GET /vegetation/?asset=<id>` returns 200; WebGL canvas attached.
2. **Screenshot** — `vegetation/screenshots/<id>.png` exists and differs from blank template (pixel hash in test).
3. **Color histogram** — DOM-exported primary albedo sample histogram peak falls inside `hueBands[id].hueMin..hueMax` (HSL hue, wrap-aware for red).
4. **Bounding box** — `mesh.getBoundingBox()` has finite min/max; no NaN; height within `scaleM ± 15%`.
5. **Triangle budget** — prototype geometry `index.count / 3 ≤ VEG_PROTOTYPE_TRI_CAP` (512).

## 6. Batch 1 detail (assets 01–05)

### veg-poppy-01 — Field poppy

Four overlapping quad petals (2×1 segments) with vertex color gradient to `#8B0000` at base; central cone stamen (6 tris) + thin stem (3-segment tube). Instancing: random yaw, slight petal curl via shader. `windResponse: medium`. Anchor for **red** band QC.

### veg-marigold-02 — French marigold

Layered hemisphere: 12 petal quads in two rings, darker `hexSecondary` on outer tips; stem + two small linear leaves. Reads as orange without per-petal physics. Anchor for **orange**.

### veg-dandelion-03 — Common dandelion

One disc of 24 thin ligules (merged instanced planes) + hollow stem; optional LOD drops ligule count to 12. Brightest **yellow** reference for histogram calibration.

### veg-meadow-grass-04 — Meadow fescue tuft

Mirrors parent `grass.js` tuft pattern (9 blades, 6 tris/blade) with slightly wider blade width and `hexPrimary` olive; reuses `exponentialDensity` culling API from parent when embedded. **Grass** archetype for the library.

### veg-lady-fern-05 — Lady fern

Three arching fronds; each frond = stem + 5–7 chevron leaflets (paired triangles). Slight transparency on leaflet tips optional at higher LOD only. **Foliage filler** for understory and spectrum **foliage-green** anchor; `windResponse: medium-high` on leaflet tips.

---

*Assumptions: `VEG_PROTOTYPE_TRI_CAP=512`; mini-viz shares parent Vite on **5188** at `/vegetation/`; wind uniforms may reuse parent `WIND_GLSL` later (batch 1 materials are static MeshStandard).*