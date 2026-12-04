import { PHI } from '../env/sitePlan.js';

/**
 * Built-in garden scene presets (JSON documents).
 * Curves use Catmull-Rom control points [x, z] in metres.
 */

const creekS = [
  [4.5, -16],
  [6.2, -8],
  [8.5, 0],
  [7.2, 8],
  [9.0, 16],
  [11.5, 28],
  [10.0, 42]
];

const gravelApproach = [
  [3.8, 16],
  [3.2, 12],
  [2.2, 8.5],
  [1.0, 5.5],
  [0.2, 3.0],
  [1.4, 1.8],
  [3.2, 2.8],
  [5.0, 4.8]
];

const stoneToGate = [
  [5.2, 13.5],
  [5.0, 11.5],
  [4.6, 9.8],
  [3.8, 8.2]
];

/** Classic hilltop clearing — matches current zen / φ composition. */
export const PRESET_ZEN_MEADOW = {
  version: 1,
  name: 'Zen Meadow',
  id: 'zen-meadow',
  grove: { count: 2 },
  curves: [
    { id: 'creek', type: 'river', width: 3.8, points: creekS },
    { id: 'sando', type: 'gravelPath', width: 1.7, points: gravelApproach },
    { id: 'gate-walk', type: 'stonyPath', width: 1.0, points: stoneToGate }
  ],
  props: [
    { id: 'torii', kind: 'torii', x: PHI * 3.4, z: PHI * 7.1, yaw: -0.48, scale: 1 },
    { id: 'basin', kind: 'basin', x: -PHI * 2.35, z: PHI * 1.05, yaw: 0.7, scale: 1 },
    { id: 'lantern-path', kind: 'lantern', x: -0.55, z: PHI * 3.4, yaw: 0.5, scale: 1.05 },
    { id: 'lantern-creek', kind: 'lantern', x: PHI * 3.55, z: PHI * 1.55, yaw: -0.9, scale: 0.9 },
    { id: 'rock-a', kind: 'boulder', x: 1.45, z: -1.4, yaw: 0.35, scale: 0.95 },
    { id: 'rock-b', kind: 'boulder', x: 2.2, z: -0.9, yaw: 0.7, scale: 0.7 },
    { id: 'rock-c', kind: 'boulder', x: -PHI * 4.1, z: PHI * 2.0, yaw: -0.55, scale: 1.05 },
    { id: 'rock-rear', kind: 'boulder', x: -2.6, z: -PHI * 3.3, yaw: 1.15, scale: 1.2 }
  ]
};

/** Wide S-curve creek with parallel gravel — inspired by classic stroll gardens. */
export const PRESET_STREAM_WALK = {
  version: 1,
  name: 'Stream Walk',
  id: 'stream-walk',
  grove: { count: 3 },
  curves: [
    {
      id: 'creek',
      type: 'river',
      width: 4.2,
      points: [
        [-2, -18],
        [2, -10],
        [8, -2],
        [10, 8],
        [6, 16],
        [12, 26],
        [14, 40]
      ]
    },
    {
      id: 'gravel',
      type: 'gravelPath',
      width: 2.0,
      points: [
        [0.5, 18],
        [1.5, 12],
        [3.5, 6],
        [5.5, 2],
        [7.5, -2],
        [6.0, -8]
      ]
    },
    {
      id: 'pavers',
      type: 'stonyPath',
      width: 1.1,
      points: [
        [4.5, 14],
        [5.5, 10],
        [7.0, 6],
        [8.5, 3]
      ]
    }
  ],
  props: [
    { id: 'torii', kind: 'torii', x: 5.2, z: 12.5, yaw: -0.35, scale: 1.05 },
    { id: 'basin', kind: 'basin', x: -3.2, z: 2.5, yaw: 0.4, scale: 1 },
    { id: 'lantern-1', kind: 'lantern', x: 2.8, z: 7.5, yaw: 0.2, scale: 1 },
    { id: 'lantern-2', kind: 'lantern', x: 8.2, z: 4.0, yaw: -1.0, scale: 0.85 },
    { id: 'lantern-3', kind: 'lantern', x: -1.5, z: 5.0, yaw: 0.8, scale: 0.95 },
    { id: 'rock-1', kind: 'boulder', x: 9.5, z: 1.5, yaw: 0.2, scale: 1.1 },
    { id: 'rock-2', kind: 'boulder', x: 0.8, z: -2.5, yaw: 1.0, scale: 0.85 },
    { id: 'rock-3', kind: 'boulder', x: -5.5, z: 4.0, yaw: -0.3, scale: 1.0 },
    { id: 'rock-4', kind: 'boulder', x: 4.0, z: -4.0, yaw: 0.6, scale: 0.75 }
  ]
};

