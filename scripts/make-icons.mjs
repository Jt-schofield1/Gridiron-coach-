// Renders the app icons from one drawing with headless Chromium:
//   icon-192.png / icon-512.png   rounded tile ("any": browsers show it as drawn)
//   icon-maskable-512.png         full-bleed square, ball inside the central safe circle (Android masks it)
//   icon-180.png                  apple-touch-icon: full-bleed square, iPadOS rounds the corners itself
//                                 (transparent corners would come out black on the home screen)
// Run: node scripts/make-icons.mjs
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const out = (f) => fileURLToPath(new URL(`../public/${f}`, import.meta.url))
const ball = (scale) => `
  <g transform="translate(256 256) scale(${scale}) rotate(-35)">
    <ellipse rx="170" ry="100" fill="#8b4513"/>
    <ellipse rx="170" ry="100" fill="none" stroke="#5c2d0c" stroke-width="10"/>
    <path d="M-150 0 Q-110 -40 -70 -55 M150 0 Q110 -40 70 -55 M-150 0 Q-110 40 -70 55 M150 0 Q110 40 70 55" stroke="#fff" stroke-width="12" fill="none" stroke-linecap="round"/>
    <path d="M-70 0 H70" stroke="#fff" stroke-width="12" stroke-linecap="round"/>
    <path d="M-45 -16 V16 M-15 -16 V16 M15 -16 V16 M45 -16 V16" stroke="#fff" stroke-width="10" stroke-linecap="round"/>
  </g>`
const svg = (rounded, scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" ${rounded ? 'rx="112"' : ''} fill="#0f172a"/>${ball(scale)}</svg>`

const jobs = [
  { file: 'icon-192.png', size: 192, svg: svg(true, 1) },
  { file: 'icon-512.png', size: 512, svg: svg(true, 1) },
  // maskable safe zone: a circle of 40% of the size around the center; the ball's tips reach ~0.8 x 205px
  { file: 'icon-maskable-512.png', size: 512, svg: svg(false, 0.78) },
  { file: 'icon-180.png', size: 180, svg: svg(false, 0.9) },
]

const browser = await chromium.launch(process.env.CI ? {} : { executablePath: '/opt/pw-browsers/chromium' })
const page = await browser.newPage()
for (const j of jobs) {
  await page.setViewportSize({ width: j.size, height: j.size })
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${j.size}px;height:${j.size}px}</style>${j.svg}`)
  await page.locator('svg').screenshot({ path: out(j.file), omitBackground: true })
  console.log('wrote', j.file)
}
await browser.close()
