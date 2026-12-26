import { fillFabric } from './fill-fabric'
import { layOutShirt } from './flat-lay'

self.onmessage = ({ data: source }: MessageEvent<ImageData>) => {
  try {
    const layout = layOutShirt(source)
    if (!layout || !fillFabric(layout)) {
      self.postMessage({ error: 'shape' })
      return
    }
    const { data, width, height } = layout
    self.postMessage(new ImageData(data, width, height), { transfer: [data.buffer] })
  } catch {
    self.postMessage({ error: 'repair' })
  }
}
