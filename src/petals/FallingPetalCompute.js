/**
 * Optional WebGPU compute path for FallingPetalDriftSystem integration.
 * When `navigator.gpu` is unavailable (or init fails), callers keep the CPU integrator.
 *
 * The compute shader advances AIRBORNE petals with gravity + curl-ish wind; ground / fade
 * states stay on the CPU (terrain height + overlap hashing need the host height field).
 */

const WGSL = /* wgsl */ `
struct Params {
  dt: f32,
  time: f32,
  count: u32,
  windX: f32,
  windY: f32,
  windZ: f32,
  swirl: f32,
  fallScale: f32,
  vTerm: f32,
  _pad: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> positions: array<f32>;
@group(0) @binding(2) var<storage, read_write> velocities: array<f32>;
@group(0) @binding(3) var<storage, read> states: array<u32>;

fn hash31(p: vec3f) -> f32 {
  var p3 = fract(p * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn curlNoise(p: vec3f, t: f32) -> vec3f {
  let q = p * 0.35 + vec3f(t * 0.11, t * 0.07, t * 0.09);
  let n0 = hash31(floor(q));
  let n1 = hash31(floor(q) + vec3f(1.0, 0.0, 0.0));
  let n2 = hash31(floor(q) + vec3f(0.0, 1.0, 0.0));
  let n3 = hash31(floor(q) + vec3f(0.0, 0.0, 1.0));
  let f = fract(q);
  let u = f * f * (3.0 - 2.0 * f);
  let hx = mix(n0, n1, u.x);
  let hy = mix(n0, n2, u.y);
  let hz = mix(n0, n3, u.z);
  return normalize(vec3f(hy - hz, hz - hx, hx - hy) + vec3f(0.001));
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.count) { return; }
  // AIR = 1
  if (states[i] != 1u) { return; }

  let ix = i * 3u;
  var pos = vec3f(positions[ix], positions[ix + 1u], positions[ix + 2u]);
  var vel = vec3f(velocities[ix], velocities[ix + 1u], velocities[ix + 2u]);

  let wind = vec3f(params.windX, params.windY, params.windZ);
  let curl = curlNoise(pos, params.time) * params.swirl * 1.8;
  let target = wind + curl;
  vel += (target - vel) * min(1.0, params.dt * 1.15);
  vel.y += -9.81 * params.fallScale * params.dt;
  let spd = length(vel);
  let lim = max(params.vTerm * params.fallScale, 0.2);
  if (spd > lim) { vel *= lim / spd; }
  if (vel.y > -0.12) { vel.y = -0.12; }

  pos += vel * params.dt;
  positions[ix] = pos.x;
  positions[ix + 1u] = pos.y;
  positions[ix + 2u] = pos.z;
  velocities[ix] = vel.x;
  velocities[ix + 1u] = vel.y;
  velocities[ix + 2u] = vel.z;
}
`;

export class FallingPetalCompute {
  constructor() {
    this.ok = false;
    this.backend = 'none';
    this._device = null;
    this._pipeline = null;
    this._bindLayout = null;
    this._count = 0;
    this._posBuf = null;
    this._velBuf = null;
    this._stateBuf = null;
    this._paramBuf = null;
    this._paramData = new ArrayBuffer(40);
    this._paramView = new DataView(this._paramData);
  }

  /** @returns {Promise<boolean>} */
  async init(count) {
    this._count = count;
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      this.backend = 'unavailable';
      return false;
    }
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        this.backend = 'no-adapter';
        return false;
      }
      const device = await adapter.requestDevice();
      const module = device.createShaderModule({ code: WGSL });
      this._bindLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }
        ]
      });
      this._pipeline = device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [this._bindLayout] }),
        compute: { module, entryPoint: 'main' }
      });
      this._device = device;
      this._posBuf = device.createBuffer({
        size: count * 3 * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
      });
      this._velBuf = device.createBuffer({
        size: count * 3 * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
      });
      this._stateBuf = device.createBuffer({
        size: count * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      });
      this._paramBuf = device.createBuffer({
        size: 48,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      this._readPos = device.createBuffer({
        size: count * 3 * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      });
      this._readVel = device.createBuffer({
        size: count * 3 * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      });
      this.ok = true;
      this.backend = 'webgpu';
      return true;
    } catch (err) {
      console.warn('[FallingPetalCompute] init failed, using CPU', err);
      this.backend = 'error';
      this.ok = false;
      return false;
    }
  }

  /**
   * Integrate airborne petals on GPU; writes back into the Float32Arrays.
   * @returns {Promise<boolean>} true if GPU path ran
   */
  async integrate({ positions, velocities, state, dt, time, wind, swirl, fallScale, vTerm }) {
    if (!this.ok || !this._device) return false;
    const device = this._device;
    const n = this._count;
    device.queue.writeBuffer(this._posBuf, 0, positions);
    device.queue.writeBuffer(this._velBuf, 0, velocities);
    // promote Uint8 state → Uint32 for WGSL
    const st = new Uint32Array(n);
    for (let i = 0; i < n; i++) st[i] = state[i];
    device.queue.writeBuffer(this._stateBuf, 0, st);

    const v = this._paramView;
    v.setFloat32(0, dt, true);
    v.setFloat32(4, time, true);
    v.setUint32(8, n, true);
    v.setFloat32(12, wind.x, true);
    v.setFloat32(16, wind.y, true);
    v.setFloat32(20, wind.z, true);
    v.setFloat32(24, swirl, true);
    v.setFloat32(28, fallScale, true);
    v.setFloat32(32, vTerm, true);
    device.queue.writeBuffer(this._paramBuf, 0, this._paramData);

    const bindGroup = device.createBindGroup({
      layout: this._bindLayout,
      entries: [
        { binding: 0, resource: { buffer: this._paramBuf } },
        { binding: 1, resource: { buffer: this._posBuf } },
        { binding: 2, resource: { buffer: this._velBuf } },
        { binding: 3, resource: { buffer: this._stateBuf } }
      ]
    });

    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(n / 64));
    pass.end();
    enc.copyBufferToBuffer(this._posBuf, 0, this._readPos, 0, n * 3 * 4);
    enc.copyBufferToBuffer(this._velBuf, 0, this._readVel, 0, n * 3 * 4);
    device.queue.submit([enc.finish()]);

    await this._readPos.mapAsync(GPUMapMode.READ);
    await this._readVel.mapAsync(GPUMapMode.READ);
    positions.set(new Float32Array(this._readPos.getMappedRange()));
    velocities.set(new Float32Array(this._readVel.getMappedRange()));
    this._readPos.unmap();
    this._readVel.unmap();
    return true;
  }

  dispose() {
    this._posBuf?.destroy();
    this._velBuf?.destroy();
    this._stateBuf?.destroy();
    this._paramBuf?.destroy();
    this._readPos?.destroy();
    this._readVel?.destroy();
    this._device?.destroy?.();
    this.ok = false;
  }
}
