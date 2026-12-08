// Deux bundles commités dans dist/ (aucune installation à l'usage) :
//   FX_TARGET=player → dist/player.js + dist/player.css (navigateur, IIFE, Vue inclus)
//   FX_TARGET=cli    → dist/cli.mjs (Node ≥ 18, ESM, sans Vue)
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const root = import.meta.dirname
const cli = process.env.FX_TARGET === 'cli'

export default defineConfig({
  plugins: cli ? [] : [vue()],
  define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    minify: true,
    target: cli ? 'node18' : 'es2020',
    lib: cli
      ? { entry: resolve(root, 'src/cli/index.ts'), formats: ['es'], fileName: () => 'cli.mjs' }
      : { entry: resolve(root, 'src/player/main.ts'), formats: ['iife'], name: 'FlowExplainer', fileName: () => 'player.js', cssFileName: 'player' },
    rolldownOptions: cli ? { external: [/^node:/] } : {},
  },
})
