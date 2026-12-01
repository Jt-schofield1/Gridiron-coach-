// Subset the Quaternius Universal Animation Library (CC0) into a small GLB for the sim.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { prune, dedup, resample, quantize } from '@gltf-transform/functions'
const [, , src, out] = process.argv
const KEEP = new Set(['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Crouch_Idle_Loop', 'Crouch_Fwd_Loop', 'Push_Loop', 'Death01', 'Hit_Chest', 'Roll', 'Jump_Start', 'Punch_Jab', 'Punch_Cross'])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc = await io.read(src)
const root = doc.getRoot()
for (const a of root.listAnimations()) if (!KEEP.has(a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((s) => s.dispose()); a.dispose() }
// drop the second UV set
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const t1 = p.getAttribute('TEXCOORD_1'); if (t1) { p.setAttribute('TEXCOORD_1', null) } }
// drop scale tracks (all ~1) to save space
for (const a of root.listAnimations()) for (const c of a.listChannels()) if (c.getTargetPath() === 'scale' || /f_|thumb/.test(c.getTargetNode()?.getName() ?? '') || (c.getTargetPath() === 'translation' && c.getTargetNode()?.getName() !== 'DEF-hips')) { c.getSampler().dispose(); c.dispose() }
await doc.transform(resample({ tolerance: 0.0005 }), dedup(), prune({ keepAttributes: false, keepLeaves: false }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), prune())
for (const a of root.listAccessors()) if (!a.listParents().some((p) => p.propertyType !== 'Root')) a.dispose()
for (const acc of root.listAccessors()) for (const s of acc.listParents()) if (s.propertyType === 'AnimationSampler' && !s.listParents().some((p) => p.propertyType === 'AnimationChannel')) s.dispose()
for (const a of root.listAccessors()) if (!a.listParents().some((p) => p.propertyType !== 'Root')) a.dispose()
await io.write(out, doc)
console.log('animations', root.listAnimations().map((a) => a.getName()).join(', '))
