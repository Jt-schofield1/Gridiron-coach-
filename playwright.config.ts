import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e',
  testIgnore: process.env.CI ? ['**/offline.spec.ts'] : [],
  use: { baseURL: 'http://localhost:5173', trace: 'off', launchOptions: process.env.CI ? {} : { executablePath: '/opt/pw-browsers/chromium' } },
  webServer: { command: 'npx vite --port 5173 --strictPort', port: 5173, reuseExistingServer: true },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } },
    { name: 'ipad', use: { ...devices['iPad Pro 11'], browserName: 'chromium' } },
  ],
})
