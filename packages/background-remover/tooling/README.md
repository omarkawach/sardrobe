# Model export & publishing tooling

This directory produces the ONNX model and manifest that
`@sardrobe/background-remover` loads at runtime. It is **isolated tooling**: it is
not bundled into the package's runtime code and is only run by a maintainer when
cutting a new model release.

The model is the DIS **ISNet general-use** network. The architecture is vendored
verbatim under [`dis/isnet.py`](./dis/isnet.py) (Apache-2.0, © the DIS authors —
see the header in that file). Nothing here downloads weights for you.

## Model provenance and licensing

The checkpoint used for export is the official `isnet-general-use.pth` released
by the DIS authors and linked from the upstream DIS README:

- Project: https://github.com/xuebinqin/DIS
- License: https://github.com/xuebinqin/DIS/blob/main/LICENSE.md
- Weight announcement and download links:
  https://github.com/xuebinqin/DIS#updates-

The upstream README expressly says that the DIS code and evaluation metric use
Apache License 2.0. The checkpoint is hosted separately on Google Drive and
Baidu Pan, and the upstream project does not state a separate license for that
file. Accordingly, Sardrobe attributes the model to the DIS authors but does
not independently label the pretrained weights as Apache-2.0.

The published ONNX file is a mechanical conversion of that official checkpoint:
FP16 internal tensors, float32 input/output, a single primary-mask output, and
WebGPU-compatible pooling. Keep the source checkpoint, conversion command,
manifest checksum, and validation result with each immutable model release.

## Prerequisites

