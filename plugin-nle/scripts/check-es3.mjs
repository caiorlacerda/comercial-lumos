import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const file = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/premiere-cep/host/index.jsx");
const source = readFileSync(file, "utf8");
const stripped = source
  .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
  .replace(/"(?:\\.|[^"\\])*"/g, (text) => text.replace(/[^\n]/g, " "))
  .replace(/'(?:\\.|[^'\\])*'/g, (text) => text.replace(/[^\n]/g, " "))
  .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

const rules = [
  { re: /`/, message: "template string" },
  { re: /\bconst\b/, message: "const" },
  { re: /\blet\b/, message: "let" },
  { re: /=>/, message: "arrow function" },
  { re: /\basync\b/, message: "async" },
  { re: /\bawait\b/, message: "await" },
  { re: /\bclass\b/, message: "class" },
  { re: /\.\.\./, message: "spread" },
  { re: /,\s*[}\]]/, message: "trailing comma" },
];

const problems = [];
const lines = stripped.split("\n");
for (let index = 0; index < lines.length; index += 1) {
  const line = lines[index] ?? "";
  for (const rule of rules) {
    if (rule.re.test(line)) problems.push(`${file}:${index + 1} ${rule.message}`);
  }
}

const required = ["getActiveSequenceInfo", "seekToTicks", "syncLuluMarkers", "updateSingleMarker", "luluHostPing", "luluListMarkerIds", "luluRemoveMarkers"];
for (const name of required) {
  if (!new RegExp(`function\\s+${name}\\s*\\(`).test(source)) problems.push(`${file} missing ${name}`);
}
if (!source.includes("[lulu:")) problems.push(`${file} missing [lulu:] idempotency tag`);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}

console.log("ExtendScript ES3 ok:", file);
