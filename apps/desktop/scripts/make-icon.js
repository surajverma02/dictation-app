// Generates a crisp 256x256 PNG-inside-ICO Windows app icon using built-in Node zlib.
// Zero external dependencies required.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIZE = 256;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createPngRgba(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0; // filter type None
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function wrapPngInIco(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size; // width (0 means 256)
  entry[1] = size >= 256 ? 0 : size; // height (0 means 256)
  entry[2] = 0; // palette count
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(6 + 16, 12); // image offset

  return Buffer.concat([header, entry, pngBuf]);
}

function inRoundedRect(x, y, rx, ry, rw, rh, radius) {
  const dx = Math.max(rx + radius - x, 0, x - (rx + rw - radius));
  const dy = Math.max(ry + radius - y, 0, y - (ry + rh - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function renderIcon() {
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    const i = (y * SIZE + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  };

  const cx = SIZE / 2;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (!inRoundedRect(x, y, 8, 8, SIZE - 16, SIZE - 16, 48)) {
        continue;
      }

      // Outer charcoal ink border
      if (!inRoundedRect(x, y, 16, 16, SIZE - 32, SIZE - 32, 40)) {
        setPx(x, y, 0x2f, 0x2a, 0x24);
        continue;
      }

      // Warm parchment fill with subtle top-to-bottom shading
      const shade = Math.round(((y - 16) / (SIZE - 32)) * 12);
      setPx(x, y, 0xf6 - shade, 0xf0 - shade, 0xe2 - shade);

      // Subtle red left margin line evoking the Paper Page
      if (x >= 46 && x <= 48 && y >= 24 && y <= SIZE - 24) {
        setPx(x, y, 0xbc, 0x7c, 0x72);
      }

      // Terracotta microphone capsule
      if (inRoundedRect(x, y, cx - 28, 52, 56, 94, 28)) {
        setPx(x, y, 0xb5, 0x45, 0x2a);
        // Subtle warm highlight
        if (inRoundedRect(x, y, cx - 18, 64, 10, 48, 5)) {
          setPx(x, y, 0xd4, 0x6c, 0x4f);
        }
      }

      // Ink cradle arc
      const arcDx = x - cx;
      const arcDy = y - 118;
      const arcDist = Math.hypot(arcDx, arcDy);
      if (y >= 112 && arcDist >= 44 && arcDist <= 55) {
        setPx(x, y, 0x2c, 0x27, 0x20);
      }

      // Stem
      if (x >= cx - 6 && x <= cx + 6 && y >= 166 && y <= 198) {
        setPx(x, y, 0x2c, 0x27, 0x20);
      }

      // Base bar
      if (inRoundedRect(x, y, cx - 40, 194, 80, 12, 6)) {
        setPx(x, y, 0x2c, 0x27, 0x20);
      }
    }
  }

  const png = createPngRgba(SIZE, SIZE, rgba);
  const ico = wrapPngInIco(png, SIZE);
  const outDir = path.resolve(__dirname, '..', 'build');
  fs.mkdirSync(outDir, { recursive: true });
  const icoPath = path.join(outDir, 'icon.ico');
  const pngPath = path.join(outDir, 'icon.png');
  fs.writeFileSync(icoPath, ico);
  fs.writeFileSync(pngPath, png);
  console.log(`Generated icon: ${icoPath} (${ico.length} bytes)`);
}

renderIcon();
