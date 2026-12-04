// Gera os ícones do app a partir de scripts/icons/icon.svg (rodar depois de mudar o SVG):
//   node scripts/icons/make-icons.mjs
// - public/icons/icon-{192,512}.png: cantos arredondados (purpose "any")
// - public/icons/maskable-512.png: quadrado cheio (purpose "maskable"; o Android recorta no formato do sistema)
// - src/app/apple-icon.png (180, quadrado cheio: o iOS arredonda), src/app/icon.svg e src/app/favicon.ico
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const svg = readFileSync(new URL("./icon.svg", import.meta.url));
const rounded = Buffer.from(
  svg.toString().replace('<rect width="512" height="512" fill="url(#sky)"/>', '<rect width="512" height="512" rx="112" fill="url(#sky)"/>')
    .replace("<defs>", '<defs><clipPath id="card"><rect width="512" height="512" rx="112"/></clipPath>')
    .replace('<g transform="translate(0 -36)">', '<g clip-path="url(#card)"><g transform="translate(0 -36)">')
    .replace("  </g>\n</svg>", "  </g></g>\n</svg>"),
);
const png = (src, size) => sharp(src, { density: Math.ceil((72 * size) / 512) * 2 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", await png(rounded, 192));
writeFileSync("public/icons/icon-512.png", await png(rounded, 512));
writeFileSync("public/icons/maskable-512.png", await png(svg, 512));
writeFileSync("src/app/apple-icon.png", await png(svg, 180));
writeFileSync("src/app/icon.svg", rounded);

// favicon.ico com PNGs de 16, 32 e 48 (ICO aceita PNG dentro desde o Vista)
const sizes = [16, 32, 48];
const imgs = await Promise.all(sizes.map((s) => png(rounded, s)));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s, e);
  header.writeUInt8(s, e + 1);
  header.writeUInt16LE(1, e + 4);
  header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(imgs[i].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += imgs[i].length;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([header, ...imgs]));
console.log("ícones gerados");
