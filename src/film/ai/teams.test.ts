import { describe, expect, it } from 'vitest'
import { isGrass, jerseySample, kmeans, rgbToLab, splitTeams, type JerseySample } from './teams'
import type { Pixels } from './types'

const GRASS: [number, number, number] = [60, 130, 50]

/** Paint a frame of grass with "players": rectangles of a jersey colour (optionally striped). */
function frame(players: { x: number; y: number; rgb: [number, number, number]; stripes?: boolean }[]): Pixels {
  const w = 200
  const h = 100
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set([...GRASS, 255], i * 4)
  for (const p of players)
    for (let y = p.y; y < p.y + 40; y++)
      for (let x = p.x; x < p.x + 16; x++) {
        const c = p.stripes ? (x % 4 < 2 ? [15, 15, 15] : [240, 240, 240]) : p.rgb
        data.set([c[0], c[1], c[2], 255], (y * w + x) * 4)
      }
  return { data, width: w, height: h }
}

describe('team split', () => {
  it('Lab conversion and grass test', () => {
    const white = rgbToLab(255, 255, 255)
    expect(white[0]).toBeCloseTo(100, 0)
    expect(isGrass(rgbToLab(...GRASS))).toBe(true)
    expect(isGrass(rgbToLab(200, 30, 40))).toBe(false)
  })

  it('jersey sample ignores the grass around the player', () => {
    const px = frame([{ x: 10, y: 10, rgb: [180, 20, 30] }])
    // Loose box: twice as wide as the player, so half the torso crop is grass.
    const s = jerseySample(px, { x: 2, y: 5, w: 32, h: 48 })!
    const red = rgbToLab(180, 20, 30)
    expect(Math.abs(s.lab[1] - red[1])).toBeLessThan(2)
  })

  it('clusters crimson vs white and flags the striped referee', () => {
    const players = [
      ...[0, 1, 2, 3, 4].map((i) => ({ x: 5 + i * 20, y: 5, rgb: [170, 25, 40] as [number, number, number] })),
      ...[0, 1, 2, 3].map((i) => ({ x: 5 + i * 20, y: 55, rgb: [235, 235, 230] as [number, number, number] })),
      { x: 180, y: 50, rgb: [0, 0, 0] as [number, number, number], stripes: true },
    ]
    const px = frame(players)
    const per = new Map<number, JerseySample[]>()
    players.forEach((p, i) => per.set(i + 1, [jerseySample(px, { x: p.x, y: p.y, w: 16, h: 40 })!]))
    const t = splitTeams(per)
    expect([1, 2, 3, 4, 5].map((id) => t.labels.get(id))).toEqual(['A', 'A', 'A', 'A', 'A'])
    expect([6, 7, 8, 9].map((id) => t.labels.get(id))).toEqual(['B', 'B', 'B', 'B'])
    expect(t.labels.get(10)).toBe('REF')
    expect(t.separation).toBeGreaterThan(30)
  })

  it('kmeans is deterministic', () => {
    const pts = [[10, 0, 0], [11, 0, 0], [90, 0, 0], [91, 1, 0]] as [number, number, number][]
    const a = kmeans(pts, 2)
    const b = kmeans(pts, 2)
    expect(a.labels).toEqual(b.labels)
    expect(a.labels[0]).toBe(a.labels[1])
    expect(a.labels[0]).not.toBe(a.labels[2])
  })
})
