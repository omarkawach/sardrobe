export const localModels = {
  small: {
    label: 'Small and quick',
    size: '343 MB',
    id: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    bytes: 343_162_591,
    dtype: { embed_tokens: 'q8', vision_encoder: 'q4', decoder_model_merged: 'q4' },
  },
  large: {
    label: 'Large and detailed',
    size: '1.3 GB',
    id: 'onnx-community/LFM3-VL-2B-ONNX',
    bytes: 1_296_800_000,
    dtype: { embed_tokens: 'q4f16', vision_encoder: 'q4f16', decoder_model_merged: 'q4f16' },
  },
} as const

export type LocalModel = keyof typeof localModels
export type AiSetting = 'off' | LocalModel

const preferenceKey = 'sardrobe-on-device-ai'
const legacyKey = 'sardrobe-private-ai-enabled'

export function readAiSetting(): AiSetting {
  if (typeof window === 'undefined') return 'off'
  try {
    const saved = window.localStorage.getItem(preferenceKey)
    if (saved === 'small' || saved === 'large') return saved
  } catch {
    // Browsers with storage disabled can still use AI for the current page.
  }
  return 'off'
}

export function saveAiSetting(value: AiSetting) {
  try {
    window.localStorage.setItem(preferenceKey, value)
    window.localStorage.removeItem(legacyKey)
  } catch {
    // The current workspace owns the in-memory preference.
  }
}
