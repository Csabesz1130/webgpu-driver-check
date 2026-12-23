// Ten small compute shaders. `portable: true` means the WebGPU spec gives one
// answer whatever the subgroup size or lane layout. The two others hard-code a
// subgroup size of 8 on purpose.
// `expected(input)` is computed in plain JavaScript, independently of any GPU.

export const GROUPS = 4; // workgroups per dispatch
export const WG = 64; // invocations per workgroup
export const N = GROUPS * WG;
export const MARKER = 0xdeadbeef; // fills the output before each run

// Fixed input, spread over the full u32 range so that sums wrap.
export const input = Uint32Array.from({ length: N }, (_, i) => (Math.imul(i + 1, 2654435761) ^ (i << 7)) >>> 0);

const io = `
@group(0) @binding(0) var<storage, read> input: array<u32>;
@group(0) @binding(1) var<storage, read_write> out: array<u32>;`;
const ioAtomic = `
@group(0) @binding(0) var<storage, read> input: array<u32>;
@group(0) @binding(1) var<storage, read_write> out: array<atomic<u32>>;`;

const filled = (v = MARKER) => new Uint32Array(N).fill(v);
const groupOf = (i) => Math.floor(i / WG);
const sum = (xs) => xs.reduce((a, b) => (a + b) >>> 0, 0);
const groupInput = (x, g) => Array.from(x.subarray(g * WG, (g + 1) * WG));

// One value per workgroup, written to out[workgroup]; the rest keeps the marker.
const perGroup = (f) => (x) => {
  const o = filled();
  for (let g = 0; g < GROUPS; g++) o[g] = f(groupInput(x, g), g) >>> 0;
  return o;
};

export const probe = {
  name: 'probe',
  code: `enable subgroups;
${io}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(subgroup_size) size: u32,
        @builtin(subgroup_invocation_id) lane: u32) {
  let first = subgroupBroadcastFirst(id.x);
  out[id.x] = (size << 24u) | (lane << 16u) | (first + (input[0] & 0u));
}`,
};

// Diagnostic, not one of the ten: measures the subgroup size actually used, by
// counting lanes, without mentioning the subgroup_size builtin.
export const counted = {
  name: 'counted-size',
  code: `enable subgroups;
${io}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  out[id.x] = subgroupAdd(1u) + (input[0] & 0u);
}`,
};

export const shaders = [
  {
    name: '01-wrapping-arithmetic', portable: true,
    code: `${io}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let x = input[id.x];
  out[id.x] = (x * 1664525u + 1013904223u) ^ (x >> 13u);
}`,
    expected: (x) => x.map((v) => (((Math.imul(v, 1664525) + 1013904223) >>> 0) ^ (v >>> 13)) >>> 0),
  },
  {
    name: '02-atomic-sum', portable: true,
    init: 0,
    code: `${ioAtomic}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  atomicAdd(&out[0], input[id.x]);
}`,
    expected: (x) => { const o = filled(0); o[0] = sum(Array.from(x)); return o; },
  },
  {
    name: '03-barrier-neighbour-exchange', portable: true,
    code: `${io}
var<workgroup> tmp: array<u32, ${WG}>;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  tmp[i] = input[id.x];
  workgroupBarrier();
  out[id.x] = tmp[(i + 1u) % ${WG}u];
}`,
    expected: (x) => x.map((_, i) => x[groupOf(i) * WG + ((i + 1) % WG)]),
  },
  {
    name: '04-barrier-prefix-sum', portable: true,
    code: `${io}
var<workgroup> a: array<u32, ${WG}>;
var<workgroup> b: array<u32, ${WG}>;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  a[i] = input[id.x];
  for (var step = 1u; step < ${WG}u; step = step * 2u) {
    workgroupBarrier();
    if (i >= step) { b[i] = a[i] + a[i - step]; } else { b[i] = a[i]; }
    workgroupBarrier();
    a[i] = b[i];
  }
  out[id.x] = a[i];
}`,
    expected: (x) => {
      const o = filled();
      for (let i = 0, acc = 0; i < N; i++) { acc = ((i % WG ? acc : 0) + x[i]) >>> 0; o[i] = acc; }
      return o;
    },
  },
  {
    name: '05-uniform-load-broadcast', portable: true,
    code: `${io}
var<workgroup> shared_value: u32;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  if (i == 7u) { shared_value = input[id.x]; }
  let v = workgroupUniformLoad(&shared_value);
  out[id.x] = v + i;
}`,
    expected: (x) => x.map((_, i) => x[groupOf(i) * WG + 7] + (i % WG)),
  },
  {
    name: '06-subgroup-sum', portable: true,
    code: `enable subgroups;
${io}
var<workgroup> total: atomic<u32>;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32,
        @builtin(workgroup_id) wg: vec3u) {
  let part = subgroupAdd(input[id.x]);
  if (subgroupElect()) { atomicAdd(&total, part); }
  workgroupBarrier();
  if (i == 0u) { out[wg.x] = atomicLoad(&total); }
}`,
    expected: perGroup((g) => sum(g)),
  },
  {
    name: '07-subgroup-max', portable: true,
    code: `enable subgroups;
${io}
var<workgroup> best: atomic<u32>;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32,
        @builtin(workgroup_id) wg: vec3u) {
  let part = subgroupMax(input[id.x]);
  atomicMax(&best, part);
  workgroupBarrier();
  if (i == 0u) { out[wg.x] = atomicLoad(&best); }
}`,
    expected: perGroup((g) => Math.max(...g)),
  },
  {
    name: '08-subgroup-ballot-count', portable: true,
    code: `enable subgroups;
${io}
var<workgroup> odd: atomic<u32>;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32,
        @builtin(workgroup_id) wg: vec3u) {
  let bits = countOneBits(subgroupBallot((input[id.x] & 1u) == 1u));
  let n = bits.x + bits.y + bits.z + bits.w;
  if (subgroupElect()) { atomicAdd(&odd, n); }
  workgroupBarrier();
  if (i == 0u) { out[wg.x] = atomicLoad(&odd); }
}`,
    expected: perGroup((g) => g.filter((v) => v & 1).length),
  },
  {
    name: '09-assumes-size-8-row-sum', portable: false,
    code: `enable subgroups;
${io}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let row = subgroupAdd(input[id.x]);
  if (id.x % 8u == 0u) { out[id.x / 8u] = row; }
}`,
    // What the author meant: one sum per row of 8.
    expected: (x) => {
      const o = filled();
      for (let r = 0; r < N / 8; r++) o[r] = sum(Array.from(x.subarray(r * 8, r * 8 + 8)));
      return o;
    },
  },
  {
    name: '10-assumes-size-8-lane-index', portable: false,
    code: `enable subgroups;
${io}
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let lane = subgroupExclusiveAdd(1u);
  out[id.x] = input[(id.x / 8u) * 8u + lane];
}`,
    // What the author meant: every invocation reads its own input element.
    expected: (x) => x.slice(),
  },
];
