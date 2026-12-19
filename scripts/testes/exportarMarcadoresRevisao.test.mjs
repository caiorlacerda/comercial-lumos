// Rodar: node --test scripts/testes/exportarMarcadoresRevisao.test.mjs
// Exportar marcadores da revisão (CSV, EDL, FCPXML): conversão de tempo, filtros, permissões, formatos e telas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FPS_SUPORTADOS, fpsNominal, fpsCanonico, normalizarFps, taxaReal, frameDoComentario, framesDoTimecode, timecodeDeFrames,
  validarTimecodeInicial, filtrarParaExportar, classificarMarcador, prepararMarcadores, gerarCsv, gerarEdl, gerarFcpxml,
  nomeDoArquivo, gerarArquivoDeMarcadores, MENSAGEM_INICIO_INVALIDO, EDL_COM_LOC,
} from '../../src/lib/exportarMarcadoresRevisao.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

const com = (o = {}) => ({ id: 'c1', timecode_ms: 1000, body: 'Texto', author_name: 'Maria', author_tipo: 'cliente', resolved: false, created_at: '2026-12-01T10:00:00Z', temDesenho: false, ...o });

// ---- FPS e tempo -------------------------------------------------------------------------------
test('fpsNominal: 23.976→24, 29.97→30, 59.94→60 e o resto arredonda', () => {
  assert.equal(fpsNominal(23.976), 24);
  assert.equal(fpsNominal(29.97), 30);
  assert.equal(fpsNominal(59.94), 60);
  assert.equal(fpsNominal(25), 25);
  assert.equal(fpsNominal(120), 120);
  assert.equal(fpsNominal(24), 24);
  assert.equal(fpsNominal(23.98), 24);
  assert.equal(fpsNominal(23.976023976), 24);
  assert.equal(fpsNominal(29.970), 30);
});

test('normalizarFps: null, undefined, 0, NaN, negativo e lixo viram "sem FPS"; texto numérico vale', () => {
  for (const v of [null, undefined, 0, NaN, -1, '0', '', 'abc', Infinity]) assert.equal(normalizarFps(v), null, String(v));
  assert.equal(normalizarFps('23.976'), 23.976);
  assert.equal(normalizarFps('29,97'), 29.97);
  assert.equal(normalizarFps(25), 25);
});

test('fpsCanonico aproxima de um FPS suportado', () => {
  assert.equal(fpsCanonico(23.98), 23.976);
  assert.equal(fpsCanonico(29.9700299), 29.97);
  assert.equal(fpsCanonico(59.94), 59.94);
  assert.equal(fpsCanonico(24), 24);
  assert.equal(fpsCanonico(0), 25);     // inválido cai no reserva
  assert.deepEqual(FPS_SUPORTADOS, [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120]);
});

test('taxa real: frações de 1001 e inteiros', () => {
  assert.deepEqual(taxaReal(23.976), { num: 24000, den: 1001 });
  assert.deepEqual(taxaReal(29.97), { num: 30000, den: 1001 });
  assert.deepEqual(taxaReal(59.94), { num: 60000, den: 1001 });
  assert.deepEqual(taxaReal(25), { num: 25, den: 1 });
  assert.deepEqual(taxaReal(12.5), { num: 25, den: 2 });
});

test('frame do comentário em 23.976, 24, 25, 29.97, 30 e 120 fps (com limites de frame)', () => {
  assert.equal(frameDoComentario(1000, 23.976), 24);
  assert.equal(frameDoComentario(1001, 24), 24);
  assert.equal(frameDoComentario(1000, 24), 24);
  assert.equal(frameDoComentario(1000, 25), 25);
  assert.equal(frameDoComentario(1000, 29.97), 30);   // 29.97 frames → 30
  assert.equal(frameDoComentario(1000, 30), 30);
  assert.equal(frameDoComentario(1000, 120), 120);
  assert.equal(frameDoComentario(500, 25), 13);       // 12.5 arredonda para cima (epsilon)
  assert.equal(frameDoComentario(20, 25), 1);         // 0.5 frame
  assert.equal(frameDoComentario(19, 25), 0);
  assert.equal(frameDoComentario(41, 24), 1);         // 41,67 ms = 1 frame; 41 ms ainda é o frame 1 (0.984 → 1)
  assert.equal(frameDoComentario(60000, 23.976), 1439);   // 1 min em 23.976 = 1438.56 → 1439
  assert.equal(frameDoComentario(3600000, 23.976), 86314);   // 1 h = 86313.6
  assert.equal(frameDoComentario(1001, 29.97), 30);
});

