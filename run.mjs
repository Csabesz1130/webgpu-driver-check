// Runs the probe and the ten shaders on the installed Vulkan driver and writes
// every raw output to results/<width>.json. It judges nothing; see check.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { create, globals } from 'webgpu';
import { GROUPS, MARKER, N, counted, input, probe, shaders } from './shaders.mjs';

Object.assign(globalThis, globals);
const width = Number(process.env.LP_NATIVE_VECTOR_WIDTH);
if (!width) throw new Error('set LP_NATIVE_VECTOR_WIDTH');
const REPEATS = 5;
const gpu = create(['backend=vulkan']);

async function runOnce(shader) {
  // A new adapter and device each time, so repeats share no pipeline state.
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('no adapter');
  const hasSubgroups = adapter.features.has('subgroups');
  const device = await adapter.requestDevice({ requiredFeatures: hasSubgroups ? ['subgroups'] : [] });
  const errors = [];
  device.addEventListener?.('uncapturederror', (e) => errors.push(e.error.message));
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ code: shader.code });
  const info = await module.getCompilationInfo();
  const messages = [...info.messages].map((m) => `${m.type} ${m.lineNum}: ${m.message}`);
  const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const bytes = N * 4;
  const inBuf = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const outBuf = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(inBuf, 0, input);
  device.queue.writeBuffer(outBuf, 0, new Uint32Array(N).fill(shader.init ?? MARKER));
  const entries = [{ binding: 1, resource: { buffer: outBuf } }, { binding: 0, resource: { buffer: inBuf } }];
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(GROUPS);
  pass.end();
  enc.copyBufferToBuffer(outBuf, 0, read, 0, bytes);
  device.queue.submit([enc.finish()]);
  const scoped = await device.popErrorScope();
  if (scoped) errors.push(scoped.message);
  await read.mapAsync(GPUMapMode.READ);
  const output = Array.from(new Uint32Array(read.getMappedRange().slice(0)));
  read.unmap();
  device.destroy();
  return { output, errors, messages };
}

const adapter = await gpu.requestAdapter();
if (!adapter) throw new Error('no Vulkan adapter found');
const i = adapter.info;
const record = {
  width,
  repeats: REPEATS,
  adapter: {
    vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description,
    subgroupMinSize: i.subgroupMinSize, subgroupMaxSize: i.subgroupMaxSize,
    hasSubgroups: adapter.features.has('subgroups'),
  },
  versions: { node: process.version, webgpu: process.env.WEBGPU_VERSION, mesa: process.env.MESA_VERSION },
  cache: { disabled: process.env.MESA_SHADER_CACHE_DISABLE ?? null, dir: process.env.MESA_SHADER_CACHE_DIR ?? null },
  run: { id: process.env.GITHUB_RUN_ID, commit: process.env.GITHUB_SHA },
  shaders: {},
};
for (const s of [probe, counted, ...shaders]) {
  record.shaders[s.name] = [];
  for (let r = 0; r < REPEATS; r++) {
    try { record.shaders[s.name].push(await runOnce(s)); }
    catch (e) { record.shaders[s.name].push({ output: null, errors: [String(e?.message ?? e)], messages: [] }); }
  }
  const last = record.shaders[s.name].at(-1);
  console.log(s.name, last.errors.length ? `ERROR ${last.errors[0]}` : last.output.slice(0, 8).join(' '));
}
mkdirSync('results', { recursive: true });
writeFileSync(`results/${width}.json`, JSON.stringify(record));
console.log(JSON.stringify(record.adapter));
process.exit(0); // Dawn keeps the event loop alive otherwise.