/** Compact courtyard — short paths, tight creek arc, fewer props. */
export const PRESET_COURTYARD = {
  version: 1,
  name: 'Courtyard',
  id: 'courtyard',
  grove: { count: 1 },
  curves: [
    {
      id: 'creek',
      type: 'river',
      width: 2.8,
      points: [
        [9, -10],
        [10, -2],
        [8, 6],
        [11, 14],
        [12, 24]
      ]
    },
    {
      id: 'gravel',
      type: 'gravelPath',
      width: 1.4,
      points: [
        [2.5, 10],
        [1.5, 6],
        [0.5, 3],
        [1.2, 1.2],
        [2.8, 1.8]
      ]
    },
    {
      id: 'pavers',
      type: 'stonyPath',
      width: 0.85,
      points: [
        [3.5, 9.5],
        [3.0, 7.0],
        [2.2, 5.0]
      ]
    }
  ],
  props: [
    { id: 'torii', kind: 'torii', x: 3.2, z: 9.0, yaw: -0.25, scale: 0.9 },
    { id: 'basin', kind: 'basin', x: -2.8, z: 1.5, yaw: 0.9, scale: 0.95 },
    { id: 'lantern', kind: 'lantern', x: 0.2, z: 4.2, yaw: 0.4, scale: 1 },
    { id: 'rock-1', kind: 'boulder', x: 1.8, z: -1.2, yaw: 0.4, scale: 0.9 },
    { id: 'rock-2', kind: 'boulder', x: -4.0, z: 3.0, yaw: -0.6, scale: 1.0 }
  ]
};

/** Open grove — emphasis on tree alley, subtle creek far right. */
export const PRESET_GROVE_ALLEY = {
  version: 1,
  name: 'Grove Alley',
  id: 'grove-alley',
  grove: { count: 3 },
  curves: [
    {
      id: 'creek',
      type: 'river',
      width: 3.2,
      points: [
        [14, -14],
        [15, -4],
        [13, 6],
        [16, 18],
        [15, 34]
      ]
    },
    {
      id: 'gravel',
      type: 'gravelPath',
      width: 1.5,
      points: [
        [-2, 14],
        [-1, 9],
        [0, 5],
        [0.5, 2],
        [-1, -2],
        [-4, -5]
      ]
    },
    {
      id: 'pavers',
      type: 'stonyPath',
      width: 0.9,
      points: [
        [2, 12],
        [3, 8],
        [4.5, 5],
        [6, 3]
      ]
    }
  ],
  props: [
    { id: 'torii', kind: 'torii', x: 2.5, z: 11.5, yaw: -0.55, scale: 1 },
    { id: 'basin', kind: 'basin', x: -3.5, z: 0.8, yaw: 0.5, scale: 1 },
    { id: 'lantern-1', kind: 'lantern', x: -0.8, z: 6.0, yaw: 0.3, scale: 1 },
    { id: 'lantern-2', kind: 'lantern', x: 5.5, z: 4.5, yaw: -0.7, scale: 0.9 },
    { id: 'rock-1', kind: 'boulder', x: -6, z: 2, yaw: 0.2, scale: 1.1 },
    { id: 'rock-2', kind: 'boulder', x: 2, z: -2, yaw: 0.8, scale: 0.8 },
    { id: 'rock-3', kind: 'boulder', x: 7, z: 2, yaw: -0.4, scale: 0.95 }
  ]
};

export const SCENE_PRESETS = Object.freeze({
  'zen-meadow': PRESET_ZEN_MEADOW,
  'stream-walk': PRESET_STREAM_WALK,
  courtyard: PRESET_COURTYARD,
  'grove-alley': PRESET_GROVE_ALLEY
});

export const SCENE_PRESET_LIST = Object.freeze([
  PRESET_ZEN_MEADOW,
  PRESET_STREAM_WALK,
  PRESET_COURTYARD,
  PRESET_GROVE_ALLEY
]);

export const DEFAULT_SCENE_PRESET_ID = 'zen-meadow';