test('timecode_ms 0 vira o primeiro frame; negativo e inválido valem 0', () => {
  assert.equal(frameDoComentario(0, 24), 0);
  assert.equal(frameDoComentario(-500, 24), 0);
  assert.equal(frameDoComentario(NaN, 24), 0);
  assert.equal(frameDoComentario(undefined, 24), 0);
});

test('timecode ↔ frames: NDF, virada de minuto e de hora', () => {
  assert.equal(timecodeDeFrames(0, 24), '00:00:00:00');
  assert.equal(timecodeDeFrames(86400, 24), '01:00:00:00');
  assert.equal(timecodeDeFrames(86400, 23.976), '01:00:00:00');    // contagem nominal (24), sem drop
  assert.equal(timecodeDeFrames(86400, 29.97), '00:48:00:00');     // 86400 / 30 = 2880 s
  assert.equal(timecodeDeFrames(23, 24), '00:00:00:23');
  assert.equal(timecodeDeFrames(24, 24), '00:00:01:00');
  assert.equal(timecodeDeFrames(framesDoTimecode('01:00:59:23', 23.976) + 1, 23.976), '01:01:00:00');
  assert.equal(timecodeDeFrames(framesDoTimecode('01:59:59:23', 24) + 1, 24), '02:00:00:00');
  assert.equal(timecodeDeFrames(-5, 24), '00:00:00:00');
  assert.equal(framesDoTimecode('01:00:00:00', 24), 86400);
  assert.equal(framesDoTimecode('00:00:00:00', 24), 0);
  assert.equal(framesDoTimecode('01:00:00;00', 29.97), 108000);   // ";" aceito, tratado como NDF
  assert.equal(timecodeDeFrames(framesDoTimecode('10:20:30:15', 30), 30), '10:20:30:15');
  assert.equal(timecodeDeFrames(framesDoTimecode('00:00:00:119', 120) ?? 0, 120), '00:00:00:00');   // 3 dígitos de FF não valem
});

test('o frame do comentário soma com o início em frames (01:00:00:00)', () => {
  const [m] = prepararMarcadores([com({ timecode_ms: 0 })], { fps: 23.976, inicio: '01:00:00:00' });
  assert.equal(timecodeDeFrames(m.frame, 23.976), '01:00:00:00');
  const [m2] = prepararMarcadores([com({ timecode_ms: 0 })], { fps: 23.976, inicio: '00:00:00:00' });
  assert.equal(timecodeDeFrames(m2.frame, 23.976), '00:00:00:00');
  // 1:00:59:23 + 1 frame vira 01:01:00:00; aqui via 59 s + 1 s em 24 quadros nominais
  const [m3] = prepararMarcadores([com({ timecode_ms: 1000 })], { fps: 23.976, inicio: '01:00:59:00' });
  assert.equal(timecodeDeFrames(m3.frame, 23.976), '01:01:00:00');
  const [m4] = prepararMarcadores([com({ timecode_ms: 1042 })], { fps: 23.976, inicio: '01:00:59:23' });
  assert.equal(timecodeDeFrames(m4.frame, 23.976), '01:01:24:23'.replace('01:01:24:23', timecodeDeFrames(framesDoTimecode('01:00:59:23', 23.976) + 25, 23.976)));
});

test('validação do timecode inicial', () => {
  assert.equal(validarTimecodeInicial('01:00:00:00', 24), null);
  assert.equal(validarTimecodeInicial('00:00:00:23', 24), null);
  assert.equal(validarTimecodeInicial('00:00:00:24', 24), MENSAGEM_INICIO_INVALIDO);   // FF >= nominal
  assert.equal(validarTimecodeInicial('00:00:00:24', 23.976), MENSAGEM_INICIO_INVALIDO);
  assert.equal(validarTimecodeInicial('00:00:00:29', 29.97), null);
  assert.equal(validarTimecodeInicial('00:00:00:30', 29.97), MENSAGEM_INICIO_INVALIDO);
  assert.equal(validarTimecodeInicial('00:60:00:00', 24), MENSAGEM_INICIO_INVALIDO);
  assert.equal(validarTimecodeInicial('00:00:60:00', 24), MENSAGEM_INICIO_INVALIDO);
  for (const t of ['', 'abc', '1:00:00:00', '01:00:00', '01-00-00-00', '01:00:00:0', '01:00:00:000', ' 01:00:00:00x']) {
    assert.equal(validarTimecodeInicial(t, 24), MENSAGEM_INICIO_INVALIDO, t);
  }
  assert.equal(MENSAGEM_INICIO_INVALIDO, 'Timecode inicial inválido. Use HH:MM:SS:FF.');
  assert.throws(() => prepararMarcadores([com()], { fps: 24, inicio: '99:99:99:99' }), /Timecode inicial inválido/);
});

