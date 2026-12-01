import { defineConfig } from 'vitest/config'

// Security rules tests. They need the Firestore emulator: `npm run test:rules`.
export default defineConfig({
  test: { include: ['firestore-tests/**/*.test.ts'], testTimeout: 20000, hookTimeout: 30000, fileParallelism: false },
})
