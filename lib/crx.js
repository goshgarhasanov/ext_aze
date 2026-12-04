// CRX2/CRX3 parsing, extension ID derivation and signature verification.

const CRX3_PREFIX = new TextEncoder().encode('CRX3 SignedData\x00');

export function detectKind(bytes) {
  if (bytes.length < 4) return null;
  const [a, b, c, d] = bytes;
  if (a === 0x43 && b === 0x72 && c === 0x32 && d === 0x34) return 'crx'; // "Cr24"
  if (a === 0x50 && b === 0x4b && (c === 3 || c === 5) && (d === 4 || d === 6)) return 'zip'; // "PK"
  return null;
}

function varint(buf, p) {
  let result = 0;
  let mul = 1;
  for (let i = 0; i < 10; i++) {
    if (p >= buf.length) throw new Error('Truncated CRX header.');
    const b = buf[p++];
    result += (b & 0x7f) * mul;
    if (!(b & 0x80)) return [result, p];
    mul *= 128;
  }
  throw new Error('Malformed CRX header.');
}

function* protoFields(buf) {
  let p = 0;
  while (p < buf.length) {
    let tag;
    [tag, p] = varint(buf, p);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      let v; [v, p] = varint(buf, p);
      yield { field, value: v };
    } else if (wire === 2) {
      let len; [len, p] = varint(buf, p);
      if (p + len > buf.length) throw new Error('Truncated CRX header field.');
      yield { field, value: buf.subarray(p, p + len) };
      p += len;
    } else if (wire === 1) {
      p += 8;
    } else if (wire === 5) {
      p += 4;
    } else {
      throw new Error('Unsupported field in CRX header.');
    }
  }
}

function parseProof(buf, algo) {
  const proof = { algo, publicKey: null, signature: null };
  for (const f of protoFields(buf)) {
    if (f.field === 1) proof.publicKey = f.value;
    else if (f.field === 2) proof.signature = f.value;
  }
  return proof;
}

export function parseCrx(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16) throw new Error('The CRX file is truncated.');
  const version = dv.getUint32(4, true);

  if (version === 3) {
    const headerSize = dv.getUint32(8, true);
    const start = 12;
    const end = start + headerSize;
    if (end > bytes.length) throw new Error('The CRX header is larger than the file.');
    const header = bytes.subarray(start, end);
    const proofs = [];
    let signedHeaderData = null;
    let crxId = null;
    for (const f of protoFields(header)) {
      if (f.field === 2) proofs.push(parseProof(f.value, 'rsa-sha256'));
      else if (f.field === 3) proofs.push(parseProof(f.value, 'ecdsa-sha256'));
      else if (f.field === 10000) signedHeaderData = f.value;
    }
    if (signedHeaderData) {
      for (const f of protoFields(signedHeaderData)) {
        if (f.field === 1 && f.value.length === 16) crxId = idFromBytes(f.value);
      }
    }
    return { kind: 'crx3', version, headerSize, zipOffset: end, zip: bytes.subarray(end), proofs, signedHeaderData, crxId };
  }

  if (version === 2) {
    const keyLen = dv.getUint32(8, true);
    const sigLen = dv.getUint32(12, true);
    const off = 16 + keyLen + sigLen;
    if (off > bytes.length) throw new Error('The CRX2 header is larger than the file.');
    const publicKey = bytes.subarray(16, 16 + keyLen);
    const signature = bytes.subarray(16 + keyLen, off);
    return {
      kind: 'crx2', version, headerSize: off, zipOffset: off, zip: bytes.subarray(off),
      proofs: [{ algo: 'rsa-sha1', publicKey, signature }], signedHeaderData: null, crxId: null,
    };
  }

  throw new Error(`Unsupported CRX version (${version}).`);
}

export function idFromBytes(b16) {
  let s = '';
  for (let i = 0; i < 16; i++) s += String.fromCharCode(97 + (b16[i] >> 4), 97 + (b16[i] & 15));
  return s;
}

export async function idFromPublicKey(publicKey) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey));
  return idFromBytes(hash);
}

/** Convert a DER encoded ECDSA signature into the raw r||s form WebCrypto expects. */
function derToRaw(der, size = 32) {
  let p = 0;
  if (der[p++] !== 0x30) throw new Error('bad DER');
  if (der[p] & 0x80) p += 1 + (der[p] & 0x7f); else p += 1;
  const readInt = () => {
    if (der[p++] !== 0x02) throw new Error('bad DER');
    const len = der[p++];
    let v = der.subarray(p, p + len);
    p += len;
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    if (v.length > size) throw new Error('bad DER');
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(size * 2);
  raw.set(r, 0);
  raw.set(s, size);
  return raw;
}

function signedPayload(info) {
  if (info.kind === 'crx2') return info.zip;
  const sh = info.signedHeaderData || new Uint8Array(0);
  const out = new Uint8Array(CRX3_PREFIX.length + 4 + sh.length + info.zip.length);
  let p = 0;
  out.set(CRX3_PREFIX, p); p += CRX3_PREFIX.length;
  new DataView(out.buffer).setUint32(p, sh.length, true); p += 4;
  out.set(sh, p); p += sh.length;
  out.set(info.zip, p);
  return out;
}

async function verifyProof(proof, data) {
  if (!proof.publicKey || !proof.signature) return false;
  if (proof.algo === 'ecdsa-sha256') {
    const key = await crypto.subtle.importKey('spki', proof.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(proof.signature), data);
  }
  const hash = proof.algo === 'rsa-sha1' ? 'SHA-1' : 'SHA-256';
  const key = await crypto.subtle.importKey('spki', proof.publicKey, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, proof.signature, data);
}

/**
 * Verify every signature in the package and work out which key is the
 * developer key (the one whose hash is the extension ID).
 */
export async function verifyCrx(info) {
  const data = signedPayload(info);
  const proofs = [];
  for (const proof of info.proofs) {
    const keyId = proof.publicKey ? await idFromPublicKey(proof.publicKey) : null;
    let valid = null;
    let error = null;
    try {
      valid = await verifyProof(proof, data);
    } catch (e) {
      valid = false;
      error = e?.message || 'Could not check this signature.';
    }
    proofs.push({
      algo: proof.algo,
      keyId,
      keyBits: proof.publicKey ? proof.publicKey.length : 0,
      valid,
      error,
    });
  }
  const id = info.crxId || proofs.find((p) => p.keyId)?.keyId || null;
  for (const p of proofs) p.role = p.keyId && p.keyId === id ? 'developer' : 'publisher';
  const developer = proofs.find((p) => p.role === 'developer');
  return {
    id,
    proofs,
    developerKeyPresent: Boolean(developer),
    allValid: proofs.length > 0 && proofs.every((p) => p.valid === true),
  };
}