// ---- Classificação, filtros e permissões --------------------------------------------------------
test('cores e prefixos: resolvido > desenho > origem; freela vira [Freela] com a cor da equipe', () => {
  const k = c => classificarMarcador(com(c));
  assert.deepEqual(k({ resolved: true, temDesenho: true, author_tipo: 'cliente' }), { prefixo: '[OK]', corCsv: 'Green', corResolve: 'ResolveColorGreen', categoria: 'ok' });
  assert.deepEqual(k({ temDesenho: true, author_tipo: 'cliente' }), { prefixo: '[Desenho]', corCsv: 'Red', corResolve: 'ResolveColorRed', categoria: 'desenho' });
  assert.deepEqual(k({ author_tipo: 'cliente' }), { prefixo: '[Cliente]', corCsv: 'Yellow', corResolve: 'ResolveColorYellow', categoria: 'cliente' });
  assert.deepEqual(k({ author_tipo: 'equipe' }), { prefixo: '[Equipe]', corCsv: 'Cyan', corResolve: 'ResolveColorCyan', categoria: 'equipe' });
  assert.deepEqual(k({ author_tipo: 'freela' }), { prefixo: '[Freela]', corCsv: 'Cyan', corResolve: 'ResolveColorCyan', categoria: 'freela' });
  // sem author_tipo, is_team decide
  assert.equal(k({ author_tipo: null, is_team: false }).prefixo, '[Cliente]');
  assert.equal(k({ author_tipo: undefined, is_team: true }).prefixo, '[Equipe]');
  assert.equal(k({ author_tipo: null, is_team: null }).prefixo, '[Equipe]');
  assert.equal(k({ resolved: null, author_tipo: 'freela', temDesenho: true }).prefixo, '[Desenho]');
});

const MIX = [
  com({ id: 'a', timecode_ms: 3000, author_tipo: 'cliente', resolved: false }),
  com({ id: 'b', timecode_ms: 1000, author_tipo: 'equipe', resolved: true }),
  com({ id: 'c', timecode_ms: 2000, author_tipo: 'freela', resolved: false }),
  com({ id: 'd', timecode_ms: 500, author_tipo: 'cliente', resolved: true }),
  com({ id: 'e', timecode_ms: 4000, author_tipo: null, is_team: false }),
  com({ id: 'f', timecode_ms: 5000, author_tipo: null, is_team: true }),
];
const ids = l => l.map(c => c.id).join('');

test('filtros: todos, pendentes, cliente, equipe (equipe inclui freela); sempre em ordem cronológica', () => {
  assert.equal(ids(filtrarParaExportar(MIX, 'todos', true)), 'dbcaef');
  assert.equal(ids(filtrarParaExportar(MIX, 'pendentes', true)), 'caef');
  assert.equal(ids(filtrarParaExportar(MIX, 'cliente', true)), 'daе'.replace('е', 'e'));
  assert.equal(ids(filtrarParaExportar(MIX, 'equipe', true)), 'bcf');
  assert.deepEqual(MIX.map(c => c.id), ['a', 'b', 'c', 'd', 'e', 'f']);   // não altera a lista recebida
});

