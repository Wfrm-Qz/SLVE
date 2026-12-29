// Keep every copied access unit intact. Give the software encoder a separate
// parameter set namespace in avcC. Only CAVLC can be shifted as a bit string.
function fail(): never {
  throw Error(
    'Smart Cut で復号設定を安全に接続できません。範囲を変更するか全体再エンコードを選択してください。',
  )
}
export function description(config: VideoDecoderConfig) {
  const d = config.description
  if (!d) return fail()
  return ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)
}
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  return out
}
const short = (n: number) => new Uint8Array([n >> 8, n])
function readSets(c: VideoDecoderConfig) {
  const d = description(c)
  if (d[0] !== 1 || d[4] !== 255 || d[5] !== 225) fail()
  let i = 6
  function read(type: number) {
    const size = d[i] * 256 + d[i + 1]
    i += 2
    const p = d.subarray(i, i + size)
    i += size
    if (size < 2 || size !== p.length || (p[0] & 31) !== type) fail()
    return p
  }
  const sps = read(7)
  if (d[i++] !== 1) fail()
  const pps = read(8)
  if (!(sps[4] & 128) || (pps[1] & 192) !== 192) fail()
  return { d, sps, pps, tail: d.subarray(i) }
}
export function merged(original: VideoDecoderConfig, encoded: VideoDecoderConfig): VideoDecoderConfig {
  const a = readSets(original),
    b = readSets(encoded)
  if (
    a.d[1] !== b.d[1] ||
    ![66, 77, 100].includes(a.d[1]) ||
    a.d[3] !== b.d[3] ||
    original.codedWidth !== encoded.codedWidth ||
    original.codedHeight !== encoded.codedHeight ||
    b.pps[1] & 32 ||
    (a.tail.length && (a.tail.length !== 4 || a.tail[3] !== 0))
  )
    fail()
  const sps = rename(b.sps),
    pps = rename(b.pps)
  return {
    ...original,
    description: concat([
      new Uint8Array([1, a.d[1], a.d[2] & b.d[2], a.d[3], 255, 226]),
      short(a.sps.length),
      a.sps,
      short(sps.length),
      sps,
      new Uint8Array([2]),
      short(a.pps.length),
      a.pps,
      short(pps.length),
      pps,
      a.tail,
    ]),
  }
}
function rename(nal: Uint8Array) {
  const type = nal[0] & 31
  const raw = new Uint8Array(nal.length)
  let n = 0,
    zeros = 0
  for (let i = 1; i < nal.length; i++) {
    if (zeros === 2 && nal[i] === 3) {
      zeros = 0
      continue
    }
    zeros = nal[i] === 0 ? zeros + 1 : 0
    raw[n++] = nal[i]
  }
  const bit = (i: number) => (raw[i >> 3] >> (7 - (i & 7))) & 1
  // Skip first_mb_in_slice and slice_type (unsigned Exp-Golomb).
  let pos = type === 7 ? 24 : 0
  if (type === 1 || type === 5) {
    for (let j = 0; j < 2; j++) {
      let k = 0
      while (!bit(pos + k)) if (++k > 31) fail()
      pos += 2 * k + 1
    }
  }
  const fields = type === 8 ? 2 : 1
  for (let j = 0; j < fields; j++) if (!bit(pos + j)) fail()
  let end = 8 * n
  while (end && !bit(end - 1)) end--
  if (end <= pos + fields) fail()
  // Replace ue(0) = 1 by ue(1) = 010 and re-pad after rbsp_stop_one_bit.
  const out = [nal[0]]
  zeros = 0
  for (let i = 0; i < end + 2 * fields; i += 8) {
    let v = 0
    for (let j = i; j < i + 8; j++) {
      const b =
        j < pos ? bit(j) : j < pos + 3 * fields ? Number((j - pos) % 3 === 1) : bit(j - 2 * fields)
      v = (v << 1) | b
    }
    if (zeros === 2 && v <= 3) {
      out.push(3)
      zeros = 0
    }
    zeros = v === 0 ? zeros + 1 : 0
    out.push(v)
  }
  return new Uint8Array(out)
}
export function accessUnit(data: Uint8Array, key: boolean, replace = false, lengthBytes = 4) {
  const parts: Uint8Array[] = []
  let picture = false
  for (let i = 0; i < data.length;) {
    let n = 0
    for (let j = 0; j < lengthBytes; j++) n = n * 256 + data[i++]
    if (!n || i + n > data.length) fail()
    const nal = data.subarray(i, i + n)
    i += n
    const type = nal[0] & 31
    if (type === 1 || type === 5) {
      if (key !== (type === 5)) fail()
      picture = true
      if (replace) {
        const bytes = rename(nal)
        const length = new DataView(new ArrayBuffer(4))
        length.setUint32(0, bytes.length)
        parts.push(new Uint8Array(length.buffer), bytes)
      }
    } else if (![6, 9, 12].includes(type)) fail()
    // Optional SEI and filler from the new encoder are not needed.
  }
  if (!picture) fail()
  return replace ? concat(parts) : data
}
