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

Not run yet.

## Limits

This says nothing about real GPUs, floating point, subgroup sizes above 8, or subgroup
layouts other than the ones this driver uses.
