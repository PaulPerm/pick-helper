/// <reference types="vitest" />
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    // Real-OCR benchmarks are slow (tesseract in Node): run them with `npm run test:ocr`.
    exclude: [...configDefaults.exclude, '**/*.ocr.test.ts'],
  },
})
