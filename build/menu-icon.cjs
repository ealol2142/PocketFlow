// Regenerate the two 8-bit menu resources with Node and sharp.
// The mark stays centered while the canvas height reserves room for the label.
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const sharp = require("sharp");

async function render(focused) {
  const size = 120,
    offset = 14 + 40 + 256 * 4;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
    <rect width="120" height="120" fill="white"/>
    <g fill="none" stroke="black" stroke-width="${focused ? 5.5 : 3.5}" stroke-linejoin="round" stroke-linecap="round">
      <path d="M27 99V33Q27 21 39 21H66C83 21 95 32 95 48C95 65 83 76 66 76H49L55 68C59 63 63 61 70 59C77 57 80 53 80 48C80 41 74 36 66 36H42V76Q42 91 27 99Z"/>
      <path d="M51 59Q55 49 68 45"/>
      <path d="M48 86H72Q64 98 41 98"/>
    </g>
  </svg>`;
  const pixels = await sharp(Buffer.from(svg), { density: 288 })
    .resize(size, size)
    .greyscale()
    .raw()
    .toBuffer();
  const bmp = Buffer.alloc(offset + size * size);
  bmp.write("BM");
  for (const [at, n] of [
    [2, bmp.length],
    [10, offset],
    [14, 40],
    [18, size],
    [22, size],
    [34, size * size],
    [46, 256],
  ])
    bmp.writeUInt32LE(n, at);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(8, 28);
  for (let i = 0; i < 256; i++) bmp.fill(i, 54 + i * 4, 57 + i * 4);
  for (let y = 0; y < size; y++) pixels.copy(bmp, offset + (size - 1 - y) * size, y * size, (y + 1) * size);
  writeFileSync(join(__dirname, "../cmd/worker/icons", focused ? "pocketflow_f.bmp" : "pocketflow.bmp"), bmp);
}
Promise.all([render(false), render(true)]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
