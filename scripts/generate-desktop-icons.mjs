import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const iconsDir = resolve(rootDir, "desktop/src-tauri/icons");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function encodeIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICON
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dirEntries = [];
  const bodies = [];

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // 32-bit RGBA
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    bodies.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...bodies]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? clamp01((wx * vx + wy * vy) / lenSq) : 0;
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function distToUpperArc(px, py, cx, cy, r, startDeg, endDeg) {
  const dx = px - cx;
  const dy = py - cy;
  const dist = Math.hypot(dx, dy);
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI; // -180..180
  if (deg > 90) deg -= 360;
  if (deg >= startDeg && deg <= endDeg) {
    return Math.abs(dist - r);
  }
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const dStart = Math.hypot(px - (cx + r * Math.cos(sRad)), py - (cy + r * Math.sin(sRad)));
  const dEnd = Math.hypot(px - (cx + r * Math.cos(eRad)), py - (cy + r * Math.sin(eRad)));
  return Math.min(dStart, dEnd);
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - halfW + radius;
  const qy = Math.abs(py - cy) - halfH + radius;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    radius
  );
}

function blendOver(dst, r, g, b, a) {
  const srcA = clamp01(a);
  if (srcA <= 0) return dst;
  const outA = srcA + dst[3] * (1 - srcA);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (r * srcA + dst[0] * dst[3] * (1 - srcA)) / outA,
    (g * srcA + dst[1] * dst[3] * (1 - srcA)) / outA,
    (b * srcA + dst[2] * dst[3] * (1 - srcA)) / outA,
    outA,
  ];
}

function sampleAppPixel(u, v, pxScale) {
  // u, v in 0..24 viewBox
  const aa = 0.7 / pxScale;
  let col = [0, 0, 0, 0];

  // Outer rounded badge
  const boxDist = sdRoundedBox(u, v, 12, 12, 10.9, 10.9, 4.6);
  const bgAlpha = 1 - smoothstep(-aa, aa, boxDist);
  if (bgAlpha > 0) {
    const grad = clamp01(v / 24);
    const bgR = 11 + grad * 9;
    const bgG = 16 + grad * 10;
    const bgB = 26 + grad * 16;
    col = blendOver(col, bgR / 255, bgG / 255, bgB / 255, bgAlpha);

    // Top subtle cyan horizon glow inside badge
    const glow = Math.exp(-Math.pow((v - 4) / 6, 2)) * 0.14 * bgAlpha;
    col = blendOver(col, 6 / 255, 182 / 255, 212 / 255, glow);

    // Subtle rim border
    const rimDist = Math.abs(boxDist + 0.32);
    const rimAlpha = (1 - smoothstep(0.18, 0.35 + aa, rimDist)) * 0.45 * bgAlpha;
    col = blendOver(col, 56 / 255, 189 / 255, 248 / 255, rimAlpha);
  }

  const strokeCov = (dist, halfWidth) =>
    1 - smoothstep(halfWidth - aa, halfWidth + aa, dist);

  // Outer radar arc (#06B6D4)
  const outerArc = distToUpperArc(u, v, 12, 14.7, 7.6, -172, -8);
  col = blendOver(col, 6 / 255, 182 / 255, 212 / 255, strokeCov(outerArc, 0.85) * 0.96);

  // Inner telemetry arc (#22D3EE, softer)
  const innerArc = distToUpperArc(u, v, 12, 14.7, 4.6, -172, -8);
  col = blendOver(col, 34 / 255, 211 / 255, 238 / 255, strokeCov(innerArc, 0.68) * 0.5);

  // Horizon baseline (#94A3B8)
  const horizon = distToSegment(u, v, 3.6, 16.9, 20.4, 16.9);
  col = blendOver(col, 148 / 255, 163 / 255, 184 / 255, strokeCov(horizon, 0.68) * 0.78);

  // Vector needle (#22D3EE)
  const needle = distToSegment(u, v, 12, 14.7, 16.9, 7.7);
  col = blendOver(col, 34 / 255, 211 / 255, 238 / 255, strokeCov(needle, 0.92));

  // Core beacon (#F1F5F9)
  const core = Math.hypot(u - 12, v - 14.7);
  col = blendOver(col, 241 / 255, 245 / 255, 249 / 255, strokeCov(core, 1.85));

  // Target lock dot (#10B981)
  const target = Math.hypot(u - 17.1, v - 7.3);
  col = blendOver(col, 16 / 255, 185 / 255, 129 / 255, strokeCov(target, 1.45));

  return col;
}

