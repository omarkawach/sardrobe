type ShirtLayout = Pick<ImageData, 'data' | 'width' | 'height'> & { holes: Uint8Array }

// Grow inward from photographed fabric in rings. A transparent edge is a
// boundary, never a color sample. Write only RGB inside the layout's gaps.
export function fillFabric({ data, width, height, holes }: ShirtLayout) {
  let count = 0
  for (let i = 0; i < holes.length; i++) if (holes[i] && data[4 * i + 3]) count++
  if (!count) return true
  const queue = new Uint32Array(count)
  const pending = holes.slice()
  let tail = 0

  function enqueue(i: number) {
    if (pending[i] !== 1 || !data[4 * i + 3]) return
    pending[i] = 2
    queue[tail++] = i
  }

  function neighbors(i: number, visit: (j: number) => void) {
    const x = i % width
    if (x > 0) visit(i - 1)
    if (x + 1 < width) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i + width < width * height) visit(i + width)
  }

  let red = 0, green = 0, blue = 0, samples = 0
  function accumulate(j: number) {
    if (pending[j] || !data[4 * j + 3]) return
    red += data[4 * j]
    green += data[4 * j + 1]
    blue += data[4 * j + 2]
    samples++
  }

  function blend(i: number) {
    red = green = blue = samples = 0
    neighbors(i, accumulate)
    if (!samples) return false
    data[4 * i] = red / samples
    data[4 * i + 1] = green / samples
    data[4 * i + 2] = blue / samples
    return true
  }

  for (let i = 0; i < holes.length; i++) {
    if (holes[i] && data[4 * i + 3] && blend(i)) enqueue(i)
  }
  let head = 0
  while (head < tail) {
    const end = tail
    for (let n = head; n < end; n++) pending[queue[n]] = 0
    for (; head < end; head++) neighbors(queue[head], enqueue)
    for (let n = end; n < tail; n++) blend(queue[n])
  }
  // A disconnected patch with no visible donor cannot be reconstructed.
  if (tail !== count) return false

  // Soften the ridges where the fronts meet without blurring nearby print.
  for (let pass = 0; pass < 6; pass++) {
    for (let n = 0; n < count; n++) blend(queue[pass % 2 ? count - 1 - n : n])
  }
  return true
}
