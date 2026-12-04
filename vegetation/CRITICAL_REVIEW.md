# Critical review — rough polish complete

Playwright: **41 passed**. LOD budgets under 512/128/32 for all 8 assets.

## Rough-item polish (this pass)

| Item | Change |
|------|--------|
| Dark foliage | `foliageMaterial` emissive lift (default + per-asset) |
| Marigold head | Local pom frame at stem tip + cupped petal rings |
| Lavender florets | Cupped `softPetal` instances (not sphere beads) |
| Foxglove pedicels | Thicker tubes (`0.0032` / `0.0022`) |
| Forget-me-not leaves | Stem-tangent seating + emissive lift |
| Fern greens | Brighter primary/secondary + leaflet emissive |
| Viz lighting / wind | Exposure 1.2, fill+rim lights; cached `sampleWind` sway |

## Earlier structural fixes (still in place)

| Issue | Fix |
|-------|-----|
| Flat / boxy petals | Cupped `softPetalGeometry` |
| Parts not on stem | `makeStemCurve` + tip/tangent attachment |
| Fern rachis ≠ leaflets | One curve per frond for tube + pinnae |
| Floating multi-blossoms | Pedicels on forget-me-not & foxglove |
| Broken custom shaders | Safe `MeshStandardMaterial` only |

## Residual (low priority)

- Parent-scene `WIND_GLSL` not bound (viz uses JS root sway).
- Far LOD cards remain simplified silhouettes by design.

Inspect: `/vegetation/?asset=<id>&lod=0`
