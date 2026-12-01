import { defineConfig, devices } from '@playwright/test'
const PORT = Number(process.env.PW_PORT || 5173)
export default defineConfig({
  testDir: 'e2e',
  testIgnore: process.env.OFFLINE ? [] : ['**/offline.spec.ts'], // run with: npm run build && (npx vite preview &) && OFFLINE=1 npx playwright test e2e/offline.spec.ts
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', launchOptions: process.env.CI ? {} : { executablePath: '/opt/pw-browsers/chromium' } },
  webServer: { command: `npx vite --port ${PORT} --strictPort`, port: PORT, reuseExistingServer: true },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } },
    { name: 'ipad', use: { ...devices['iPad Pro 11'], browserName: 'chromium' } },
  ],
})
