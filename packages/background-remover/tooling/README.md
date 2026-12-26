# On-device upload models

Run `pnpm dev` after preparing the files below. The frontend proxies the two versioned paths to the local model server on port 8790. For a hosted instance, see [Deployment](../../../docs/DEPLOYMENT.md). Keep weights out of Git.

## Background removal

Desktop and mobile browsers use the compact 320 × 320 [U²-NetP](https://github.com/xuebinqin/U-2-Net) graph from [rembg](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py). The worker checks its size and SHA-256 and uses the graph's RGB normalization. The graph produces a mask only. The browser applies that mask to the larger photo.

Prepare the model from the repository root for the local model server.

```sh
dir=packages/background-remover/tooling/build/u2netp-320-v1
mkdir -p "$dir"
curl -fL https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx -o "$dir/u2netp.onnx"
echo "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8  $dir/u2netp.onnx" | shasum -a 256 -c -
```

On hosted instances, the frontend model bucket must contain `u2netp-320-v1/u2netp.onnx` (4,574,861 bytes) and the applicable licenses. Missing or corrupt weights surface a retryable error.

The worker checks edges at 512 × 512. For uncertain photos it can reuse the session on inverted colors. It excludes disconnected clutter, checks the new outline against the original and preserves the soft edges of cropped selfies. On a plain backdrop it can mirror an intact sleeve across a stable torso. Inferred sleeves have an undo option. For product screenshots the worker checks the neutral backdrop again at up to 1536 pixels to preserve fine edges.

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

## Automatic sleeve repair

The frontend reconstruction worker uses the photographed panels and the intact sleeve. It fills masked seams and gaps from neighboring fabric at the working resolution. This step needs no additional model files or inference service. Eligible uploads are repaired before the draft is ready. The owner can undo or redo a repair, flip the cutout or remove the draft before saving. Check for asymmetric designs, distorted text, incorrect colors and hidden details.