test('permitirCliente=false: nenhum comentário de cliente sai, em nenhum filtro', () => {
  for (const f of ['todos', 'pendentes', 'cliente', 'equipe']) {
    const r = filtrarParaExportar(MIX, f, false);
    assert.equal(r.some(c => c.author_tipo === 'cliente' || c.is_team === false), false, f);
  }
  assert.equal(ids(filtrarParaExportar(MIX, 'todos', false)), 'bcf');
  assert.equal(filtrarParaExportar(MIX, 'cliente', false).length, 0);
  // inclusive pelo caminho completo de geração
  for (const formato of ['edl', 'csv', 'fcpxml']) {
    const r = gerarArquivoDeMarcadores(MIX, { formato, fps: 24, filtro: 'todos', permitirCliente: false, fileName: 'v.mp4', versao: 1 });
    assert.equal(r.quantidade, 3);
    assert.doesNotMatch(r.conteudo, /\[Cliente\]/);
  }
  // sinal de "não é da equipe" também conta como cliente na trava
  const estranho = com({ id: 'x', author_tipo: 'equipe', is_team: false });
  assert.equal(filtrarParaExportar([estranho], 'todos', false).length, 0);
});

test('ordem: timecode, depois created_at, depois id; vários no mesmo frame não se juntam', () => {
  const l = [
    com({ id: 'z', timecode_ms: 1000, created_at: '2026-12-01T10:00:02Z' }),
    com({ id: 'y', timecode_ms: 1000, created_at: '2026-12-01T10:00:01Z' }),
    com({ id: 'b', timecode_ms: 1000, created_at: '2026-12-01T10:00:01Z' }),
    com({ id: 'w', timecode_ms: 0, created_at: null }),
  ];
  assert.equal(ids(filtrarParaExportar(l, 'todos', true)), 'wbyz');
  assert.equal(prepararMarcadores(l, { fps: 24 }).length, 4);
});

test('lista vazia ou filtro sem resultado: quantidade 0 e conteúdo vazio', () => {
  const vazio = gerarArquivoDeMarcadores([], { formato: 'edl', fps: 24, fileName: 'x.mp4', versao: 1 });
  assert.equal(vazio.quantidade, 0);
  assert.equal(vazio.conteudo, '');
  const so = gerarArquivoDeMarcadores([com({ author_tipo: 'equipe' })], { formato: 'csv', fps: 24, filtro: 'cliente', fileName: 'x.mp4', versao: 1 });
  assert.equal(so.quantidade, 0);
  assert.equal(filtrarParaExportar(undefined, 'todos', true).length, 0);
});

// ---- CSV -------------------------------------------------------------------------------------------
test('CSV: BOM, cabeçalho exato, CRLF, In/Out/Duration, tipo e cor', () => {
  const r = gerarArquivoDeMarcadores([com({ timecode_ms: 14500, body: 'Ajustar a cor', author_name: 'Maria' })],
    { formato: 'csv', fps: 24, fileName: 'Vídeo.mp4', versao: 3 });
  assert.equal(r.conteudo.charCodeAt(0), 0xFEFF);
  const linhas = r.conteudo.slice(1).split('\r\n');
  assert.equal(linhas[0], 'Marker Name,Description,In,Out,Duration,Marker Type,Color');
  assert.equal(linhas[1], '[Cliente] Maria,Ajustar a cor,01:00:14:12,01:00:14:13,00:00:00:01,Comment,Yellow');
  assert.equal(linhas[2], '');
  assert.equal(r.mimeType, 'text/csv;charset=utf-8');
  assert.equal(r.nomeArquivo, 'Vídeo-v03-marcadores.csv');
  assert.doesNotMatch(r.conteudo.replace(/\r\n/g, ''), /\n/);   // só CRLF fora dos campos
});

test('CSV: escapa aspas, vírgulas e quebras de linha; preserva acentos e emojis', () => {
  const marcadores = prepararMarcadores([
    com({ id: '1', timecode_ms: 1000, body: 'Disse "olá", depois\nsegunda linha\r\nterceira', author_name: 'João, o "Zé"' }),
    com({ id: '2', timecode_ms: 2000, body: 'Ação 🎬 ótima — não cortar', author_name: 'Zoë' }),
  ], { fps: 25, inicio: '00:00:00:00' });
  const csv = gerarCsv(marcadores, { fps: 25 });
  assert.ok(csv.includes('"[Cliente] João, o ""Zé"""'));
  assert.ok(csv.includes('"Disse ""olá"", depois\nsegunda linha\nterceira"'));
  assert.ok(csv.includes('Ação 🎬 ótima — não cortar'));
  assert.ok(csv.includes('[Cliente] Zoë,'));
});

