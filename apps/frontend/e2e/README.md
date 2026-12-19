# WebMCP integration tests

Run these commands from the repository root after `pnpm install`. Install Chromium once:

```sh
pnpm --filter @sardrobe/frontend exec playwright install chromium
```

Run the integration test with its three generated image fixtures:

```sh
pnpm --filter @sardrobe/frontend test:e2e:webmcp
```

The command builds the app first. CI runs the same integration script after its existing build step. It also simulates a browser returning PNG when asked for WebP, verifies the saved file signature and decodes the cutout after reload. No demo directory or model downloads are needed for this default run.

To also exercise processing with your own images:

```sh
pnpm --filter @sardrobe/frontend test:e2e:webmcp "/absolute/path/to/demo-images"
```

Supply at least two PNG, JPEG, or WebP images. Include an image with an opaque background to exercise model-backed background removal; already-transparent images can use the precut path. This optional diagnostic needs network access to download public model assets. Original files are unchanged.

Both modes use the built frontend, the real backend Worker, fresh local D1/R2 storage, and a seeded test session. They do not test Google OAuth or the frontend Worker. Reports are written to `apps/frontend/test-results/webmcp/report.json`, with a screenshot on failure.

## Sharing integration

```sh
pnpm --filter @sardrobe/frontend test:e2e:sharing
```

This builds the app and runs both Cloudflare Workers locally with generated image fixtures, isolated D1/R2 storage, and separate owner and signed-out recipient sessions. It verifies the sharing UI, saved descriptions, mobile browsing, keyboard and pointer navigation, accessibility in light and dark themes, content scopes, link replacement, and revocation. It also posts anonymous comments, builds outfit suggestions, reviews them through the main Comments section, checks replies and resolved/reopened comments, approves or declines suggestions, and verifies saved outfits, owner moderation, and closed submissions. No demo files or model downloads are required.

## Visitor WebMCP

Run `pnpm --filter @sardrobe/frontend test:e2e:sharing-tools` for signed-out tool discovery, image comparisons, outfit suggestions, replies and link revocation. The test checks that shared pages make no model requests even if a model was selected on the device. The owner and visitor sessions use separate browser contexts.

The sharing integration also exercises System, Light and Dark on public, shared and signed-in pages. It checks live system changes, explicit overrides, navigation, cross-tab updates, blocked storage, keyboard focus, forced colors, compact screens, and field contrast in the packing list and its picker.
