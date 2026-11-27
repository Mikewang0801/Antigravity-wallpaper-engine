import { open, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.m4v', '.mov']);
const IMAGE_MAGIC = [
  { ext: '.png', mime: 'image/png', test: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: '.jpg', mime: 'image/jpeg', test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.webp', mime: 'image/webp', test: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { ext: '.gif', mime: 'image/gif', test: (b) => b.length >= 6 && (b.toString('ascii', 0, 6) === 'GIF89a' || b.toString('ascii', 0, 6) === 'GIF87a') },
  { ext: '.bmp', mime: 'image/bmp', test: (b) => b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d },
];

function detectImageFormat(buf) {
  for (const fmt of IMAGE_MAGIC) {
    if (fmt.test(buf)) return fmt;
  }
  return null;
}

export function lz4Decompress(src, maxOutputSize) {
  const out = Buffer.allocUnsafe(maxOutputSize);
  let i = 0;
  let o = 0;
  const srcLen = src.length;
  while (i < srcLen) {
    const token = src[i++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b;
      do {
        if (i >= srcLen) break;
        b = src[i++];
        litLen += b;
      } while (b === 255);
    }
    if (litLen > 0) {
      if (o + litLen > maxOutputSize) litLen = maxOutputSize - o;
      src.copy(out, o, i, i + litLen);
      i += litLen;
      o += litLen;
    }
    if (i >= srcLen || o >= maxOutputSize) break;
    if (i + 2 > srcLen) break;
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    if (offset === 0 || offset > o) break;
    let matchLen = (token & 0x0f) + 4;
    if (matchLen === 19) {
      let b;
      do {
        if (i >= srcLen) break;
        b = src[i++];
        matchLen += b;
      } while (b === 255);
    }
    let mPos = o - offset;
    const end = Math.min(o + matchLen, maxOutputSize);
    while (o < end) {
      out[o++] = out[mPos++];
    }
  }
  return o === maxOutputSize ? out : out.subarray(0, o);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.allocUnsafe((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 3 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function rgb565ToRgb888(c) {
  const r = (c >>> 11) & 0x1f;
  const g = (c >>> 5) & 0x3f;
  const b = c & 0x1f;
  return [(r << 3) | (r >>> 2), (g << 2) | (g >>> 4), (b << 3) | (b >>> 2)];
}

function decodeDxt(src, width, height, isDxt5) {
  const rgba = Buffer.alloc(width * height * 4);
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const blockSize = isDxt5 ? 16 : 8;
  let offset = 0;
  const alphas = new Uint8Array(8);

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      if (offset + blockSize > src.length) return rgba;
      let colorOff = offset;
      let aBitsLo = 0;
      let aBitsHi = 0;
      if (isDxt5) {
        const a0 = src[offset];
        const a1 = src[offset + 1];
        alphas[0] = a0;
        alphas[1] = a1;
        if (a0 > a1) {
          for (let i = 1; i <= 6; i++) alphas[i + 1] = Math.round(((7 - i) * a0 + i * a1) / 7);
        } else {
          for (let i = 1; i <= 4; i++) alphas[i + 1] = Math.round(((5 - i) * a0 + i * a1) / 5);
          alphas[6] = 0;
          alphas[7] = 255;
        }
        aBitsLo = src[offset + 2] | (src[offset + 3] << 8) | (src[offset + 4] << 16);
        aBitsHi = src[offset + 5] | (src[offset + 6] << 8) | (src[offset + 7] << 16);
        colorOff = offset + 8;
      }

      const c0 = src.readUInt16LE(colorOff);
      const c1 = src.readUInt16LE(colorOff + 2);
      const [r0, g0, b0] = rgb565ToRgb888(c0);
      const [r1, g1, b1] = rgb565ToRgb888(c1);
      const colors = [
        [r0, g0, b0, 255],
        [r1, g1, b1, 255],
        (!isDxt5 && c0 <= c1)
          ? [(r0 + r1) >> 1, (g0 + g1) >> 1, (b0 + b1) >> 1, 255]
          : [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3), 255],
        (!isDxt5 && c0 <= c1)
          ? [0, 0, 0, 0]
          : [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3), 255],
      ];
      const bits = src.readUInt32LE(colorOff + 4);

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const pIdx = py * 4 + px;
          const col = colors[(bits >>> (pIdx * 2)) & 3];
          let a = col[3];
          if (isDxt5) {
            const bitPos = pIdx * 3;
            const aIdx = bitPos < 24 ? ((aBitsLo >>> bitPos) & 7) : ((aBitsHi >>> (bitPos - 24)) & 7);
            a = alphas[aIdx];
          }
          const dst = (y * width + x) * 4;
          rgba[dst] = col[0];
          rgba[dst + 1] = col[1];
          rgba[dst + 2] = col[2];
          rgba[dst + 3] = a;
        }
      }
      offset += blockSize;
    }
  }
  return rgba;
}

function readCString(buf, pos) {
  const end = buf.indexOf(0, pos);
  if (end < 0) return { str: '', next: buf.length };
  return { str: buf.toString('ascii', pos, end), next: end + 1 };
}

