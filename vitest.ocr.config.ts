// Real-OCR tests and benchmarks on the fixture pages (slow): npm run test:ocr
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['src/**/*.ocr.test.ts'], testTimeout: 600_000, fileParallelism: false },
})
