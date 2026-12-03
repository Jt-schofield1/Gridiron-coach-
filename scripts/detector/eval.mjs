#!/usr/bin/env node
/**
 * Accuracy + speed check for the film-room player detector, outside the browser
 * but with the browser's code path: the same model files (src/film/ai/models.ts),
 * the same resize/normalise (toTensor) and decode (decodeDetr) from
 * src/film/ai/preprocess.ts, on onnxruntime-web's WASM backend in Node.
 *
 *   node scripts/detector/eval.mjs --coco=DIR/_annotations.coco.json --name=set \
 *     [--tiers=fast,balanced,accurate] [--norms=imagenet,none] [--threads=1] [--limit=N] \
 *     [--cache=/tmp/models] [--out=results.json] [--proposals=N] [--modelFile=local.onnx] \
 *     [--tiles=off,r1,r2@1920] [--stretch=16:9] [--classmap=classmap.json --label=name]
 *
 * Images are scaled to at most 960 px wide first, like the film pipeline (detectWidth).
 * --tiles compares sliced inference (src/film/ai/tiles.ts, the same code the app runs):
 *   off = one pass on the whole frame; rN = N rows of overlapping square tiles + the full frame;
 *   @W = read the frame at W px wide instead of 960 (what the app does when tiling is on).
 * --stretch=W:H resizes every image to that aspect first (boxes scale with it): for sets that were
 *   squashed to squares on export, to see the frame the way the app would (16:9 film).
 * Diagnostics on stderr: categories, ground-truth box sizes, and recall split by box size.
 * Ground truth = every COCO category except balls and Roboflow's root category.
 * Prints one `RESULT {json}` line per tier x normalisation; --out also writes them to a file.
 * --modelFile + --inputSize + --classmap score a fine-tuned export (training/README.md); --label names it in RESULT.
 * --proposals=N prints the first N images as base64 JPEGs with numbered boxes (for hand-checking labels).
 *
 * Needs Node >= 22.18 (runs the .ts sources with type stripping) and `sharp` (Apache-2.0),
 * which CI installs with `npm i --no-save sharp`.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import * as ort from 'onnxruntime-web'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { TIERS, modelUrl } = await import(join(root, 'src/film/ai/models.ts'))
const { toTensor, decodeDetr, IMAGENET_MEAN, IMAGENET_STD, COCO91_CLASSMAP, COCO80_CLASSMAP } = await import(join(root, 'src/film/ai/preprocess.ts'))
const { detectTiled, tilePasses } = await import(join(root, 'src/film/ai/tiles.ts'))

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d
const cocoPath = arg('coco')
if (!cocoPath) throw new Error('--coco=path/to/_annotations.coco.json is required')
const setName = arg('name', 'set')
const tiers = arg('tiers', 'fast,balanced,accurate').split(',')
const norms = arg('norms', 'imagenet').split(',')
const threads = Number(arg('threads', '1'))
const limit = Number(arg('limit', '0'))
const cacheDir = arg('cache', '/tmp/models')
const proposals = Number(arg('proposals', '0'))
const DETECT_WIDTH = 960
/** tiling modes: off | rN | rN@W */
const tileModes = arg('tiles', 'off').split(',').map((m) => {
  const [rows, w] = m.split('@')
  return { id: m, rows: rows === 'off' ? 0 : Number(rows.replace(/^r/, '')), width: Number(w ?? DETECT_WIDTH) }
})
const IOU = 0.5
const THRESHOLDS = [0.25, 0.35, 0.5]
const APP_THRESHOLD = 0.35

ort.env.wasm.numThreads = threads

// ---------- data
const coco = JSON.parse(readFileSync(cocoPath, 'utf8'))
const imgDir = dirname(cocoPath)
const ignoreCat = new Set(coco.categories.filter((c) => /^(football|ball|sports ball)$/i.test(c.name) || c.supercategory === 'none').map((c) => c.id))
const gtByImage = new Map()
/** iscrowd boxes = "don't care" regions (e.g. spectators in the stands): detections inside them are not counted */
const ignoreByImage = new Map()
for (const a of coco.annotations) {
  if (ignoreCat.has(a.category_id)) continue
  if (a.iscrowd) {
    ignoreByImage.set(a.image_id, [...(ignoreByImage.get(a.image_id) ?? []), a.bbox])
    continue
  }
  const arr = gtByImage.get(a.image_id) ?? []
  arr.push(a.bbox) // x, y, w, h in original pixels
  gtByImage.set(a.image_id, arr)
}
let images = coco.images.filter((im) => existsSync(join(imgDir, im.file_name)))
if (limit) images = images.slice(0, limit)
{
  const n = new Map()
  for (const a of coco.annotations) n.set(a.category_id, (n.get(a.category_id) ?? 0) + 1)
  console.error(`${setName} categories: ${coco.categories.map((c) => `${c.id}:${c.name}${ignoreCat.has(c.id) ? ' (ignored)' : ''}=${n.get(c.id) ?? 0}`).join(', ')}`)
}

