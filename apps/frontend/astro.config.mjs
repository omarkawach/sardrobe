import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { defineConfig } from 'astro/config'
import react from '@astrojs/react'
import { sentryAstro } from '@sentry/astro/integration'
import sitemap from '@astrojs/sitemap'
import { viteStaticCopy } from 'vite-plugin-static-copy'

// ONNX Runtime Web ships its WASM/MJS glue as separate assets. We serve them
// same-origin (CSP forbids cross-origin scripts/wasm) under a version-pinned
// path so they cache immutably and never collide across runtime upgrades.
// `onnxruntime-web` is a dependency of @sardrobe/background-remover (not the
// frontend directly), so resolve it *through* that package to find its dist dir
// regardless of how pnpm lays out node_modules.
const requireFromHere = createRequire(import.meta.url)
const ocrPackage = requireFromHere.resolve('tesseract.js/package.json')
const ocrAssets = [
  join(dirname(ocrPackage), 'dist/worker.min.js'),
  createRequire(ocrPackage).resolve('tesseract.js-core/tesseract-core-lstm.wasm.js'),
  requireFromHere.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
]
const backgroundRemoverEntry = requireFromHere.resolve('@sardrobe/background-remover/package.json')
// onnxruntime-web's main entry lives inside its `dist/` directory, so its parent
// dir is the dist dir we copy WASM/MJS assets from. Resolving the bare specifier
// avoids the package's `exports` map blocking direct file/subpath access.
const onnxRuntimeDistDir = dirname(createRequire(backgroundRemoverEntry).resolve('onnxruntime-web'))
const onnxRuntimePackage = JSON.parse(
  readFileSync(join(onnxRuntimeDistDir, '..', 'package.json'), 'utf8'),
)
const onnxRuntimeVersion = onnxRuntimePackage.version
// The browser loads the uncompressed files during local development. Workers
// serves the gzip copies because the full binaries exceed the static asset cap.
function runtimeAssets(directory, dest) {
  const runtime = 'ort-wasm-simd-threaded.asyncify'
  const assets = ['mjs', 'wasm'].map(extension => ({
    src: join(directory, runtime + '.' + extension),
    dest,
    rename: { stripBase: true, name: runtime + '.' + extension },
  }))
  return [...assets, {
    src: join(directory, runtime + '.wasm'),
    dest,
    rename: { stripBase: true, name: runtime + '.wasm.gz' },
    transform: { encoding: 'buffer', handler: bytes => gzipSync(bytes) },
  }]
}

// Transformers.js bundles its own ONNX Runtime version. Keep that version
// separate: mixing the generated MJS loader with another runtime's WASM is not
// supported and can fail in ways that only appear on particular browsers.
const transformersEntry = requireFromHere.resolve('@huggingface/transformers')
const transformersPackageDir = join(dirname(transformersEntry), '..')
const transformersPackage = JSON.parse(
  readFileSync(join(transformersPackageDir, 'package.json'), 'utf8'),
)
const transformersVersion = transformersPackage.version
const transformersOnnxRuntimeDistDir = dirname(
  createRequire(transformersEntry).resolve('onnxruntime-web'),
)
// ONNX Runtime's web entrypoints contain fallback `new URL()` references that
// cause Vite to emit extra WASM files even when wasmPaths is explicitly
// configured. The app always points both runtimes at the versioned vendor files
// copied below, so these hashed `_astro` copies are unreachable.
const removeUnreachableOnnxAssets = {
  name: 'remove-unreachable-onnx-assets',
  generateBundle(_options, bundle) {
    for (const [fileName, output] of Object.entries(bundle)) {
      if (
        output.type === 'asset' &&
        fileName.startsWith('_astro/') &&
        fileName.includes('ort-wasm-simd-threaded.asyncify')
      ) {
        delete bundle[fileName]
      }
    }
  },
}
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN
const sentryOrg = process.env.SENTRY_ORG
const sentryProject = process.env.SENTRY_PROJECT
const sentryIntegration =
  sentryAuthToken && sentryOrg && sentryProject
    ? sentryAstro({
        org: sentryOrg,
        project: sentryProject,
        authToken: sentryAuthToken,
      })
    : null

export default defineConfig({
  site: process.env.PUBLIC_APP_URL ?? 'http://localhost:4321',
  integrations: [
    react(),
    ...(sentryIntegration ? [sentryIntegration] : []),
    sitemap({
      filter: (page) => !['/app', '/shared', '/auth/'].some((path) => new URL(page).pathname.startsWith(path)),
    }),
  ],
  image: {
    service: {
      entrypoint: 'astro/assets/services/noop',
    },
  },
  server: {
    host: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  vite: {
    envPrefix: ['PUBLIC_', 'APP_ENV'],
    define: {
      __BACKGROUND_ONNX_RUNTIME_VERSION__: JSON.stringify(onnxRuntimeVersion),
      __TRANSFORMERS_VERSION__: JSON.stringify(transformersVersion),
    },
    plugins: [
      viteStaticCopy({
        targets: [
          ...['LICENSE', 'codec/LICENSE.codec.md'].map(file => ({
            src: requireFromHere.resolve('@jsquash/webp/' + file),
            dest: 'vendor/webp',
            rename: { stripBase: true, name: file === 'LICENSE' ? 'LICENSE.txt' : 'LICENSE.codec.txt' },
          })),
          ...ocrAssets.map(src => ({
            src,
            dest: 'vendor/ocr',
            rename: { stripBase: true, name: basename(src) },
          })),
          ...runtimeAssets(onnxRuntimeDistDir, `vendor/onnxruntime/${onnxRuntimeVersion}`),
          ...runtimeAssets(transformersOnnxRuntimeDistDir, `vendor/transformers/${transformersVersion}`),
        ],
      }),
      removeUnreachableOnnxAssets,
    ],
    server: {
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
      proxy: {
        '^/models/(selfie-multiclass-256-v1|migan-512-v1|u2netp-320-v1)/': {
          target: 'http://localhost:8790',
          rewrite: (path) => path.replace(/^\/models/, ''),
        },
        '/api': {
          target: 'http://localhost:8787',
          changeOrigin: true,
          headers: {
            'x-forwarded-host': 'localhost:4321',
            'x-forwarded-proto': 'http',
          },
        },
        // Keep local browser testing same-origin. The production model host is
        // intentionally separate, but its immutable manifest/ONNX assets do
        // not need to expose localhost through CORS just to support dev.
        '/local-models': {
          target: 'https://models.sardrobe.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/local-models/, ''),
        },
      },
    },
  },
})
