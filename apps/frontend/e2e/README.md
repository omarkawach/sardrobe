# WebMCP integration tests

Run these commands from the repository root after `pnpm install`. Install Chromium once:

```sh
pnpm --filter @sardrobe/frontend exec playwright install chromium
```

Run the integration test with its two generated image fixtures:

```sh
pnpm --filter @sardrobe/frontend test:e2e:webmcp
```

The command builds the app first. CI runs the same integration script after its existing build step. No demo directory or model downloads are needed for this default run.

To also exercise processing with your own images:

```sh
pnpm --filter @sardrobe/frontend test:e2e:webmcp "/absolute/path/to/demo-images"
```

Supply at least two PNG, JPEG, or WebP images. Include an image with an opaque background to exercise model-backed background removal; already-transparent images can use the precut path. This optional diagnostic needs network access to download public model assets. Original files are unchanged.

Both modes use the built frontend, the real backend Worker, fresh local D1/R2 storage, and a seeded test session. They do not test Google OAuth or the frontend Worker. Reports are written to `apps/frontend/test-results/webmcp/report.json`, with a screenshot on failure.