export function decodeTexToImage(buf) {
  if (!buf || buf.length < 32) return null;
  const direct = detectImageFormat(buf);
  if (direct) return { ext: direct.ext, kind: 'image', data: buf };

  const m1 = readCString(buf, 0);
  if (!m1.str.startsWith('TEXV')) return null;
  const m2 = readCString(buf, m1.next);
  if (!m2.str.startsWith('TEXI')) return null;

  let pos = m2.next;
  if (pos + 28 > buf.length) return null;
  const format = buf.readInt32LE(pos);
  const texWidth = buf.readInt32LE(pos + 8);
  const texHeight = buf.readInt32LE(pos + 12);
  const imgWidth = buf.readInt32LE(pos + 16);
  const imgHeight = buf.readInt32LE(pos + 20);
  pos += 28;

  const m3 = readCString(buf, pos);
  if (!m3.str.startsWith('TEXB')) return null;
  const texbVer = Number(m3.str.slice(4)) || 1;
  pos = m3.next;

  if (pos + 4 > buf.length) return null;
  const imageCount = buf.readInt32LE(pos);
  pos += 4;
  let freeImageFormat = -1;
  if (texbVer >= 3) {
    if (pos + 4 > buf.length) return null;
    freeImageFormat = buf.readInt32LE(pos);
    pos += 4;
  }
  if (texbVer >= 4) {
    if (pos + 4 > buf.length) return null;
    const isVideoMp4 = buf.readInt32LE(pos);
    pos += 4;
    if (isVideoMp4 === 1) freeImageFormat = 35;
  }
  if (imageCount < 1 || pos + 4 > buf.length) return null;

  const mipmapCount = buf.readInt32LE(pos);
  pos += 4;
  if (mipmapCount < 1 || pos + 8 > buf.length) return null;

  const mipWidth = buf.readInt32LE(pos);
  const mipHeight = buf.readInt32LE(pos + 4);
  pos += 8;

  let isLz4 = 0;
  let decompressedSize = 0;
  if (texbVer >= 2) {
    if (pos + 8 > buf.length) return null;
    isLz4 = buf.readInt32LE(pos);
    decompressedSize = buf.readInt32LE(pos + 4);
    pos += 8;
  }
  if (pos + 4 > buf.length) return null;
  const dataSize = buf.readInt32LE(pos);
  pos += 4;

  if (dataSize <= 0 || pos + dataSize > buf.length) return null;
  let payload = buf.subarray(pos, pos + dataSize);
  if (isLz4 === 1 && decompressedSize > 0 && decompressedSize <= 128 * 1024 * 1024) {
    payload = lz4Decompress(payload, decompressedSize);
  }

  if (freeImageFormat === 35 || (payload.length >= 12 && payload.toString('ascii', 4, 8) === 'ftyp')) {
    return { ext: '.mp4', kind: 'video', data: payload };
  }

  const detected = detectImageFormat(payload);
  if (detected) {
    return { ext: detected.ext, kind: 'image', data: payload };
  }

  const w = mipWidth > 0 && mipWidth <= 8192 ? mipWidth : texWidth;
  const h = mipHeight > 0 && mipHeight <= 8192 ? mipHeight : texHeight;
  if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return null;

  const cropW = imgWidth > 0 && imgWidth <= w ? imgWidth : w;
  const cropH = imgHeight > 0 && imgHeight <= h ? imgHeight : h;

  let rgba = null;
  if (format === 0 && payload.length >= w * h * 4) {
    rgba = payload.subarray(0, w * h * 4);
  } else if (format === 4) {
    rgba = decodeDxt(payload, w, h, true);
  } else if (format === 7) {
    rgba = decodeDxt(payload, w, h, false);
  }
  if (!rgba) return null;

  if (cropW < w || cropH < h) {
    const cropped = Buffer.allocUnsafe(cropW * cropH * 4);
    for (let y = 0; y < cropH; y++) {
      rgba.copy(cropped, y * cropW * 4, y * w * 4, y * w * 4 + cropW * 4);
    }
    return { ext: '.png', kind: 'image', data: encodePngRgba(cropW, cropH, cropped), width: cropW, height: cropH };
  }
  return { ext: '.png', kind: 'image', data: encodePngRgba(w, h, rgba), width: w, height: h };
}

