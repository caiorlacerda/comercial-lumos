import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "../dist");
const outFile = resolve(here, "../release/lulu-revisao-unsigned.zxp");
const mime = Buffer.from("application/vnd.adobe.air-package+zip");

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function u16(value) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16LE(value & 0xffff);
  return buffer;
}

function u32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0);
  return buffer;
}

function stamp() {
  const date = new Date(Date.UTC(2026, 0, 1));
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return { time, day };
}

function pack(name, data, method) {
  const compressed = method === 0 ? data : deflateRawSync(data);
  return {
    name: Buffer.from(name),
    data,
    compressed,
    method,
    crc: crc32(data) >>> 0,
  };
}

try {
  statSync(dist);
} catch {
  console.error("Pasta dist ausente. Rode npm run build antes de empacotar.");
  process.exit(1);
}

const clock = stamp();
const files = walk(dist)
  .map((full) => relative(dist, full).split("\\").join("/"))
  .filter((name) => !name.endsWith(".map"))
  .sort()
  .map((name) => pack(name, readFileSync(join(dist, name)), 8));

const entries = [pack("mimetype", mime, 0), ...files.filter((file) => file.name.toString() !== "mimetype")];
const locals = [];
const centrals = [];
let offset = 0;

for (const entry of entries) {
  const local = Buffer.concat([
    u32(0x04034b50),
    u16(20),
    u16(0),
    u16(entry.method),
    u16(clock.time),
    u16(clock.day),
    u32(entry.crc),
    u32(entry.compressed.length),
    u32(entry.data.length),
    u16(entry.name.length),
    u16(0),
    entry.name,
    entry.compressed,
  ]);
  const central = Buffer.concat([
    u32(0x02014b50),
    u16(20),
    u16(20),
    u16(0),
    u16(entry.method),
    u16(clock.time),
    u16(clock.day),
    u32(entry.crc),
    u32(entry.compressed.length),
    u32(entry.data.length),
    u16(entry.name.length),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    u32(0),
    u32(offset),
    entry.name,
  ]);
  locals.push(local);
  centrals.push(central);
  offset += local.length;
}

const centralDir = Buffer.concat(centrals);
const eocd = Buffer.concat([
  u32(0x06054b50),
  u16(0),
  u16(0),
  u16(entries.length),
  u16(entries.length),
  u32(centralDir.length),
  u32(offset),
  u16(0),
]);
const zip = Buffer.concat([...locals, centralDir, eocd]);

const signature = zip.readUInt32LE(0);
const method = zip.readUInt16LE(8);
const flags = zip.readUInt16LE(6);
const nameLength = zip.readUInt16LE(26);
const name = zip.subarray(30, 30 + nameLength).toString("utf8");
const payload = zip.subarray(30 + nameLength, 30 + nameLength + mime.length).toString("utf8");
if (signature !== 0x04034b50 || method !== 0 || flags !== 0 || name !== "mimetype" || payload !== mime.toString("utf8")) {
  console.error("O ZXP não colocou o mimetype como primeiro arquivo armazenado sem compressão.");
  process.exit(1);
}

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, zip);
console.log(`ZXP sem assinatura: ${outFile}`);
console.log("Para distribuir, assine com ZXPSignCmd:");
console.log(`  ZXPSignCmd -sign ${outFile} lulu-revisao.zxp certificado.p12 senha`);
console.log("Sem assinatura, use os scripts install-dev (PlayerDebugMode) para testar no Premiere.");
