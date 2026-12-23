import { nativeImage, type NativeImage } from 'electron';

/**
 * Generates a crisp 16x16 paper-and-terracotta microphone icon in memory
 * so no external binary icon asset is needed during development.
 */
export function createTrayIcon(): NativeImage {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    // Electron nativeImage.createFromBitmap uses BGRA on Windows.
    buf[idx] = b;
    buf[idx + 1] = g;
    buf[idx + 2] = r;
    buf[idx + 3] = a;
  };

  // Warm rounded paper badge background (#f6f1e6) with subtle ink border (#22201c).
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const corner =
        (x === 0 || x === size - 1) && (y === 0 || y === size - 1);
      if (corner) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }
      const isBorder = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      if (isBorder) {
        setPixel(x, y, 0x3b, 0x35, 0x2c, 255);
      } else {
        setPixel(x, y, 0xf6, 0xf1, 0xe6, 255);
      }
    }
  }

  // Terracotta microphone capsule (#b5452a) centered.
  for (let y = 3; y <= 8; y += 1) {
    for (let x = 6; x <= 9; x += 1) {
      if ((y === 3 || y === 8) && (x === 6 || x === 9)) continue;
      setPixel(x, y, 0xb5, 0x45, 0x2a, 255);
    }
  }

  // Ink cradle arc & stem (#22201c).
  for (let x = 4; x <= 11; x += 1) {
    if (x === 4 || x === 11) {
      setPixel(x, 7, 0x22, 0x20, 0x1c, 255);
      setPixel(x, 8, 0x22, 0x20, 0x1c, 255);
    }
    if (x >= 5 && x <= 10) {
      setPixel(x, 9, 0x22, 0x20, 0x1c, 255);
    }
  }
  setPixel(7, 10, 0x22, 0x20, 0x1c, 255);
  setPixel(8, 10, 0x22, 0x20, 0x1c, 255);
  setPixel(7, 11, 0x22, 0x20, 0x1c, 255);
  setPixel(8, 11, 0x22, 0x20, 0x1c, 255);
  for (let x = 5; x <= 10; x += 1) {
    setPixel(x, 12, 0x22, 0x20, 0x1c, 255);
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}
