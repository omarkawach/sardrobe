<p align="center">
  <img src="apps/frontend/public/logo.png" alt="Sardrobe logo" width="96" />
</p>

<h1 align="center">Sardrobe</h1>

<p align="center">
  <strong>Open-source AI digital wardrobe with local image processing.</strong>
</p>

<p align="center">
  <a href="https://sardrobe.com"><img alt="Open Sardrobe" src="https://img.shields.io/badge/OPEN-SARDROBE.COM-2f2f2b?style=for-the-badge" /></a>
  <a href="https://www.producthunt.com/products/sardrobe"><img alt="Sardrobe on Product Hunt" src="https://img.shields.io/badge/PRODUCT_HUNT-SARDROBE-DA552F?style=for-the-badge&amp;logo=producthunt&amp;logoColor=white" /></a>
  <a href="#cloudflare-deployment"><img alt="Cloudflare Workers" src="https://img.shields.io/badge/CLOUDFLARE-WORKERS-F38020?style=for-the-badge&amp;logo=cloudflare&amp;logoColor=white" /></a>
  <a href="#on-device-planning-ai"><img alt="On-device planning AI" src="https://img.shields.io/badge/AI-ON_DEVICE-6C5CE7?style=for-the-badge" /></a>
  <a href="#webmcp"><img alt="WebMCP enabled" src="https://img.shields.io/badge/WEBMCP-ENABLED-147D64?style=for-the-badge" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/LICENSE-MIT-2f2f2b?style=for-the-badge" /></a>
</p>

<p align="center">
  <a href="#main-functions">Features</a>
  ·
  <a href="#local-installation">Local installation</a>
  ·
  <a href="#cloudflare-deployment">Cloudflare deployment</a>
</p>

<p align="center">
  <a href="https://www.buymeacoffee.com/omarkawach"><img alt="Buy me a coffee" src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&amp;emoji=%E2%98%95&amp;slug=omarkawach&amp;button_colour=FFDD00&amp;font_colour=000000&amp;font_family=Lato&amp;outline_colour=000000&amp;coffee_colour=ffffff" /></a>
</p>

![Sardrobe. Your digital wardrobe, simplified.](apps/frontend/public/banner.png)

Sardrobe is an open-source digital wardrobe. Use it to catalog clothes, create outfits, and prepare packing lists.

Sardrobe processes original clothing photos in the browser. It uploads only the final WebP cutouts to the configured Cloudflare R2 bucket. If you self-host Sardrobe, the application data stays in your Cloudflare account.

Optional AI functions run in supported desktop browsers. They do not use a hosted model API.

## Main functions

Sign in with Google and upload one photo or a batch. Sardrobe processes the photos in your browser. Select any image for a closer look.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Upload clothes</strong><br><br>
      <a href="docs/features/restoration.webp"><img src="docs/features/restoration.webp" alt="A shirt cutout with one sleeve missing, beside the repaired version with both sleeves and the lettering facing forward"></a>
      <p>Sardrobe removes backgrounds and can rebuild a missing sleeve. Check the result, undo or redo a repair, or flip the cutout.</p>
    </td>
    <td width="50%" valign="top">
      <strong>See your wardrobe</strong><br><br>
      <a href="docs/features/wardrobe-pieces.webp"><img src="docs/features/wardrobe-pieces.webp" alt="Wardrobe grouped into outerwear and tops, with search and filters above the clothes"></a>
      <p>Add names, categories, colors, seasons, occasions, and descriptions. Search, filter, group, edit, or delete items.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Try variations</strong><br><br>
      <a href="docs/features/compare-trousers.webp"><img src="docs/features/compare-trousers.webp" alt="Ivory trousers and blue jeans shown side by side with the same cocoa cardigan, burgundy Mary Janes, and matching crescent bag"></a>
      <p>Arrange pieces on a canvas and save your outfit. Choose <strong>Try variations</strong> to compare swaps and save a new look.</p>
    </td>
    <td width="50%" valign="top">
      <strong>Pack for a trip</strong><br><br>
      <a href="docs/features/paris-checklist.webp"><img src="docs/features/paris-checklist.webp" alt="Paris weekend packing list with trip dates, three outfits, and three of nine entries checked off"></a>
      <p>Add travel dates, notes, outfits, and individual items to a packing list. Check them off as you pack.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Share a gallery</strong><br><br>
      <a href="docs/features/paris-outfits.webp"><img src="docs/features/paris-outfits.webp" alt="Sara’s shared gallery shows three Paris outfits styled around one burgundy bag, with options to copy the link or leave a comment"></a>
      <p>Share your wardrobe, outfits, or one look. Visitors need no account. Hide your name, replace the link, or stop sharing.</p>
    </td>
    <td width="50%" valign="top">
      <strong>Review feedback</strong><br><br>
      <a href="docs/features/outfit-feedback.webp"><img src="docs/features/outfit-feedback.webp" alt="A visitor suggests pairing a burgundy blazer with sand-colored trousers. The owner replies and can approve or decline the outfit."></a>
      <p>Let visitors comment and suggest outfits. Reply, decline a suggestion, or approve it to add the look to your outfits.</p>
    </td>
  </tr>