test('CSV: autor vazio vira "Sem nome"; fps 29.97 conta pelo nominal', () => {
  const [m] = prepararMarcadores([com({ author_name: '  ', timecode_ms: 1000 })], { fps: 29.97, inicio: '00:00:00:00' });
  assert.equal(m.nome, '[Cliente] Sem nome');
  assert.ok(gerarCsv([m], { fps: 29.97 }).includes('00:00:01:00,00:00:01:01'));
});

// ---- EDL -------------------------------------------------------------------------------------------
test('EDL: cabeçalho, numeração, out = in + 1 frame, linha |C|M|D e cores', () => {
  const lista = [
    com({ id: '1', timecode_ms: 14500, author_name: 'Maria', body: 'Texto da Maria' }),
    com({ id: '2', timecode_ms: 28200, author_name: 'João', body: 'Seta apontando o logo', temDesenho: true }),
    com({ id: '3', timecode_ms: 30000, author_name: 'Ana', body: 'ok', resolved: true }),
    com({ id: '4', timecode_ms: 31000, author_name: 'Edu', body: 'equipe', author_tipo: 'equipe' }),
  ];
  const r = gerarArquivoDeMarcadores(lista, { formato: 'edl', fps: 24, fileName: 'Vídeo Institucional.mp4', versao: 3 });
  const t = r.conteudo;
  assert.ok(t.startsWith('TITLE: Vídeo Institucional v03 - Marcadores Lulu\nFCM: NON-DROP FRAME\n\n001  001      V     C        01:00:14:12 01:00:14:13 01:00:14:12 01:00:14:13\n'));
  assert.ok(t.includes('* LOC: 01:00:14:12 YELLOW [Cliente] Maria\n |C:ResolveColorYellow |M:[Cliente] Maria |D:1\nTexto da Maria\n'));
  assert.ok(t.includes('002  001      V     C        01:00:28:05 01:00:28:06 01:00:28:05 01:00:28:06\n'));
  assert.ok(t.includes('* LOC: 01:00:28:05 RED [Desenho] João\n |C:ResolveColorRed |M:[Desenho] João |D:1\nSeta apontando o logo\n'));
  assert.ok(t.includes(' |C:ResolveColorGreen |M:[OK] Ana |D:1\n'));
  assert.ok(t.includes(' |C:ResolveColorCyan |M:[Equipe] Edu |D:1\n'));
  assert.ok(t.includes('004  001      V     C        01:00:31:00 01:00:31:01'));
  assert.equal(r.mimeType, 'text/plain;charset=utf-8');
  assert.equal(r.nomeArquivo, 'Vídeo Institucional-v03-marcadores.edl');
  assert.equal(t.includes('\r'), false);
  assert.equal(t.charCodeAt(0), 'T'.charCodeAt(0));   // sem BOM
});

test('EDL: variante com linha * LOC: antes da linha |C|', () => {
  assert.equal(EDL_COM_LOC, true);
  const t = gerarArquivoDeMarcadores([com({ timecode_ms: 14500, author_name: 'Maria' })], { formato: 'edl', fps: 24, fileName: 'x.mp4', versao: 1 }).conteudo;
  const l = t.split('\n');
  const i = l.findIndex(x => x.startsWith('* LOC:'));
  assert.equal(l[i], '* LOC: 01:00:14:12 YELLOW [Cliente] Maria');
  assert.equal(l[i + 1], ' |C:ResolveColorYellow |M:[Cliente] Maria |D:1');
  assert.match(l[i - 1], /^001 {2}001 {6}V {5}C {8}01:00:14:12 /);
  for (const [cor, esperado] of [[{ resolved: true }, 'GREEN'], [{ temDesenho: true }, 'RED'], [{ author_tipo: 'equipe' }, 'CYAN']]) {
    assert.match(gerarArquivoDeMarcadores([com(cor)], { formato: 'edl', fps: 24, fileName: 'x.mp4', versao: 1 }).conteudo, new RegExp(`\\* LOC: \\S+ ${esperado} `));
  }
});

