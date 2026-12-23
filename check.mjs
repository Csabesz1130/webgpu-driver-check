// Applies the pass rules written in README.md to results/128.json and
// results/256.json. Exit code 0 only if every rule holds.
import { readFileSync, writeFileSync } from 'node:fs';
import { input, shaders } from './shaders.mjs';

const WIDTHS = [128, 256];
const runs = Object.fromEntries(WIDTHS.map((w) => [w, JSON.parse(readFileSync(`results/${w}.json`, 'utf8'))]));
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const clean = (r) => r.output && r.errors.length === 0;
const rules = [];
const rule = (name, pass, detail) => rules.push({ name, pass, detail });

rule('1. subgroups exposed at both widths', WIDTHS.every((w) => runs[w].adapter.hasSubgroups),
  WIDTHS.map((w) => `${w}: ${runs[w].adapter.hasSubgroups}`).join(', '));

const sizes = Object.fromEntries(WIDTHS.map((w) => [w, [...new Set(runs[w].shaders.probe.flatMap((r) => (clean(r) ? r.output.map((v) => v >>> 24) : ['error'])))]]));
rule('2. shaders read back sizes 4 and 8', same(sizes[128], [4]) && same(sizes[256], [8]), JSON.stringify(sizes));

let ok = 0, total = 0;
const bad = [];
for (const s of shaders.filter((x) => x.portable)) {
  const want = Array.from(s.expected(input));
  for (const w of WIDTHS) runs[w].shaders[s.name].forEach((r, k) => {
    total++;
    if (clean(r) && same(r.output, want)) ok++;
    else bad.push(`${s.name} width ${w} repeat ${k}: ${r.errors[0] ?? `first difference at ${r.output.findIndex((v, i) => v !== want[i])}`}`);
  });
}
rule('3. portable shaders give the expected output in 80 of 80 runs', ok === 80 && total === 80, `${ok} of ${total}${bad.length ? '; ' + bad.join(' | ') : ''}`);

const hard = shaders.filter((x) => !x.portable).map((s) => {
  const want = Array.from(s.expected(input));
  const stable = Object.fromEntries(WIDTHS.map((w) => {
    const rs = runs[w].shaders[s.name];
    return [w, rs.every((r) => clean(r) && same(r.output, rs[0].output)) ? rs[0].output : null];
  }));
  return { name: s.name, differ: !!stable[128] && !!stable[256] && !same(stable[128], stable[256]),
    intendedAt8: same(stable[256], want), intendedAt4: same(stable[128], want) };
});
rule('4. both hard-coded shaders differ between the two widths', hard.length === 2 && hard.every((h) => h.differ), JSON.stringify(hard));

// Reported, not a rule: the size each width really used when the shader does not ask for it.
const counted = Object.fromEntries(WIDTHS.map((w) => [w, [...new Set((runs[w].shaders['counted-size'] ?? []).flatMap((r) => r.output ?? ['error']))]]));
console.log('counted subgroup size (diagnostic):', JSON.stringify(counted));

const verdict = { pass: rules.every((r) => r.pass), rules, counted };
writeFileSync('results/verdict.json', JSON.stringify(verdict, null, 2) + '\n');
for (const r of rules) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
console.log(verdict.pass ? '\nALL RULES HOLD' : '\nAT LEAST ONE RULE FAILED');
process.exit(verdict.pass ? 0 : 1);