export async function parsePkgEntries(pkgPath) {
  const fh = await open(pkgPath, 'r');
  try {
    const head = Buffer.allocUnsafe(16);
    await fh.read(head, 0, 16, 0);
    const magicLen = head.readInt32LE(0);
    if (magicLen <= 0 || magicLen > 32) throw new Error('无效的 PKG 文件头');
    const headerBuf = Buffer.allocUnsafe(4 + magicLen + 4);
    await fh.read(headerBuf, 0, headerBuf.length, 0);
    const magic = headerBuf.toString('ascii', 4, 4 + magicLen);
    if (!magic.startsWith('PKGV')) throw new Error(`不支持的 PKG 魔数：${magic}`);
    const entryCount = headerBuf.readInt32LE(4 + magicLen);
    if (entryCount < 0 || entryCount > 50000) throw new Error('PKG 条目数异常');

    const info = await fh.stat();
    const tableProbeSize = Math.min(info.size, Math.max(65536, entryCount * 260));
    const tableBuf = Buffer.allocUnsafe(tableProbeSize);
    const { bytesRead } = await fh.read(tableBuf, 0, tableProbeSize, 0);
    let pos = 4 + magicLen + 4;
    const entries = [];
    for (let i = 0; i < entryCount; i++) {
      if (pos + 4 > bytesRead) break;
      const nameLen = tableBuf.readInt32LE(pos);
      pos += 4;
      if (nameLen <= 0 || nameLen > 4096 || pos + nameLen + 8 > bytesRead) break;
      const name = tableBuf.toString('utf8', pos, pos + nameLen);
      pos += nameLen;
      const offset = tableBuf.readInt32LE(pos);
      const size = tableBuf.readInt32LE(pos + 4);
      pos += 8;
      entries.push({ name, offset, size });
    }
    const dataStart = pos;
    return { entries, dataStart };
  } finally {
    await fh.close();
  }
}

async function readPkgEntry(pkgPath, dataStart, entry) {
  const fh = await open(pkgPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(entry.size);
    const { bytesRead } = await fh.read(buf, 0, entry.size, dataStart + entry.offset);
    return bytesRead === entry.size ? buf : buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

const NOISE_RE = /(?:particle|mask|noise|lut|smoke|rain|snow|glow|spark|cursor|brush|lens|flare|dust|bubble|star|cloud|fog|light|shadow|overlay|vignette|water_normal|normal|depth|flowmap)/i;

export async function resolveSceneAsset(wallpaper, cacheRoot) {
  const cacheDir = path.join(cacheRoot, wallpaper.workshopId || wallpaper.id);
  const metaPath = path.join(cacheDir, 'meta.json');
  try {
    const cached = JSON.parse(await readFile(metaPath, 'utf8'));
    if (cached?.filename) {
      const fullPath = path.join(cacheDir, cached.filename);
      if ((await stat(fullPath)).isFile()) {
        return { ...cached, fullPath };
      }
    }
  } catch {}

  await mkdir(cacheDir, { recursive: true });
  const pkgPath = path.join(wallpaper.directory, 'scene.pkg');

  try {
    if ((await stat(pkgPath)).isFile()) {
      const { entries, dataStart } = await parsePkgEntries(pkgPath);

      const videos = entries
        .filter((e) => VIDEO_EXTS.has(path.extname(e.name).toLowerCase()) && e.size >= 32 * 1024)
        .sort((a, b) => b.size - a.size);
      if (videos.length > 0) {
        const best = videos[0];
        const ext = path.extname(best.name).toLowerCase();
        const filename = `scene-video${ext}`;
        const fullPath = path.join(cacheDir, filename);
        const data = await readPkgEntry(pkgPath, dataStart, best);
        await writeFile(fullPath, data);
        const meta = { kind: 'video', filename, source: 'pkg-video', origin: best.name };
        await writeFile(metaPath, JSON.stringify(meta));
        return { ...meta, fullPath };
      }

      const texEntries = entries
        .filter((e) => e.name.toLowerCase().endsWith('.tex') && e.size >= 8 * 1024)
        .sort((a, b) => {
          const aNoise = NOISE_RE.test(a.name) ? 1 : 0;
          const bNoise = NOISE_RE.test(b.name) ? 1 : 0;
          if (aNoise !== bNoise) return aNoise - bNoise;
          return b.size - a.size;
        });

      for (const candidate of texEntries.slice(0, 6)) {
        try {
          const raw = await readPkgEntry(pkgPath, dataStart, candidate);
          const decoded = decodeTexToImage(raw);
          if (!decoded || !decoded.data?.length) continue;
          const kind = decoded.kind || 'image';
          const filename = `${kind === 'video' ? 'tex-video' : 'scene-bg'}${decoded.ext}`;
          const fullPath = path.join(cacheDir, filename);
          await writeFile(fullPath, decoded.data);
          const meta = { kind, filename, source: kind === 'video' ? 'tex-video' : 'pkg-tex', origin: candidate.name };
          await writeFile(metaPath, JSON.stringify(meta));
          return { ...meta, fullPath };
        } catch {}
      }
    }
  } catch {}

  const previewCandidates = [wallpaper.preview, 'preview.gif', 'preview.jpg', 'preview.png', 'preview.webp'].filter(Boolean);
  for (const name of previewCandidates) {
    const candidatePath = path.join(wallpaper.directory, name);
    try {
      if ((await stat(candidatePath)).isFile()) {
        const ext = path.extname(name).toLowerCase() || '.jpg';
        const filename = `preview-fallback${ext}`;
        const fullPath = path.join(cacheDir, filename);
        await writeFile(fullPath, await readFile(candidatePath));
        const meta = { kind: 'image', filename, source: 'preview-fallback', origin: name };
        await writeFile(metaPath, JSON.stringify(meta));
        return { ...meta, fullPath };
      }
    } catch {}
  }

  throw Object.assign(new Error('无法从该 Scene 壁纸提取可显示的画面'), { status: 404 });
}
