#!/usr/bin/env node
/**
 * Download a Roboflow Universe dataset (COCO export) for eval.mjs. Needs a free Roboflow API key
 * (repo secret ROBOFLOW_API_KEY): Universe pages sit behind a browser challenge and the API
 * answers 401 without a key. Only CC BY 4.0 / public-domain sets are allowed; the licence
 * Roboflow reports is checked before downloading. Images are never committed.
 *
 *   ROBOFLOW_API_KEY=... node scripts/detector/roboflow.mjs --project=elexoft/nfl_player_roles_detection --out=/tmp/data/nfl-roles
 *
 * Prints the path of the split to evaluate (test, else valid, else train).
 * Note: written against Roboflow's documented REST API; not yet run here (no key in this repo).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d
const key = process.env.ROBOFLOW_API_KEY
const project = arg('project')
const outDir = resolve(arg('out', `/tmp/data/${project?.replace('/', '__')}`))
if (!key) throw new Error('ROBOFLOW_API_KEY is not set (add a free Roboflow key as a repository secret)')
if (!project) throw new Error('--project=workspace/project is required')

const api = async (path) => {
  const url = `https://api.roboflow.com/${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Roboflow ${res.status} for ${path}: ${JSON.stringify(body).slice(0, 300)}`)
  return body
}

const info = await api(project)
const licence = String(info.project?.license ?? info.license ?? '')
console.error(`${project}: licence "${licence}", ${info.versions?.length ?? 0} versions`)
if (!/cc by 4\.0|public domain|cc0/i.test(licence)) throw new Error(`refusing ${project}: licence "${licence}" is not CC BY 4.0 / public domain`)
const version = arg('version') ?? String(Math.max(...(info.versions ?? []).map((v) => Number(String(v.id).split('/').pop()))))
if (!version || version === '-Infinity') throw new Error(`${project} has no versions`)

// The export may need generating first; poll until Roboflow returns a link.
let link
for (let i = 0; i < 30 && !link; i++) {
  const ex = await api(`${project}/${version}/coco`)
  link = ex.export?.link
  if (!link) await new Promise((r) => setTimeout(r, 5000))
}
if (!link) throw new Error(`no COCO export link for ${project}/${version}`)

mkdirSync(outDir, { recursive: true })
const zip = join(outDir, 'export.zip')
const res = await fetch(link)
if (!res.ok) throw new Error(`export download HTTP ${res.status}`)
writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
execFileSync('unzip', ['-q', '-o', zip, '-d', outDir])
const split = ['test', 'valid', 'train'].map((s) => join(outDir, s, '_annotations.coco.json')).find(existsSync)
if (!split) throw new Error(`no _annotations.coco.json in ${outDir}`)
console.error(`${project} v${version} -> ${split}`)
console.log(split)