function sampleTrayPixel(u, v, pxScale) {
  const aa = 0.75 / pxScale;
  let alpha = 0;

  const strokeCov = (dist, halfWidth) =>
    1 - smoothstep(halfWidth - aa, halfWidth + aa, dist);

  const outerArc = distToUpperArc(u, v, 12, 15.2, 8.6, -175, -5);
  alpha = Math.max(alpha, strokeCov(outerArc, 1.15));

  const innerArc = distToUpperArc(u, v, 12, 15.2, 5.1, -175, -5);
  alpha = Math.max(alpha, strokeCov(innerArc, 0.95) * 0.72);

  const horizon = distToSegment(u, v, 2.8, 17.8, 21.2, 17.8);
  alpha = Math.max(alpha, strokeCov(horizon, 0.95));

  const needle = distToSegment(u, v, 12, 15.2, 17.4, 7.2);
  alpha = Math.max(alpha, strokeCov(needle, 1.15));

  const core = Math.hypot(u - 12, v - 15.2);
  alpha = Math.max(alpha, strokeCov(core, 2.1));

  const target = Math.hypot(u - 17.6, v - 6.8);
  alpha = Math.max(alpha, strokeCov(target, 1.6));

  return [1, 1, 1, clamp01(alpha)];
}

function renderIcon(size, sampler) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = size <= 64 ? 4 : 2;
  const pxScale = size / 24;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const px = x + (sx + 0.5) / sub;
          const py = y + (sy + 0.5) / sub;
          const u = (px / size) * 24;
          const v = (py / size) * 24;
          const [r, g, b, a] = sampler(u, v, pxScale);
          rSum += r * a;
          gSum += g * a;
          bSum += b * a;
          aSum += a;
        }
      }

      const samples = sub * sub;
      const avgA = aSum / samples;
      const idx = (y * size + x) * 4;
      if (avgA > 0) {
        rgba[idx] = Math.round(clamp01(rSum / aSum) * 255);
        rgba[idx + 1] = Math.round(clamp01(gSum / aSum) * 255);
        rgba[idx + 2] = Math.round(clamp01(bSum / aSum) * 255);
        rgba[idx + 3] = Math.round(clamp01(avgA) * 255);
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

mkdirSync(iconsDir, { recursive: true });

const png32 = renderIcon(32, sampleAppPixel);
const png128 = renderIcon(128, sampleAppPixel);
const png256 = renderIcon(256, sampleAppPixel);
const png512 = renderIcon(512, sampleAppPixel);
const trayTemplatePng = renderIcon(32, sampleTrayPixel);
const ico = encodeIcoFromPngs([
  { size: 32, png: png32 },
  { size: 128, png: png128 },
]);

writeFileSync(resolve(iconsDir, "32x32.png"), png32);
writeFileSync(resolve(iconsDir, "128x128.png"), png128);
writeFileSync(resolve(iconsDir, "128x128@2x.png"), png256);
writeFileSync(resolve(iconsDir, "icon.png"), png512);
writeFileSync(resolve(iconsDir, "tray-template.png"), trayTemplatePng);
writeFileSync(resolve(iconsDir, "icon.ico"), ico);

console.log(`Generated desktop icons in ${iconsDir}`);