A machine with the `isnet-general-use.pth` checkpoint and [uv](https://docs.astral.sh/uv/).
Dependencies are declared in `pyproject.toml`; `uv run` resolves and installs
them into an isolated environment on first use — no manual venv/activate.

```sh
uv sync   # optional: pre-resolve the environment; `uv run` does this on demand
```

## 1. Export to ONNX (1024², fp16 internals, float32 I/O)

```sh
uv run export_isnet_onnx.py \
  --weights isnet-general-use.pth \
  --out ./build/isnet-general-use-1024.onnx \
  --resolution 1024
```

The exported graph has one input `input` (`float32[1,3,1024,1024]`) and one
output `output` (`float32[1,1,1024,1024]`), the primary sigmoid mask (DIS side
output `d1`). All other side outputs are dropped. Internal weights/compute are
fp16; the graph I/O stays float32 so the JS runtime never handles fp16 tensors.
The export wrapper disables MaxPool ceil mode for ONNX Runtime WebGPU
compatibility. At the fixed power-of-two resolution those pools receive even
spatial dimensions, and the validation step below compares the result against
the untouched DIS reference model.

The frontend normalizes pixels as `v / 255 - 0.5` *before* inference — the graph
does not bake normalization in. Keep this contract in sync with
`src/image-ops.ts` (`rgbaToNchwFloat32`).

## 2. Validate ONNX vs PyTorch

```sh
uv run validate_onnx.py \
  --weights isnet-general-use.pth \
  --onnx ./build/isnet-general-use-1024.onnx \
  --resolution 1024 --samples 4
```

Gate: mean absolute error ≤ `0.005` **and** 99th-percentile error ≤ `0.03`. A
non-zero exit means the fp16 export drifted too far — do not publish it.

## 3. Build the manifest

```sh
node build_manifest.mjs \
  --model ./build/isnet-general-use-1024.onnx \
  --model-id isnet-general-use-1024-v1 \
  --resolution 1024 \
  --out ./build/manifest.json
```

This emits the byte size and SHA-256 alongside the tensor names and resolution,
matching `ModelManifestSchema` in `src/manifest.ts`. The runtime verifies the
downloaded model against `byteSize` and `sha256`, so the manifest must be built
from the exact bytes you publish.

From the repository root, `pnpm dev` starts a small CORS-restricted development
server for `tooling/build` at `http://localhost:8790`. The frontend example
configuration points at that local manifest, so ordinary photos can use the
exported model without copying its 80+ MB weights into the app bundle.

The two pieces are intentionally separate: ONNX Runtime Web's JavaScript and
WASM glue ship with the frontend, while the DIS `.onnx` model and manifest are
served locally during development and from private Cloudflare R2 in production.

## 4. Publish to the private model bucket

Releases are **immutable**: never overwrite an existing model or manifest.
Publish a new versioned directory and change the configured manifest path only
after both objects are present.

Sardrobe binds a private `sardrobe-models` R2 bucket to the frontend Worker.
The Worker streams those objects from `/models/*`, so the bucket needs neither
a public domain nor a CORS policy. From the repository root, upload the release
using the commands in [`docs/DEPLOYMENT.md`](../../../docs/DEPLOYMENT.md).

Keep the source checkpoint, conversion command, validation output, manifest,
and SHA-256 together in the release record. The browser verifies both the byte
length and checksum before creating an inference session.

## Optional clothing isolation for worn photos

The browser fetches a separate 16.5 MB ONNX model from the frontend Worker's existing `MODEL_ASSETS` bucket. No inference endpoint or language model is involved. The weights are [Google MediaPipe Selfie Multiclass](https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass) converted to [ONNX by senty-au](https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX). Both model cards list Apache 2.0. See the package NOTICE for attribution.

From the repository root, prepare and verify the pinned artifact for the local model server.

```sh
file=packages/background-remover/tooling/build/selfie-multiclass-256-v1/clothing.onnx
mkdir -p "$(dirname "$file")"
curl -fL https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX/resolve/6db8421a7150ac20558f2c24675078eb3a1a04d0/onnx/model.onnx -o "$file"
echo "35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0  $file" | shasum -a 256 -c -
```

For a hosted instance, put the verified file under the matching key in your own model bucket. Substitute the bucket configured for the frontend. Serve its license and NOTICE alongside the model.

```sh
pnpm --filter @sardrobe/frontend exec wrangler r2 object put "sardrobe-models/selfie-multiclass-256-v1/clothing.onnx" --remote --file "../../$file" --content-type application/octet-stream --cache-control "public, max-age=31536000, immutable"
```

The application checks size and SHA-256 before inference. Change the versioned object key and the pinned values together when replacing the model. Missing or corrupt weights leave the standard cutout usable.

## Optional on-device shirt reconstruction

[MI-GAN](https://huggingface.co/andraniksargsyan/migan) runs in a separate browser worker when the owner chooses **Reconstruct shirt**. Use the original ONNX graph with RGB and keep-mask inputs at 512 × 512. The browser lays out the panels from the photographed short-sleeved shirt and composites generated pixels only into missing areas and seams. Check the result for asymmetric designs, distorted text, incorrect colors and hidden details. The user can cancel without changing the draft.

Prepare the model for the same local server as the clothing model. The pinned export needs no Python conversion.

```sh
dir=packages/background-remover/tooling/build/migan-512-v1
base=https://huggingface.co/andraniksargsyan/migan/resolve/406830d0fa60666da0071c342ad2fbc8f30c5c64
mkdir -p "$dir"
curl -fL "$base/migan.onnx" -o "$dir/migan.onnx"
echo "593eba0b7e04730f1b61c0a3cbca68d97d8d6a7ff5c6a44a7b9d7fcd880fc5ae  $dir/migan.onnx" | shasum -a 256 -c -
curl -fL "$base/LICENSE" -o "$dir/LICENSE"
```

For a hosted instance, use the frontend model bucket keys `migan-512-v1/migan.onnx` and `migan-512-v1/LICENSE`. The browser fetches the 29,546,882-byte model at `/models/migan-512-v1/migan.onnx` and verifies its length and checksum. The MIT license is included in NOTICE. The worker terminates after each preview or cancellation. Test performance on a trusted origin, since WebKit can be significantly slower on a plain HTTP LAN address.

## Mobile background removal

Phones and tablets use the compact 320 × 320 [U²-NetP](https://github.com/xuebinqin/U-2-Net) graph from [rembg](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py). The worker checks its size and SHA-256 and uses the graph's RGB normalization. The graph produces a mask only. The browser applies that mask to the larger photo. Desktop imports continue to use the configured ISNet manifest.

Prepare the model from the repository root for the local model server.

```sh
dir=packages/background-remover/tooling/build/u2netp-320-v1
mkdir -p "$dir"
curl -fL https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx -o "$dir/u2netp.onnx"
echo "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8  $dir/u2netp.onnx" | shasum -a 256 -c -
```

On hosted instances, the frontend model bucket must contain `u2netp-320-v1/u2netp.onnx` (4,574,861 bytes) and the applicable licenses. Missing or corrupt mobile weights surface a retryable error. The app will not silently request the 88 MB desktop model on a phone.
