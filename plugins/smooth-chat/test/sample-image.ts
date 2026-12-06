// A sample PNG made at test time, so tests need no image file from the repo: 1400 x 900 pixels of
// flat color panels, stored without compression (about 3.8 MB), so a thumbnail is clearly smaller.
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function samplePng(width = 1400, height = 900): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * row] = 0; // no filter
    for (let x = 1; x < row; x += 1) {
      const pixel = Math.floor((x - 1) / 3);
      const panel = Math.floor(pixel / 350) + 4 * Math.floor(y / 300);
      raw[y * row + x] = 60 + ((panel * 37 + ((x - 1) % 3) * 50) % 160);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let cached: string | null = null;

/** Path of the sample PNG, written once per test process. */
export function samplePngPath(): string {
  if (!cached) {
    cached = path.join(tmpdir(), `smooth-chat-sample-${process.pid}.png`);
    writeFileSync(cached, samplePng());
  }
  return cached;
}