const stretch = arg('stretch')?.split(':').map(Number)
async function loadImage(im, maxWidth = DETECT_WIDTH) {
  const srcW = stretch ? Math.round((im.height * stretch[0]) / stretch[1]) : im.width
  const scale = Math.min(1, maxWidth / srcW)
  const width = Math.round(srcW * scale)
  const height = Math.round(im.height * scale)
  const sx = width / im.width
  const sy = height / im.height
  const { data } = await sharp(join(imgDir, im.file_name)).rotate().resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const gt = (gtByImage.get(im.id) ?? []).map(([x, y, w, h]) => ({ x: x * sx, y: y * sy, w: w * sx, h: h * sy }))
  const ignore = (ignoreByImage.get(im.id) ?? []).map(([x, y, w, h]) => ({ x: x * sx, y: y * sy, w: w * sx, h: h * sy }))
  // size buckets stay on the original (un-stretched) pixels: scale = sqrt(sx * sy) keeps area
  return { ignore, px: { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height }, gt, scale: Math.sqrt(sx * sy) }
}

// ---------- models
const modelOverride = arg('modelFile') // a local .onnx (fine-tuned model, smoke tests) used for every tier
// classmap.json written by training/train_rfdetr.py ({"<logit index>": "player"|"referee"|"ball"}); default: COCO
const classMapFile = arg('classmap')
const customMap = classMapFile ? Object.fromEntries(Object.entries(JSON.parse(readFileSync(classMapFile, 'utf8'))).map(([k, v]) => [Number(k), v])) : null
const modelLabel = arg('label')
async function modelFile(tier) {
  if (modelOverride) return modelOverride
  if (tier.path) {
    // a model the app serves itself (public/): the committed file, checked against the catalogue
    const local = join(root, 'public', tier.path)
    if (!existsSync(local) || statSync(local).size !== tier.bytes) throw new Error(`${local} missing or not ${tier.bytes} bytes (models.ts)`)
    return local
  }
  const url = modelUrl(tier)
  const file = join(cacheDir, `${tier.repo.replace('/', '__')}__${tier.file.replace(/\//g, '_')}`)
  if (existsSync(file) && statSync(file).size === tier.bytes) return file
  mkdirSync(cacheDir, { recursive: true })
  const t0 = Date.now()
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
      await pipeline(Readable.fromWeb(res.body), createWriteStream(file))
      break
    } catch (e) {
      if (attempt >= 4) throw e
      console.error(`download attempt ${attempt} failed (${e.cause?.message ?? e.message}); retrying`)
      await new Promise((r) => setTimeout(r, 3000 * attempt))
    }
  }
  const size = statSync(file).size
  console.error(`downloaded ${url} ${(size / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  if (size !== tier.bytes) throw new Error(`size mismatch for ${url}: got ${size}, catalogue says ${tier.bytes}`)
  return file
}

// ---------- metrics
const iou = (a, b) => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const i = ix * iy
  return i / (a.w * a.h + b.w * b.h - i || 1)
}

/** share of box a that lies inside box b */
const ioa = (a, b) => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return (ix * iy) / (a.w * a.h || 1)
}

/**
 * Greedy score-ordered matching at IoU >= 0.5. Returns per-prediction TP flags (sorted by score).
 * Unmatched predictions at least half inside an ignore region are dropped (neither TP nor FP).
 */
function match(preds, gt, ignore = [], used = new Array(gt.length).fill(false)) {
  return [...preds].sort((a, b) => b.score - a.score).map((p) => {
    let best = -1
    let bestIou = IOU
    gt.forEach((g, i) => {
      if (used[i]) return
      const v = iou(p, g)
      if (v >= bestIou) { bestIou = v; best = i }
    })
    if (best >= 0) used[best] = true
    return { score: p.score, tp: best >= 0, ignored: best < 0 && ignore.some((r) => ioa(p, r) >= 0.5) }
  }).filter((m) => !m.ignored)
}

function summarise(perImage, nGt) {
  const all = perImage.flat().sort((a, b) => b.score - a.score)
  const at = {}
  for (const t of THRESHOLDS) {
    const kept = all.filter((p) => p.score >= t)
    const tp = kept.filter((p) => p.tp).length
    at[t] = { recall: nGt ? tp / nGt : 0, precision: kept.length ? tp / kept.length : 0, tp, fp: kept.length - tp, fn: nGt - tp }
  }
  // AP50: all-point interpolated area under the precision/recall curve.
  let tp = 0
  const pr = all.map((p, i) => { if (p.tp) tp++; return { r: tp / (nGt || 1), p: tp / (i + 1) } })
  let ap = 0
  let prevR = 0
  for (let i = 0; i < pr.length; i++) {
    const pMax = Math.max(...pr.slice(i).map((x) => x.p))
    ap += (pr[i].r - prevR) * pMax
    prevR = pr[i].r
  }
  return { at, ap50: ap }
}

/** box size buckets on the ORIGINAL image, COCO-style: small < 32x32 px, medium < 96x96, large above */
const sizeOf = (g, scale) => { const a = (g.w / scale) * (g.h / scale); return a < 32 * 32 ? 'small' : a < 96 * 96 ? 'medium' : 'large' }
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0 }
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

async function drawProposals(im, boxes, gt) {
  const W = 1024
  const s = Math.min(1, W / im.width)
  const svg = `<svg width="${Math.round(im.width * s)}" height="${Math.round(im.height * s)}" xmlns="http://www.w3.org/2000/svg">${gt.map((g) =>
    `<rect x="${g.x * s}" y="${g.y * s}" width="${g.w * s}" height="${g.h * s}" fill="none" stroke="#00ff66" stroke-width="2" stroke-dasharray="4 3"/>`).join('')}${boxes.map((b, i) =>
    `<rect x="${b.x * s}" y="${b.y * s}" width="${b.w * s}" height="${b.h * s}" fill="none" stroke="#ff2a6d" stroke-width="2"/><text x="${b.x * s + 2}" y="${b.y * s + 13}" font-size="14" font-family="sans-serif" font-weight="bold" fill="#ffee00" stroke="#000" stroke-width="0.6">${i}</text>`).join('')}</svg>`
  const buf = await sharp(join(imgDir, im.file_name)).rotate().resize(Math.round(im.width * s)).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 72 }).toBuffer()
  return buf.toString('base64')
}

// ---------- run
const results = []
const nGt = images.reduce((s, im) => s + (gtByImage.get(im.id)?.length ?? 0), 0)
console.error(`${setName}: ${images.length} images, ${nGt} labelled people, threads=${threads}`)
const loadedAt = new Map()
async function loadAll(width) {
  if (!loadedAt.has(width)) {
    const arr = []
    for (const im of images) arr.push({ im, ...(await loadImage(im, width)) })
    loadedAt.set(width, arr)
  }
  return loadedAt.get(width)
}
{
  // ground-truth size diagnostics (fractions of the image, and COCO size buckets on the original)
  const base = await loadAll(DETECT_WIDTH)
  const hs = []; const ws = []; const buckets = { small: 0, medium: 0, large: 0 }; const res = new Map()
  for (const { im, gt, px, scale } of base) {
    res.set(`${im.width}x${im.height}`, (res.get(`${im.width}x${im.height}`) ?? 0) + 1)
    for (const g of gt) { hs.push(g.h / px.height); ws.push(g.w / px.width); buckets[sizeOf(g, scale)]++ }
  }
  const f = (v) => `${(v * 100).toFixed(1)}%`
  console.error(`${setName} resolutions: ${[...res].map(([k, v]) => `${k} x${v}`).join(', ')}`)
  console.error(`${setName} GT box height/frame: p10 ${f(quant(hs, 0.1))}, median ${f(median(hs))}, p90 ${f(quant(hs, 0.9))}; width/frame: p10 ${f(quant(ws, 0.1))}, median ${f(median(ws))}; sizes ${JSON.stringify(buckets)}`)
}

for (const tierId of tiers) {
  const tier = TIERS[tierId]
  const file = await modelFile(tier)
  const t0 = Date.now()
  const session = await ort.InferenceSession.create(file, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  const createMs = Date.now() - t0
  const inName = session.inputNames.includes('pixel_values') ? 'pixel_values' : session.inputNames[0]
  const boxName = session.outputNames.find((n) => n === 'dets' || n === 'pred_boxes') ?? session.outputNames[0]
  const logitName = session.outputNames.find((n) => n === 'labels' || n === 'logits') ?? session.outputNames[1]
  const S = Number(arg('inputSize', tier.inputSize)) // --inputSize only for --modelFile smoke tests
  const buf = new Float32Array(3 * S * S)
  const runOnce = async (px, mean3, std3, timing) => {
    const a = performance.now()
    toTensor(px, S, mean3, std3, buf)
    const b = performance.now()
    const out = await session.run({ [inName]: new ort.Tensor('float32', buf, [1, 3, S, S]) })
    const c = performance.now()
    timing.pre += b - a
    timing.run += c - b
    const bx = out[boxName]
    const lg = out[logitName]
    const C = lg.dims[2]
    const map = customMap ?? (modelOverride ? null : tier.classMap) ?? (C >= 91 ? COCO91_CLASSMAP : COCO80_CLASSMAP)
    // ground truth counts every person on the field (players and officials), so a referee box is a person too
    return decodeDetr(bx.data, lg.data, bx.dims[1], C, map, px.width, px.height, 0.05).filter((d) => d.cls === 'player' || d.cls === 'referee')
  }
  for (const norm of norms) for (const mode of tileModes) {
    const loaded = await loadAll(mode.width)
    const mean3 = norm === 'imagenet' ? IMAGENET_MEAN : [0, 0, 0]
    const std3 = norm === 'imagenet' ? IMAGENET_STD : [1, 1, 1]
    const perImage = []
    const runMs = []
    const preMs = []
    const bySize = { small: [0, 0], medium: [0, 0], large: [0, 0] } // [found, total] at the app threshold
    let shown = 0
    let passes = 1
    for (let k = 0; k < loaded.length; k++) {
      const { im, px, gt, ignore, scale } = loaded[k]
      const timing = { pre: 0, run: 0 }
      const preds = mode.rows
        ? await detectTiled(px, (p) => runOnce(p, mean3, std3, timing), { rows: mode.rows })
        : await runOnce(px, mean3, std3, timing)
      if (mode.rows) passes = tilePasses(px.width, px.height, { rows: mode.rows })
      if (k >= 2 || loaded.length <= 2) { preMs.push(timing.pre); runMs.push(timing.run) } // first two frames are warm-up
      perImage.push(match(preds, gt, ignore))
      const used = new Array(gt.length).fill(false)
      match(preds.filter((p) => p.score >= APP_THRESHOLD), gt, ignore, used)
      gt.forEach((g, i) => { const b = bySize[sizeOf(g, scale)]; b[1]++; if (used[i]) b[0]++ })
      if (shown < proposals) {
        shown++
        const shownBoxes = preds.filter((p) => p.score >= 0.2).sort((p, q) => q.score - p.score)
        const sc = im.width / px.width
        const big = shownBoxes.map((p) => ({ x: p.x * sc, y: p.y * sc, w: p.w * sc, h: p.h * sc, score: p.score }))
        console.log(`PROPOSALS ${JSON.stringify({ file: im.file_name, width: im.width, height: im.height, boxes: big.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h), +p.score.toFixed(2)]) })}`)
        console.log(`IMG ${im.file_name} ${await drawProposals(im, big, gt.map((g) => ({ x: g.x * sc, y: g.y * sc, w: g.w * sc, h: g.h * sc })))}`)
      }
    }
    const sum = summarise(perImage, nGt)
    const r = {
      set: setName, images: loaded.length, people: nGt, tier: tierId, model: modelLabel ?? tier.model, inputSize: S, norm, threads,
      tiles: mode.id, passes, frameWidth: mode.width,
      ap50: +sum.ap50.toFixed(4),
      at: Object.fromEntries(Object.entries(sum.at).map(([t, v]) => [t, { ...v, recall: +v.recall.toFixed(4), precision: +v.precision.toFixed(4) }])),
      app: { threshold: APP_THRESHOLD, ...sum.at[APP_THRESHOLD] },
      recallBySize: Object.fromEntries(Object.entries(bySize).map(([k, [f, t]]) => [k, { recall: t ? +(f / t).toFixed(4) : null, n: t }])),
      ms: { run: +median(runMs).toFixed(1), runMean: +mean(runMs).toFixed(1), preprocess: +median(preMs).toFixed(1), createSession: createMs },
      node: process.version, cpu: (await import('node:os')).cpus()[0]?.model,
    }
    results.push(r)
    console.log(`RESULT ${JSON.stringify(r)}`)
  }
  await session.release()
}
const out = arg('out')
if (out) writeFileSync(out, JSON.stringify(results, null, 1))
