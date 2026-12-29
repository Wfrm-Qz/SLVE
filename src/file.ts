// A non-fragmented MP4 back-patches box sizes. Hold immutable Blob slices,
// replacing only the ranges the muxer rewrites, without a whole-file buffer.
export class MovieFile {
  private parts: { start: number; blob: Blob }[] = []
  write({ position, data }: { position: number; data: Uint8Array<ArrayBuffer> }) {
    const end = position + data.byteLength
    if (!data.length) return
    const next = []
    for (const { start, blob } of this.parts) {
      if (start >= end || start + blob.size <= position) next.push({ start, blob })
      else {
        if (start < position) next.push({ start, blob: blob.slice(0, position - start) })
        if (start + blob.size > end) next.push({ start: end, blob: blob.slice(end - start) })
      }
    }
    next.push({ start: position, blob: new Blob([data]) })
    this.parts = next
  }
  finish() {
    let end = 0
    const list = this.parts
      .sort((a, b) => a.start - b.start)
      .map(({ start, blob }) => {
        if (start !== end) throw Error('MP4 の書き込みに欠落があります。')
        end += blob.size
        return blob
      })
    return new Blob(list, { type: 'video/mp4' })
  }
}
