// Confere que packages/premiere-cep/host/index.jsx continua sendo ES3 PURO e só usa APIs que o ExtendScript do Premiere tem.
// O ExtendScript do Premiere é ECMAScript 3: NÃO existe o objeto JSON (só aparece por acaso com o painel CC Libraries aberto),
// nem Array.isArray, Object.keys, .forEach, .map, .trim etc. Sintaxe E APIs são barradas aqui; o teste em
// packages/premiere-cep/test/host-es3.test.ts roda o host num sandbox sem esses globais.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const defaultFile = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/premiere-cep/host/index.jsx");

/**
 * Troca por espaços tudo que não é código: comentários, strings e literais de regex (mantém as quebras de linha).
 * Assim "JSON" dentro de comentário ou de texto não conta, e uma aspa dentro de outro tipo de aspa não confunde.
 */
export function stripNonCode(source) {
  let out = "";
  let i = 0;
  let lastSignificant = "";
  const blank = (text) => text.replace(/[^\n]/g, " ");
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      out += blank(source.slice(i, stop));
      i = stop;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += blank(source.slice(i, stop));
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      out += blank(source.slice(i, j + 1));
      i = j + 1;
      lastSignificant = "x";
      continue;
    }
    if (c === "/" && (lastSignificant === "" || "(,=:[!&|?{};+-*%<>~^".includes(lastSignificant))) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && (inClass || source[j] !== "/") && source[j] !== "\n") {
        if (source[j] === "\\") j += 1;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j += 1;
      }
      out += blank(source.slice(i, j + 1));
      i = j + 1;
      lastSignificant = "x";
      continue;
    }
    out += c;
    if (!/\s/.test(c)) lastSignificant = c;
    i += 1;
  }
  return out;
}

const rules = [
  // Sintaxe
  { re: /`/, message: "template string" },
  { re: /\bconst\b/, message: "const" },
  { re: /\blet\b/, message: "let" },
  { re: /=>/, message: "arrow function" },
  { re: /\basync\b/, message: "async" },
  { re: /\bawait\b/, message: "await" },
  { re: /\bclass\b/, message: "class" },
  { re: /\.\.\./, message: "spread" },
  { re: /,\s*[}\]]/, message: "trailing comma" },
  // APIs que o ExtendScript do Premiere não tem
  { re: /\bJSON\b/, message: "JSON não existe no ExtendScript do Premiere (use luluJsonStringify/luluJsonParse)" },
  { re: /\bArray\.isArray\b/, message: "Array.isArray (ES5)" },
  { re: /\bObject\.(keys|values|entries|assign|create|defineProperty|freeze|getPrototypeOf)\b/, message: "Object.* de ES5+" },
  { re: /\bDate\.now\b/, message: "Date.now (ES5)" },
  { re: /\.(trim|trimStart|trimEnd|startsWith|endsWith|includes|repeat|padStart|padEnd)\s*\(/, message: "método de String/Array de ES5+" },
  { re: /\.(forEach|map|filter|some|every|reduce|reduceRight|find|findIndex|bind)\s*\(/, message: "método de Array/Function de ES5+" },
  { re: /\bnew\s+(Map|Set|WeakMap|Promise|Symbol)\b|\bPromise\b/, message: "Map/Set/Promise" },
];

/** Devolve a lista de problemas do texto do host (vazia = ok). */
export function checkHostSource(source, file = "host/index.jsx") {
  const problems = [];
  const lines = stripNonCode(source).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    for (const rule of rules) {
      if (rule.re.test(line)) problems.push(`${file}:${index + 1} ${rule.message}`);
    }
  }
  const required = [
    "getActiveSequenceInfo", "seekToTicks", "syncLuluMarkers", "updateSingleMarker", "luluHostPing", "luluListMarkerIds",
    "luluRemoveMarkers", "luluJsonStringify", "luluJsonParse",
  ];
  for (const name of required) {
    if (!new RegExp(`function\\s+${name}\\s*\\(`).test(source)) problems.push(`${file} missing ${name}`);
  }
  if (!source.includes("[lulu:")) problems.push(`${file} missing [lulu:] idempotency tag`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ? resolve(process.argv[2]) : defaultFile;
  const problems = checkHostSource(readFileSync(file, "utf8"), file);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("ExtendScript ES3 ok:", file);
}
