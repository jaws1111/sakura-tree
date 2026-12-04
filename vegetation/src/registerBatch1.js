import { register } from './registry.js';
import { ASSET_ID as poppyId, create as createPoppy } from './assets/veg-poppy-01.js';
import { ASSET_ID as marigoldId, create as createMarigold } from './assets/veg-marigold-02.js';
import { ASSET_ID as dandelionId, create as createDandelion } from './assets/veg-dandelion-03.js';
import { ASSET_ID as grassId, create as createGrass } from './assets/veg-meadow-grass-04.js';
import { ASSET_ID as fernId, create as createFern } from './assets/veg-lady-fern-05.js';
import { ASSET_ID as forgetId, create as createForget } from './assets/veg-forget-me-not-07.js';
import { ASSET_ID as lavenderId, create as createLavender } from './assets/veg-lavender-09.js';
import { ASSET_ID as foxgloveId, create as createFoxglove } from './assets/veg-foxglove-19.js';

register(poppyId, createPoppy);
register(marigoldId, createMarigold);
register(dandelionId, createDandelion);
register(grassId, createGrass);
register(fernId, createFern);
register(forgetId, createForget);
register(lavenderId, createLavender);
register(foxgloveId, createFoxglove);
