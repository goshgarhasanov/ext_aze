// Minimal ZIP reader (stored + deflate, ZIP64 aware) built on DecompressionStream.

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOC64 = 0x07064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

const utf8 = new TextDecoder('utf-8');

function dosDate(date, time) {
  if (!date) return null;
  const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22) throw new Error('The archive is empty or truncated.');

  let eocd = -1;
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid ZIP archive (no central directory).');

  let count = dv.getUint16(eocd + 10, true);
  let cdSize = dv.getUint32(eocd + 12, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  let delta = 0;

  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = eocd - 20;
    if (loc >= 0 && dv.getUint32(loc, true) === SIG_LOC64) {
      const z = Number(dv.getBigUint64(loc + 8, true));
      if (z + 56 <= bytes.length && dv.getUint32(z, true) === SIG_EOCD64) {
        count = Number(dv.getBigUint64(z + 32, true));
        cdSize = Number(dv.getBigUint64(z + 40, true));
        cdOff = Number(dv.getBigUint64(z + 48, true));
      }
    }
  } else {
    // Tolerate archives with leading data (offsets relative to a different start).
    const guess = eocd - cdSize - cdOff;
    if (guess > 0 && dv.getUint32(cdOff + guess, true) === SIG_CEN) delta = guess;
  }

  const entries = [];
  let p = cdOff + delta;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== SIG_CEN) {
      throw new Error('The archive directory is corrupt.');
    }
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const time = dv.getUint16(p + 12, true);
    const date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true);
    let csize = dv.getUint32(p + 20, true);
    let usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    let lho = dv.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');

    // ZIP64 extended information extra field.
    let x = p + 46 + nlen;
    const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = dv.getUint16(x, true);
      const size = dv.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        if (usize === 0xffffffff && q + 8 <= x + 4 + size) { usize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff && q + 8 <= x + 4 + size) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (lho === 0xffffffff && q + 8 <= x + 4 + size) { lho = Number(dv.getBigUint64(q, true)); }
      }
      x += 4 + size;
    }

    entries.push({
      name,
      dir: name.endsWith('/'),
      method,
      encrypted: (flags & 1) === 1,
      crc,
      csize,
      usize,
      offset: lho + delta,
      modified: dosDate(date, time),
    });
    p += 46 + nlen + xlen + clen;
  }

  const byName = new Map(entries.map((e) => [e.name, e]));
  return { bytes, entries, byName };
}

async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function extract(zip, entry) {
  if (entry.dir) return new Uint8Array(0);
  if (entry.encrypted) throw new Error(`${entry.name} is encrypted.`);
  const { bytes } = zip;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.offset;
  if (o + 30 > bytes.length || dv.getUint32(o, true) !== SIG_LOC) {
    throw new Error(`Local header for ${entry.name} is corrupt.`);
  }
  const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  const data = bytes.subarray(start, start + entry.csize);
  if (entry.method === 0) return data.slice();
  if (entry.method === 8) return inflateRaw(data);
  throw new Error(`${entry.name} uses an unsupported compression method (${entry.method}).`);
}

export async function extractText(zip, entry) {
  const data = await extract(zip, entry);
  return utf8.decode(data);
}

/** Find an entry case-insensitively, ignoring a leading "./" or "/". */
export function findEntry(zip, path) {
  const clean = String(path || '').replace(/^\.?\//, '');
  if (zip.byName.has(clean)) return zip.byName.get(clean);
  const lower = clean.toLowerCase();
  return zip.entries.find((e) => e.name.toLowerCase() === lower) || null;
}
