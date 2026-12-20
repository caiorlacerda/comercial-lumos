// Escritor de zip determinístico, compartilhado pelos pacotes do editor (Premiere e DaVinci Resolve).
// Ordem por caminho, data fixa (2026-01-01), pastas incluídas, modos unix preservados.
import { crc32, deflateRawSync } from "node:zlib";

/**
 * @param {string} pasta pasta raiz dentro do zip
 * @param {{ caminho: string, conteudo: Buffer, modo: number }[]} entradas caminhos já com a pasta raiz na frente
 * @returns {Buffer}
 */
export function criarZip(pasta, entradas) {
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const data = new Date(Date.UTC(2026, 0, 1));
  const dosHora = 0;
  const dosData = ((data.getUTCFullYear() - 1980) << 9) | ((data.getUTCMonth() + 1) << 5) | data.getUTCDate();

  const pastas = new Set([pasta]);
  for (const e of entradas) {
    const partes = e.caminho.split("/").slice(0, -1);
    for (let i = 1; i <= partes.length; i++) pastas.add(partes.slice(0, i).join("/"));
  }
  const todas = [
    ...[...pastas].map((p) => ({ caminho: `${p}/`, conteudo: Buffer.alloc(0), modo: 0o040755, pasta: true })),
    ...entradas.map((e) => ({ ...e, modo: 0o100000 | e.modo, pasta: false })),
  ].sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));

  const locais = [];
  const centrais = [];
  let deslocamento = 0;
  for (const e of todas) {
    const nome = Buffer.from(e.caminho, "utf8");
    const comprimido = e.pasta ? Buffer.alloc(0) : deflateRawSync(e.conteudo, { level: 9 });
    const metodo = e.pasta ? 0 : 8;
    const crc = e.pasta ? 0 : crc32(e.conteudo) >>> 0;
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(metodo), u16(dosHora), u16(dosData),
      u32(crc), u32(comprimido.length), u32(e.conteudo.length), u16(nome.length), u16(0), nome, comprimido,
    ]);
    const central = Buffer.concat([
      u32(0x02014b50), u16((3 << 8) | 20), u16(20), u16(0x0800), u16(metodo), u16(dosHora), u16(dosData),
      u32(crc), u32(comprimido.length), u32(e.conteudo.length), u16(nome.length), u16(0), u16(0), u16(0), u16(0),
      u32(((e.modo << 16) | (e.pasta ? 0x10 : 0)) >>> 0), u32(deslocamento), nome,
    ]);
    locais.push(local);
    centrais.push(central);
    deslocamento += local.length;
  }
  const diretorioCentral = Buffer.concat(centrais);
  const fim = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(todas.length), u16(todas.length), u32(diretorioCentral.length), u32(deslocamento), u16(0),
  ]);
  return Buffer.concat([...locais, diretorioCentral, fim]);

}
