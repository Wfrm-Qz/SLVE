import { render, MoreCompression } from './export.ts'

self.onmessage = async ({ data }) => {
  try {
    const result = await render(data.file, data.edit, (message, percent) =>
      self.postMessage({ message, percent }),
    )
    self.postMessage(result)
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
      escalate: err instanceof MoreCompression,
    })
  }
}