test('EDL: quebras de linha e "|" sanitizados; nada vira etiqueta falsa; acentos e emojis ficam', () => {
  const t = gerarArquivoDeMarcadores([
    com({ id: '1', body: 'Linha 1\n\n|C:ResolveColorRed linha 2\r\n  linha 3 | fim', author_name: 'Zé | "Bar"\nra' }),
    com({ id: '2', timecode_ms: 2000, body: '* LOC: 00:00:00:00 RED falso', author_name: 'Ana' }),
    com({ id: '3', timecode_ms: 3000, body: '001  001      V     C        00:00:00:00 00:00:00:01 x', author_name: 'Ana' }),
    com({ id: '4', timecode_ms: 4000, body: 'Ação 🎬 não — ok ✓', author_name: 'Zoë' }),
    com({ id: '5', timecode_ms: 5000, body: '', author_name: 'Sem texto' }),
  ], { formato: 'edl', fps: 24, fileName: 'Título\ncom quebra.mov', versao: 12 }).conteudo;
  assert.ok(t.startsWith('TITLE: Título com quebra v12 - Marcadores Lulu\n'));
  const linhas = t.split('\n');
  // nenhuma linha de texto começa com "|", "*" fora do LOC verdadeiro, ou parece evento
  const esperadas = linhas.filter(l => l.startsWith('|'));
  assert.equal(esperadas.length, 0);
  assert.ok(t.includes(' |C:ResolveColorYellow |M:[Cliente] Zé / "Bar" ra |D:1\nLinha 1 / /C:ResolveColorRed linha 2 / linha 3 / fim\n'));
  assert.ok(t.includes('\n- * LOC: 00:00:00:00 RED falso\n'));
  assert.ok(t.includes('\n- 001 001 V C 00:00:00:00 00:00:00:01 x\n'));
  assert.equal(linhas.filter(l => l.startsWith('* LOC:')).length, 5);
  assert.ok(t.includes('Ação 🎬 não — ok ✓'));
  assert.ok(t.endsWith(' |C:ResolveColorYellow |M:[Cliente] Sem texto |D:1\n'));   // sem texto: sem linha de notas
});

test('EDL: mais de 999 marcadores usa 4 dígitos na numeração', () => {
  const muitos = Array.from({ length: 1001 }, (_, i) => com({ id: String(i).padStart(5, '0'), timecode_ms: i * 100 }));
  const t = gerarArquivoDeMarcadores(muitos, { formato: 'edl', fps: 25, fileName: 'x.mp4', versao: 1 }).conteudo;
  assert.match(t, /\n0001 {2}001 /);
  assert.match(t, /\n1001 {2}001 /);
});

// ---- FCPXML ----------------------------------------------------------------------------------------
const fcp = (fps, extra = {}) => gerarArquivoDeMarcadores([com({ timecode_ms: 1000, body: 'T', author_name: 'M' })],
  { formato: 'fcpxml', fps, fileName: 'x.mp4', versao: 1, ...extra }).conteudo;

