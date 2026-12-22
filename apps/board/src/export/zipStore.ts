const ENC = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Zero-dependency ZIP (Store method) archive builder for multi-panel PNG/JPG packages.
 * PNG and JPEG files are already compressed, so Store produces fast, universally compatible ZIPs.
 */
export function buildZipArchive(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = ENC.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + data.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

const DEC = new TextDecoder();

const ALREADY_COMPRESSED_EXT = /\.(png|jpe?g|webp|gif|mp3|m4a|ogg|aac|mp4|zip)$/i;

async function deflateRawBytes(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined" || raw.byteLength < 64) {
    return null;
  }
  try {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const stream = new Blob([copy.buffer])
      .stream()
      .pipeThrough(new CompressionStream("deflate-raw"));
    const buf = await new Response(stream).arrayBuffer();
    const out = new Uint8Array(buf);
    return out.byteLength < raw.byteLength ? out : null;
  } catch {
    return null;
  }
}

/**
 * Builds a slim Deflate-compressed ZIP archive (falls back to Store for already-compressed
 * media files or when Deflate does not shrink the entry). Cuts SVG/JSON/OTIO `.lboard` size by ~80%.
 */
export async function buildZipArchiveCompressed(
  entries: ZipEntry[]
): Promise<Uint8Array> {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = ENC.encode(entry.name);
    const rawData = entry.data;
    const crc = crc32(rawData);

    const shouldCompress = !ALREADY_COMPRESSED_EXT.test(entry.name);
    const deflated = shouldCompress ? await deflateRawBytes(rawData) : null;
    const method = deflated ? 8 : 0;
    const payload = deflated ?? rawData;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, rawData.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, payload);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, rawData.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + payload.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

const MAX_ZIP_ENTRIES = 10_000;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB

async function inflateRawBytes(
  compressed: Uint8Array,
  maxBytes: number
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Deflate decompression is not supported in this runtime.");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          "Archive entry exceeds maximum allowed uncompressed size."
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Reads a standard ZIP archive (Store or Deflate) into a path -> Uint8Array map.
 * Used to open single-file `.lboard` project packages.
 */
export async function readZipArchive(
  bytes: Uint8Array
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) record (0x06054b50)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Not a valid .lboard archive (missing ZIP directory).");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error("Archive exceeds maximum allowed entry count.");
  }
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (centralOffset > bytes.length) {
    throw new Error("Corrupted .lboard archive (invalid central directory offset).");
  }
  const files = new Map<string, Uint8Array>();

  let totalUncompressed = 0;
  let cd = centralOffset;
  for (let i = 0; i < entryCount; i++) {
    if (cd + 46 > bytes.length || view.getUint32(cd, true) !== 0x02014b50) {
      break;
    }
    const method = view.getUint16(cd + 10, true);
    const compSize = view.getUint32(cd + 20, true);
    const uncompSize = view.getUint32(cd + 24, true);
    const nameLen = view.getUint16(cd + 28, true);
    const extraLen = view.getUint16(cd + 30, true);
    const commentLen = view.getUint16(cd + 32, true);
    const localOffset = view.getUint32(cd + 42, true);

    if (cd + 46 + nameLen + extraLen + commentLen > bytes.length) {
      throw new Error("Corrupted .lboard archive (truncated central directory entry).");
    }

    const rawName = DEC.decode(bytes.subarray(cd + 46, cd + 46 + nameLen));
    const normName = rawName.replace(/\\/g, "/").replace(/^\/+/, "");
    cd += 46 + nameLen + extraLen + commentLen;

    if (!normName || normName.endsWith("/")) {
      continue;
    }

    if (
      uncompSize > MAX_ENTRY_UNCOMPRESSED_BYTES ||
      totalUncompressed + uncompSize > MAX_TOTAL_UNCOMPRESSED_BYTES
    ) {
      throw new Error("Archive exceeds maximum allowed uncompressed size.");
    }

    if (
      localOffset + 30 > bytes.length ||
      view.getUint32(localOffset, true) !== 0x04034b50
    ) {
      continue;
    }
    const lhNameLen = view.getUint16(localOffset + 26, true);
    const lhExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart > bytes.length || dataStart + compSize > bytes.length) {
      throw new Error("Corrupted .lboard archive (entry data out of bounds).");
    }
    const slice = bytes.subarray(dataStart, dataStart + compSize);

    const remainingBudget = Math.min(
      MAX_ENTRY_UNCOMPRESSED_BYTES,
      MAX_TOTAL_UNCOMPRESSED_BYTES - totalUncompressed
    );

    if (method === 0) {
      if (slice.byteLength > remainingBudget) {
        throw new Error("Archive exceeds maximum allowed uncompressed size.");
      }
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      totalUncompressed += copy.byteLength;
      files.set(normName, copy);
    } else if (method === 8) {
      const inflated = await inflateRawBytes(slice, remainingBudget);
      totalUncompressed += inflated.byteLength;
      files.set(normName, inflated);
    } else {
      throw new Error(
        `Unsupported compression method (${method}) inside .lboard archive.`
      );
    }
  }

  return files;
}
