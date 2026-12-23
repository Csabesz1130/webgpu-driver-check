# webgpu-driver-check

A small check of one question: can a software Vulkan driver in ordinary CI act as an
independent reference for WebGPU compute shaders at more than one subgroup size?

It runs ten small WGSL shaders through [Dawn for Node](https://www.npmjs.com/package/webgpu)
on Mesa's lavapipe, with `LP_NATIVE_VECTOR_WIDTH` set to 128 and then 256, five times each.
Eight shaders are portable: the WebGPU spec gives them one answer whatever the subgroup
size. Two hard-code a subgroup size of 8 on purpose.

## Pass rules

Written before the first run. All four must hold.

1. The adapter exposes `subgroups` at both widths.
2. Shaders read back subgroup sizes 4 (width 128) and 8 (width 256).
3. The portable shaders give the expected integer output in 80 of 80 runs
   (8 shaders x 2 widths x 5 repeats). The expected output is computed in plain JavaScript.
4. Both hard-coded shaders give a different answer at the two widths.

If Dawn cannot do this, the same shaders may be tried once through wgpu on the same driver.
If that fails too, the answer is no.

## Predictions

Also written before the first run: rules 1 to 4 all hold; the hard-coded shaders give the
answer their author meant at width 256 and a wrong one at width 128.

## Setup changes

- 2026-12-23: the first run stopped before any shader ran, because the prebuilt Mesa build
  needs an LLVM version the runner does not have. Switched to Ubuntu's own Mesa package.
  The shaders, pass rules and predictions did not change.

## Results

**All four rules hold, on the third attempt.** Attempt 1 stopped during setup, attempt 2
failed rule 4, attempt 3 passed with Mesa's shader cache turned off.

### Run 3: passed

[Run 51321153229](https://github.com/Csabesz1130/webgpu-driver-check/actions/runs/51321153229),
raw outputs in `evidence/run-3/`. Mesa 25.2.8-0ubuntu0.24.04.5, LLVM 20.1.2, webgpu 0.6.2.

- Subgroup sizes 4 and 8 read back, and also counted without reading `subgroup_size`.
- Portable shaders: 80 of 80 runs gave the expected output.
- Both hard-coded shaders gave the intended answer at width 256 and a different one at 128.

**If you copy this setup, set `MESA_SHADER_CACHE_DISABLE=true`** or use one cache directory
per width. Otherwise the second width can silently reuse code compiled for the first. Rules 1
to 3 all passed in that state; only the deliberately wrong shaders exposed it. This was seen
with the Ubuntu package above. Mesa's main branch, read on 2026-12-23, already hashes the
vector width into its cache key.

### Run 2 (first complete run): FAILED rule 4

[Run 51320565365](https://github.com/Csabesz1130/webgpu-driver-check/actions/runs/51320565365),
raw outputs in `evidence/run-2-rule-4-failed/`. Rules 1 to 3 held. Rule 4 did not: both
hard-coded shaders gave the size-4 answer at width 256 as well.

The probe, which reads `subgroup_size`, did get 8 lanes at width 256. The hard-coded shaders
do not read it. Hypothesis: Mesa's on-disk shader cache reused code compiled in the width-128
step, because its key does not include the width. If so, the width-256 passes of the portable
subgroup shaders in rule 3 were really size-4 runs too.

### Diagnosis (`diagnose.yml`), predictions written before it ran

A diagnostic shader now counts lanes with `subgroupAdd(1u)`, without naming `subgroup_size`.

| Arm | Order | Cache | Predicted counted size at 128 / 256 | Predicted rule 4 |
|---|---|---|---|---|
| A | 128, 256 | shared | 4 / 4 | fail |
| B | 256, 128 | shared | 8 / 8 | fail |
| C | 128, 256 | disabled | 4 / 8 | pass |
| D | 128, 256 | one directory per width | 4 / 8 | pass |

Any other pattern means the hypothesis is wrong.

Outcome: all four arms came out as predicted
([run 51320879300](https://github.com/Csabesz1130/webgpu-driver-check/actions/runs/51320879300),
raw outputs in `evidence/diagnosis/`). The main check now sets `MESA_SHADER_CACHE_DISABLE=true`.
The rules, shaders and expected outputs are unchanged.

## Limits

This says nothing about real GPUs, floating point, subgroup sizes above 8, or subgroup
layouts other than the ones this driver uses.