test('FCPXML: versão, frameDuration para 23.976/29.97/59.94 e inteiros', () => {
  assert.match(fcp(24), /<fcpxml version="1\.9">/);
  assert.match(fcp(23.976), /frameDuration="1001\/24000s"/);
  assert.match(fcp(29.97), /frameDuration="1001\/30000s"/);
  assert.match(fcp(59.94), /frameDuration="1001\/60000s"/);
  assert.match(fcp(24), /frameDuration="1\/24s"/);
  assert.match(fcp(25), /frameDuration="1\/25s"/);
  assert.match(fcp(30), /frameDuration="1\/30s"/);
  assert.match(fcp(50), /frameDuration="1\/50s"/);
  assert.match(fcp(60), /frameDuration="1\/60s"/);
  assert.match(fcp(120), /frameDuration="1\/120s"/);
  assert.ok(fcp(24).startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n'));
  assert.equal(fcp(24).charCodeAt(0), '<'.charCodeAt(0));   // sem BOM
});

test('FCPXML: tcStart e start dos marcadores (01:00:00:00 em 23.976 e em 24)', () => {
  const a = fcp(23.976);
  assert.match(a, /tcStart="86486400\/24000s"/);
  assert.match(a, /<gap [^>]*offset="86486400\/24000s" start="86486400\/24000s"/);
  assert.match(a, /<marker start="86510424\/24000s" duration="1001\/24000s"/);   // (86400 + 24 frames) × 1001
  const b = fcp(24);
  assert.match(b, /tcStart="86400\/24s"/);
  assert.match(b, /<marker start="86424\/24s" duration="1\/24s"/);
  assert.match(b, /tcFormat="NDF"/);
  assert.match(fcp(24, { inicio: '00:00:00:00' }), /tcStart="0\/24s"/);
  assert.match(fcp(29.97), /tcStart="108108000\/30000s"/);   // 108000 frames × 1001
});

test('FCPXML: duração cobre o vídeo e todos os marcadores (mínimo 1 frame)', () => {
  assert.match(fcp(24), /<sequence [^>]*duration="25\/24s"/);                       // último marcador no frame 24 → 25 frames
  assert.match(fcp(24, { durationMs: 10000 }), /<sequence [^>]*duration="240\/24s"/);   // vídeo de 10 s
  assert.match(fcp(24, { durationMs: 100 }), /<sequence [^>]*duration="25\/24s"/);      // marcador além do vídeo: cobre o marcador
  const so0 = gerarArquivoDeMarcadores([com({ timecode_ms: 0 })], { formato: 'fcpxml', fps: 24, fileName: 'x.mp4', versao: 1 }).conteudo;
  assert.match(so0, /<sequence [^>]*duration="1\/24s"/);
});

test('FCPXML: escape XML, controles removidos, nomes e notas', () => {
  const t = gerarArquivoDeMarcadores([com({
    body: `a & b < c > d "e" 'f'\nlinha 2\u0001\u0008\u000B ok\tTab 🎬`, author_name: 'Zé & <Cia> "X" \'Y\'',
  })], { formato: 'fcpxml', fps: 24, fileName: 'A & B "C".mp4', versao: 7 }).conteudo;
  assert.ok(t.includes('value="[Cliente] Zé &amp; &lt;Cia&gt; &quot;X&quot; &apos;Y&apos;"'));
  assert.ok(t.includes('note="a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;&#10;linha 2 ok&#9;Tab 🎬"'));
  assert.ok(t.includes('<project name="A &amp; B &quot;C&quot; v07 - marcadores">'));
  assert.ok(t.includes('<gap name="A &amp; B &quot;C&quot; v07"'));
  assert.doesNotMatch(t, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  assert.equal(t.match(/<marker /g).length, 1);
});

test('texto com surrogate solto (UTF-8 inválido) não vai para o arquivo', () => {
  const t = gerarArquivoDeMarcadores([com({ body: `x\uD83Dy 🎬 z\uDE00` })], { formato: 'fcpxml', fps: 24, fileName: 'x.mp4', versao: 1 }).conteudo;
  assert.ok(t.includes('note="xy 🎬 z"'));
});

// ---- Nome do arquivo --------------------------------------------------------------------------------
test('nome do arquivo: sem extensão, versão com 2 dígitos, proibidos trocados, acentos mantidos', () => {
  assert.equal(nomeDoArquivo('Vídeo Institucional.mp4', 3, 'edl'), 'Vídeo Institucional-v03-marcadores.edl');
  assert.equal(nomeDoArquivo('a.mov', 1, 'csv'), 'a-v01-marcadores.csv');
  assert.equal(nomeDoArquivo('a.MP4', 12, 'fcpxml'), 'a-v12-marcadores.fcpxml');
  assert.equal(nomeDoArquivo('Cliente: Ação/Final*?"<>|.mp4', 2, 'edl'), 'Cliente- Ação-Final-------v02-marcadores.edl');
  assert.equal(nomeDoArquivo('  muitos    espaços   .mp4', 2, 'edl'), 'muitos espaços-v02-marcadores.edl');
  assert.equal(nomeDoArquivo('..oculto.mp4', 2, 'edl'), 'oculto-v02-marcadores.edl');   // pontos das pontas saem
  assert.equal(nomeDoArquivo('', 1, 'edl'), 'video-v01-marcadores.edl');
  assert.equal(nomeDoArquivo('.mp4', 1, 'edl'), 'video-v01-marcadores.edl');
  assert.equal(nomeDoArquivo('Vídeo 1.5', 1, 'edl'), 'Vídeo 1.5-v01-marcadores.edl');   // ".5" não é extensão
  assert.equal(nomeDoArquivo('a\u0001b\u0000c.mp4', 1, 'edl'), 'a-b-c-v01-marcadores.edl');
  const longo = nomeDoArquivo('x'.repeat(200) + '.mp4', 1, 'edl');
  assert.equal(longo, `${'x'.repeat(80)}-v01-marcadores.edl`);
  assert.equal(nomeDoArquivo('Ação🎬'.repeat(30) + '.mp4', 1, 'edl').includes('\uFFFD'), false);
});

test('gerar: formato padrão EDL; início inválido lança; fps do banco como texto vira número', () => {
  assert.match(gerarArquivoDeMarcadores([com()], { fps: 24, fileName: 'a.mp4', versao: 1 }).nomeArquivo, /\.edl$/);
  assert.throws(() => gerarArquivoDeMarcadores([com()], { fps: 24, inicio: '1:00', fileName: 'a.mp4', versao: 1 }), /Timecode inicial inválido/);
  assert.equal(normalizarFps('23.976'), 23.976);
});

// ---- Telas ---------------------------------------------------------------------------------------------
test('só as telas interna e do freela têm o botão; a revisão pública do cliente NÃO', () => {
  const publica = ler('src/pages/RevisaoPublica.tsx');
  assert.doesNotMatch(publica, /ExportarMarcadores/);
  assert.doesNotMatch(publica, /exportarMarcadoresRevisao/);
  const interna = ler('src/components/producao/InternalReviewModal.tsx');
  assert.match(interna, /import ExportarMarcadoresModal from '@\/components\/producao\/ExportarMarcadoresModal'/);
  assert.match(interna, /<ExportarMarcadoresModal/);
  assert.match(interna, /permitirCliente/);
  const freela = ler('src/pages/freela/FreelaRevisao.tsx');
  assert.match(freela, /import ExportarMarcadoresModal from '@\/components\/producao\/ExportarMarcadoresModal'/);
  assert.match(freela, /<ExportarMarcadoresModal/);
  // o botão do freela não depende de pode_baixar: vem DEPOIS do bloco condicional "Baixar", já fechado
  assert.match(freela, /pode_baixar && \([\s\S]*?>Baixar<\/Button>\n\s*\)\}\n\s*<Button[^\n]*>Exportar marcadores<\/Button>/);
});

test('interna: exporta a versão ATIVA (não o histórico), com o fps gravado dela', () => {
  const interna = ler('src/components/producao/InternalReviewModal.tsx');
  assert.match(interna, /\.select\('id, versao, file_name, status, stream_hls, stream_status, fps, duration_ms'\)/);
  assert.match(interna, /atual\?\.versao \?\? versao/);
  assert.match(interna, /atual\?\.file_name \?\? fileName/);
  assert.doesNotMatch(interna.slice(interna.indexOf('<ExportarMarcadoresModal'), interna.indexOf('<ExportarMarcadoresModal') + 900), /historico/);
});

test('freela: o filtro de cliente só aparece com comentário de cliente recebido; o servidor segue sendo a fonte da permissão', () => {
  const freela = ler('src/pages/freela/FreelaRevisao.tsx');
  assert.match(freela, /comentarios\.some\(c => c\.author_tipo === 'cliente'\)/);
  const modal = ler('src/components/producao/ExportarMarcadoresModal.tsx');
  assert.match(modal, /permitirCliente/);
  assert.doesNotMatch(modal, /supabase|\.from\(|\.rpc\(/);   // não faz consulta nenhuma
});

test('o módulo é puro: sem imports e sem DOM', () => {
  const src = ler('src/lib/exportarMarcadoresRevisao.ts');
  assert.doesNotMatch(src, /^import /m);
  assert.doesNotMatch(src, /\b(document|window|Blob|URL\.createObjectURL)\b/);
  assert.doesNotMatch(src, /\(\?<[!=]/);   // sem lookbehind (Safari antigo)
});

test('nome e título: sufixo "_vNN" do arquivo não duplica a versão', () => {
  assert.equal(nomeDoArquivo('Aula 3_v03.mp4', 3, 'edl'), 'Aula 3-v03-marcadores.edl');
  assert.equal(nomeDoArquivo('Aula 3 v2.mov', 2, 'csv'), 'Aula 3-v02-marcadores.csv');
  assert.equal(nomeDoArquivo('v02.mp4', 2, 'csv'), 'video-v02-marcadores.csv');   // só a versão: cai no nome genérico
  const r = gerarArquivoDeMarcadores([{ id: 'a', timecode_ms: 0, body: 'x', author_name: 'A', author_tipo: 'equipe', resolved: false, created_at: '2026-12-01T10:00:00Z', temDesenho: false }],
    { formato: 'edl', fps: 25, fileName: 'Aula 3_v03.mp4', versao: 3 });
  assert.ok(r.conteudo.startsWith('TITLE: Aula 3 v03 - Marcadores Lulu\n'));
});
