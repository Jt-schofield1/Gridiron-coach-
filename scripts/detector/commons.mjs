#!/usr/bin/env node
/**
 * Fetch the public-domain American football photos listed in commons-pd.json
 * from Wikimedia Commons (1280 px thumbnails) and write a COCO file next to them
 * with our hand-checked person boxes, for eval.mjs.
 *
 *   node scripts/detector/commons.mjs --out=/tmp/commons-pd
 *
 * Each file's licence is re-read from Commons at fetch time; anything that is not
 * public domain is skipped. Images are never committed to the repo.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d
const outDir = resolve(arg('out', '/tmp/commons-pd'))
const WIDTH = 1280
const UA = 'gridiron-coach-detector-eval/1.0 (GitHub Actions)'
const list = JSON.parse(readFileSync(join(here, 'commons-pd.json'), 'utf8'))
mkdirSync(outDir, { recursive: true })

const coco = { images: [], annotations: [], categories: [{ id: 1, name: 'person', supercategory: 'person' }], licenses: [{ id: 1, name: 'Public domain' }] }
let annId = 1
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Commons rate-limits bursts ("You are making too many requests"): pace requests and back off. */
async function get(url, as) {
  for (let attempt = 0; ; attempt++) {
    await sleep(attempt ? 2000 * 2 ** attempt : 1200)
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (res.ok) {
      try {
        return as === 'json' ? await res.json() : Buffer.from(await res.arrayBuffer())
      } catch {
        /* rate-limit page instead of JSON: retry */
      }
    }
    if (attempt >= 5) throw new Error(`HTTP ${res.status} after ${attempt + 1} tries: ${url}`)
    console.error(`retry ${attempt + 1} (HTTP ${res.status}) ${url.slice(0, 100)}`)
  }
}
for (const [i, item] of list.images.entries()) {
  const q = new URLSearchParams({ action: 'query', titles: `File:${item.title}`, prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: String(WIDTH), format: 'json' })
  const meta = await get(`https://commons.wikimedia.org/w/api.php?${q}`, 'json')
  const info = Object.values(meta.query.pages)[0]?.imageinfo?.[0]
  const lic = info?.extmetadata?.LicenseShortName?.value ?? ''
  if (!info || !/public domain/i.test(lic)) {
    console.error(`skip (licence "${lic}"): ${item.title}`)
    continue
  }
  const file = `pd-${String(i).padStart(2, '0')}.jpg`
  writeFileSync(join(outDir, file), await get(info.thumburl, 'buffer'))
  const id = i + 1
  coco.images.push({ id, file_name: file, width: info.thumbwidth, height: info.thumbheight, title: item.title, licence: lic, artist: info.extmetadata?.Artist?.value?.replace(/<[^>]+>/g, '') })
  for (const b of item.boxes ?? []) coco.annotations.push({ id: annId++, image_id: id, category_id: 1, bbox: b, area: b[2] * b[3], iscrowd: 0 })
  for (const b of item.ignore ?? []) coco.annotations.push({ id: annId++, image_id: id, category_id: 1, bbox: b, area: b[2] * b[3], iscrowd: 1 })
  console.error(`ok ${file} ${info.thumbwidth}x${info.thumbheight} ${lic}: ${item.title}`)
}
writeFileSync(join(outDir, '_annotations.coco.json'), JSON.stringify(coco))
console.error(`${coco.images.length} images, ${coco.annotations.length} boxes -> ${outDir}`)