</table>

On supported browsers, you can also use [on-device AI](#on-device-planning-ai) to suggest labels and plan looks, or connect a browser agent through [WebMCP](#webmcp).

## WebMCP

Sardrobe uses the imperative `document.modelContext` API from the [current WebMCP draft](https://webmachinelearning.github.io/webmcp/), typed with `webmcp-types` 0.2.1. The [W3C WebMCP polyfill](https://github.com/w3c-oss/webmcp-polyfill) 0.2.2 installs the API in secure contexts without native support and preserves existing native implementations. Registration uses abort signals for cleanup. Discovery returns `Tool` objects; pass those objects and object inputs to `executeTool()` and parse its JSON string result.

Use ChatGPT's in-app browser or a current Chrome build with WebMCP enabled and a compatible agent. Tool calling from an agent still requires browser support; installing the polyfill alone does not provide an agent connection.

The tools use the same session and server authorization as the user interface. Sardrobe does not require an MCP relay or a separate agent credential.

Call `sardrobe_overview` for guidance on the current page. In the signed-in app, pass `{"includeLabels":true}` to get the current subcategories by category, colors, seasons and occasions.

The [Sardrobe skill](apps/frontend/src/skills/sardrobe/SKILL.md) documents the tools and workflows. Astro publishes it at `/.well-known/agent-skills/sardrobe/SKILL.md` and generates `/.well-known/agent-skills/index.json` with its metadata and SHA-256 digest. The original `/.well-known/sardrobe-agent-guide.md` URL serves the same file.

## Theme

When signed in, choose **System**, **Light** or **Dark** from the account menu. The signed-out homepage and shared galleries have a sun or moon button for switching between light and dark. System follows the device’s appearance and updates while the page is open. Explicit choices stay in this browser and sync across its Sardrobe tabs. Choosing System clears the override.

## My style

Open **My style** in the wardrobe account menu to save an optional style description (up to 300 characters). The signed-in wardrobe list returns it once as `stylePreference` on the first page. Assistants can use it for outfits and packing. Shared galleries never include it. On-device planning lets you turn off **Use my style** for the current draft. To remove the default, choose **Clear** and then **Remove style**.

## On-device planning AI

AI stays off until you choose a size under **On-device AI** in the desktop account menu. Choose **Small and quick** (about 343 MB) or **Large and detailed** (about 1.3 GB). The browser downloads only your chosen size and remembers your selection across reloads. Choose **Off** to stop the model.

Both options run locally with Transformers.js and WebGPU. Small uses [SmolVLM-500M-Instruct](https://huggingface.co/HuggingFaceTB/SmolVLM-500M-Instruct). Large uses [LFM3-VL-2B](https://huggingface.co/onnx-community/LFM3-VL-2B-ONNX). Small downloads faster. Planning speed also depends on image processing, response length and your device.

Outfit and packing drafts accept text, a reference image, or both. The planner reads compact wardrobe summaries through `document.modelContext` and also reads saved outfits for packing. It uses the loaded catalog if tool discovery is unavailable. For a matched piece, text request or short packing list, Sardrobe builds options from the full wardrobe and scores each as an independent question in one batch. Matched photos use the reference once alongside descriptions of the other pieces. Text and short packing requests use a shared grid of cutouts when available. If just one option remains, it skips the model call. Unmatched photos, larger trips and requests involving saved outfits use the catalog prompt. You review drafts before saving.

External agents can use the same read-only comparison image through the `wardrobe_items` tool in the signed-in app or a shared gallery with `action: "compare"`. They supply their own rows of visible item IDs and receive the cutouts in that order, without the local planner’s ranking.

For outfits, attaching a saved cutout or its resized export helps keep that exact piece in the look. Sardrobe compares small previews of up to 24 similarly proportioned items through WebMCP. Only a close, unambiguous match is reserved. Other photos guide the model, and you can say “for inspiration only” to skip matching. Recent drafts and saved looks help vary the supporting pieces. Named pieces, requested garment types and colors take priority over variety.

Choose **Autofill from photo** on a ready upload or saved item. The local model reads the cutout through WebMCP and Tesseract.js checks for text on the garment label. After identifying the item, the model checks its subcategory against the available choices. Sardrobe uses the visible details to suggest a description and the garment type and styling cues to suggest seasons and occasions. Existing descriptions, seasons and occasions stay intact. Review the suggestions, edit them or undo autofill before saving.

On a ready upload, Autofill also compares the source photo with the available cutouts on this device. It checks sleeve shape and collar coverage and compares printed words in both directions. It can undo or redo a repair or flip the draft before labeling it. Uncertain cases stay as they are. The image controls work independently of Undo for autofilled details. Saving still requires approval.

The browser cache stores the model files. On-device planning AI is not available on phones or tablets.

## Local installation

### Requirements

- Node.js 22.23.4 or a later supported version (see `.node-version`)
- pnpm 12
- A Google OAuth web client

### Procedure

1. Install the dependencies.

   ```sh
   pnpm install
   ```

2. Copy the local configuration files.

   ```sh
   cp apps/backend/.dev.vars.example apps/backend/.dev.vars
   cp apps/frontend/.env.example apps/frontend/.env
   ```

3. Add these values to `apps/backend/.dev.vars`:

   - `BETTER_AUTH_SECRET`
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`

   Use this command to make a suitable Better Auth secret:

   ```sh
   openssl rand -hex 32
   ```

4. Add this authorized redirect URI to the Google OAuth client:

   ```text
   http://localhost:4321/api/auth/callback/google
   ```

5. Create the local database.

   ```sh
   pnpm db:migrate:local
   ```

6. Start the application.

   ```sh
   pnpm dev
   ```

7. Open [http://localhost:4321](http://localhost:4321).

`pnpm dev` also serves the U²-NetP and clothing models on port 8790. If `packages/background-remover/tooling/build` does not contain the model files, use the [model tooling instructions](packages/background-remover/tooling/README.md).

The [`.mcp.json`](.mcp.json) file is for compatible coding agents. It connects an agent to documentation for Better Auth, Astro, Cloudflare, and Chrome DevTools. Sardrobe does not use this file at runtime.

## Cloudflare deployment

Use the [deployment instructions](docs/DEPLOYMENT.md) to deploy a fork.

The instructions include these tasks:

- provision a D1 database and an R2 media bucket;
- configure Google OAuth and Better Auth;
- verify and upload the image models;
- apply database migrations;
- deploy the Workers;
- configure custom domains;
- configure Sentry if you require it.

The public `wrangler.jsonc` files do not contain Sardrobe account IDs, resource IDs, domains, or secrets. Wrangler can provision resources for a different Cloudflare account.

## Technology

- Astro and React
- Hono and Cloudflare Workers
- Cloudflare D1 and R2
- Better Auth and Google OAuth
- Drizzle ORM
- Base UI
- ONNX Runtime Web
- Transformers.js
- WebMCP

## Project structure

- `apps/frontend`: Astro site, React application, frontend Worker, and model route
- `apps/backend`: Hono API Worker
- `packages/data-ops`: Better Auth configuration, Drizzle schema, and D1 migrations
- `packages/background-remover`: Browser runtime and local model server
- `packages/design-tokens`: Shared design tokens
- `packages/react-components`: Shared React components

## Development checks

Install Chromium for the component tests:

```sh
pnpm --filter @sardrobe/react-components exec playwright install chromium
```

Run individual checks:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

For WebMCP integration and optional demo-image runs, see the [E2E test instructions](apps/frontend/e2e/README.md).

Run all checks:

```sh
pnpm check
```

Start Storybook:

```sh
pnpm storybook
```

## Common questions

### Does Sardrobe upload original photos?

No. The browser processes each original photo. Sardrobe uploads only the final WebP cutout to the configured R2 bucket.

### Does Sardrobe require an AI API key?

No. The optional AI model runs in the browser. Google OAuth credentials are necessary for sign-in.

### Can I self-host Sardrobe?

Yes. Fork the repository and use the Cloudflare deployment instructions.

### Can I contribute without access to the Sardrobe Cloudflare account?

Yes. You can install the project and run all checks without access to the official development or production environments. The repository owner deploys accepted changes.

## Contributions and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request. Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

Report a vulnerability with a private GitHub security advisory. Read [SECURITY.md](SECURITY.md) for the procedure.

## License

Sardrobe uses the [MIT License](LICENSE).

Read [`packages/background-remover/NOTICE`](packages/background-remover/NOTICE) for background-removal attribution. Read [`apps/frontend/NOTICE`](apps/frontend/NOTICE) for on-device AI attribution. The repository does not contain pretrained model weights.
