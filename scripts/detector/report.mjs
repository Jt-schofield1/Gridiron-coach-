#!/usr/bin/env node
/**
 * Turn eval.mjs results (--out=results.json) into the markdown tables used in
 * docs/detector-eval.md.   node scripts/detector/report.mjs results.json [more.json ...]
 */
import { readFileSync } from 'node:fs'

const rows = process.argv.slice(2).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')))
if (!rows.length) throw new Error('usage: report.mjs results.json')
const pct = (v) => `${(v * 100).toFixed(1)}%`
const sets = [...new Set(rows.map((r) => r.set))]
for (const set of sets) {
  const rs = rows.filter((r) => r.set === set)
  const r0 = rs[0]
  console.log(`### ${set}: ${r0.images} images, ${r0.people} labelled people\n`)
  console.log('| Tier | Model | Input | Norm | Recall @0.35 | Precision @0.35 | Recall @0.25 | Precision @0.25 | Recall @0.5 | Precision @0.5 | AP50 | ms/frame (WASM, 1 thread) |')
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const r of rs) {
    const a = r.at
    console.log(`| ${r.tier} | ${r.model} | ${r.inputSize} | ${r.norm} | ${pct(a['0.35'].recall)} | ${pct(a['0.35'].precision)} | ${pct(a['0.25'].recall)} | ${pct(a['0.25'].precision)} | ${pct(a['0.5'].recall)} | ${pct(a['0.5'].precision)} | ${r.ap50.toFixed(3)} | ${Math.round(r.ms.run)} |`)
  }
  console.log(`\nCPU: ${r0.cpu}, Node ${r0.node}, onnxruntime-web WASM. IoU threshold 0.5.\n`)
}
