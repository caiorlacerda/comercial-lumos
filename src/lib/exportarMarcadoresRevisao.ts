/**
 * EXPORTAR MARCADORES DA REVISÃO (CSV, EDL e FCPXML).
 *
 * O editor (Premiere / DaVinci Resolve) importa os comentários de UMA versão do vídeo como marcadores na timeline,
 * em vez de digitar os timecodes na mão. Módulo PURO: sem dependências, sem imports do app e sem DOM (o download
 * fica no componente), para rodar direto no Node nos testes.
 *
 * Regras de tempo (sempre em FRAMES; nunca se soma timecode como texto):
 *  - taxa real: 23.976 = 24000/1001, 29.97 = 30000/1001, 59.94 = 60000/1001; as demais são o próprio valor;
 *  - frame do comentário = round(timecode_ms / 1000 × taxa real);
 *  - timecode sempre NÃO-DROP (NDF), com ":" em tudo, contado pelo fps NOMINAL (FF de 00 a nominal-1);
 *  - frame final do marcador = frames do timecode inicial da timeline + frame do comentário.
 * O timecode() do player (reviewCanvas.ts) usa o relógio em segundos e pode diferir em alguns frames em 23.976/29.97 em
 * vídeos longos; aqui vale a contagem de frames do NLE, e o player não é alterado.
 */

export type FormatoDeMarcadores = 'edl' | 'csv' | 'fcpxml';
export type FiltroDeExportacao = 'todos' | 'pendentes' | 'cliente' | 'equipe';
export type AutorTipoMarcador = 'equipe' | 'cliente' | 'freela';

/** Os comentários das duas telas (interna e freela) normalizados para um só formato. */
export interface ComentarioParaExportar {
  id: string;
  timecode_ms: number;
  body: string | null;
  author_name: string | null;
  author_tipo?: AutorTipoMarcador | null;
  /** Só a interna tem; reserva quando author_tipo vem vazio. */
  is_team?: boolean | null;
  resolved?: boolean | null;
  created_at?: string | null;
  temDesenho: boolean;
}

export interface OpcoesDeExportacao {
  formato?: FormatoDeMarcadores;
  filtro?: FiltroDeExportacao;
  /** false = nenhum comentário de cliente sai, em nenhum filtro (freela sem permissão). */
  permitirCliente?: boolean;
  fps: number;
  /** Timecode em que a timeline começa (HH:MM:SS:FF). Padrão 01:00:00:00. */
  inicio?: string;
  fileName?: string | null;
  versao?: number | null;
  durationMs?: number | null;
}

export interface Marcador {
  id: string;
  /** Frame relativo ao começo do vídeo (sem o início da timeline). */
  frameRelativo: number;
  /** Frame absoluto na timeline (início + relativo). */
  frame: number;
  nome: string;
  texto: string;
  prefixo: string;
  categoria: CategoriaDeMarcador;
  corCsv: CorCsv;
  corResolve: string;
}

export type CategoriaDeMarcador = 'ok' | 'desenho' | 'cliente' | 'equipe' | 'freela';
export type CorCsv = 'Green' | 'Red' | 'Yellow' | 'Cyan';

export const FPS_SUPORTADOS: number[] = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
export const INICIO_PADRAO = '01:00:00:00';
export const MENSAGEM_INICIO_INVALIDO = 'Timecode inicial inválido. Use HH:MM:SS:FF.';
export const FPS_RESERVA = 25;

/**
 * O EDL leva também a linha clássica de locator `* LOC: <tc> <COR> <nome>` antes da linha `|C:|M:|D:` (pedido do produto).
 * Se, na validação no Resolve, os marcadores aparecerem em dobro, desligue aqui: o arquivo fica só com `|C:|M:|D:`.
 */
export const EDL_COM_LOC = true;

const TOLERANCIA_FPS = 0.01;

// ---------------------------------------------------------------------------------------------------------------
// FPS e tempo
// ---------------------------------------------------------------------------------------------------------------

/** FPS usável: número (ou texto numérico) finito e > 0; senão null ("sem FPS": o banco grava 0 quando não mediu). */
export function normalizarFps(valor: unknown): number | null {
  const n = typeof valor === 'string' ? Number(valor.trim().replace(',', '.')) : typeof valor === 'number' ? valor : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Aproxima de um FPS suportado (23.98 → 23.976, 29.970 → 29.97); fora da tolerância, mantém o valor com 3 casas. */
export function fpsCanonico(fps: number): number {
  const n = normalizarFps(fps) ?? FPS_RESERVA;
  const perto = FPS_SUPORTADOS.find(f => Math.abs(f - n) < TOLERANCIA_FPS);
  return perto ?? Math.round(n * 1000) / 1000;
}

const mdc = (a: number, b: number): number => (b === 0 ? a : mdc(b, a % b));

/** Taxa real como fração: 23.976 → 24000/1001. fps = num / den. */
export function taxaReal(fps: number): { num: number; den: number } {
  const f = fpsCanonico(fps);
  if (f === 23.976) return { num: 24000, den: 1001 };
  if (f === 29.97) return { num: 30000, den: 1001 };
  if (f === 59.94) return { num: 60000, den: 1001 };
  if (Number.isInteger(f)) return { num: f, den: 1 };
  const num = Math.round(f * 1000), g = mdc(num, 1000);
  return { num: num / g, den: 1000 / g };
}

/** Contagem do timecode: 23.976→24, 29.97→30, 59.94→60, demais → arredondado. */
export function fpsNominal(fps: number): number {
  const f = fpsCanonico(fps);
  if (f === 23.976) return 24;
  if (f === 29.97) return 30;
  if (f === 59.94) return 60;
  return Math.max(1, Math.round(f));
}

/** Frame do comentário (a partir do começo do vídeo). Milissegundos negativos ou inválidos valem 0. */
export function frameDoComentario(timecodeMs: number, fps: number): number {
  const ms = Number.isFinite(timecodeMs) && timecodeMs > 0 ? timecodeMs : 0;
  const { num, den } = taxaReal(fps);
  return Math.round((ms * num) / (den * 1000) + 1e-6);
}

const dois = (n: number) => String(n).padStart(2, '0');

/** frames → "HH:MM:SS:FF" (não-drop, sempre com ":"). */
export function timecodeDeFrames(frames: number, fps: number): string {
  const n = fpsNominal(fps);
  const total = Number.isFinite(frames) && frames > 0 ? Math.floor(frames) : 0;
  const ff = total % n;
  const segundos = Math.floor(total / n);
  return `${dois(Math.floor(segundos / 3600))}:${dois(Math.floor(segundos / 60) % 60)}:${dois(segundos % 60)}:${dois(ff)}`;
}

/** "HH:MM:SS:FF" → frames; null se inválido (formato, MM ≥ 60, SS ≥ 60 ou FF ≥ fps nominal). Aceita ";" antes dos frames (tratado como NDF). */
export function framesDoTimecode(tc: string, fps: number): number | null {
  const m = /^(\d{2}):(\d{2}):(\d{2})[:;](\d{2})$/.exec(typeof tc === 'string' ? tc.trim() : '');
  if (!m) return null;
  const [h, mi, s, f] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const n = fpsNominal(fps);
  if (mi >= 60 || s >= 60 || f >= n) return null;
  return ((h * 60 + mi) * 60 + s) * n + f;
}

/** null se o timecode inicial é válido para esse fps; senão a mensagem para mostrar. */
export function validarTimecodeInicial(tc: string, fps: number): string | null {
  return framesDoTimecode(tc, fps) === null ? MENSAGEM_INICIO_INVALIDO : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Filtros e classificação
// ---------------------------------------------------------------------------------------------------------------

const origemDe = (c: ComentarioParaExportar): AutorTipoMarcador =>
  c.author_tipo === 'cliente' || c.author_tipo === 'freela' || c.author_tipo === 'equipe'
    ? c.author_tipo
    : c.is_team === false ? 'cliente' : 'equipe';

const ehCliente = (c: ComentarioParaExportar) => origemDe(c) === 'cliente';
/** Para a trava de permissão: além do tipo, qualquer sinal de "não é da equipe" conta como cliente. */
const ehClienteOuNaoEquipe = (c: ComentarioParaExportar) => ehCliente(c) || c.is_team === false;

const TEMPO_INVALIDO = Number.POSITIVE_INFINITY;
const tempoDe = (c: ComentarioParaExportar) => (Number.isFinite(c.timecode_ms) && c.timecode_ms > 0 ? c.timecode_ms : 0);
const criadoEm = (c: ComentarioParaExportar) => {
  const t = c.created_at ? Date.parse(c.created_at) : NaN;
  return Number.isFinite(t) ? t : TEMPO_INVALIDO;
};

/** Ordem final: timecode crescente; empate por created_at; depois por id. */
const ordenar = (a: ComentarioParaExportar, b: ComentarioParaExportar): number =>
  tempoDe(a) - tempoDe(b)
  || (criadoEm(a) === criadoEm(b) ? 0 : criadoEm(a) < criadoEm(b) ? -1 : 1)
  || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Aplica a trava de permissão PRIMEIRO (permitirCliente === false tira todo comentário de cliente, em qualquer filtro) e
 * depois o filtro escolhido. Devolve uma cópia ordenada; não altera a lista recebida.
 */
export function filtrarParaExportar(
  lista: ComentarioParaExportar[], filtro: FiltroDeExportacao, permitirCliente: boolean,
): ComentarioParaExportar[] {
  let itens = [...(lista ?? [])];
  if (permitirCliente === false) itens = itens.filter(c => !ehClienteOuNaoEquipe(c));
  switch (filtro) {
    case 'pendentes': itens = itens.filter(c => c.resolved !== true); break;
    case 'cliente': itens = itens.filter(ehCliente); break;
    case 'equipe': itens = itens.filter(c => !ehCliente(c)); break;   // equipe e freela (lado da produção)
    default: break;
  }
  return itens.sort(ordenar);
}

/** Prioridade: resolvido vence tudo; depois desenho; depois a origem. */
export function classificarMarcador(c: ComentarioParaExportar):
  { prefixo: string; corCsv: CorCsv; corResolve: string; categoria: CategoriaDeMarcador } {
  if (c.resolved === true) return { prefixo: '[OK]', corCsv: 'Green', corResolve: 'ResolveColorGreen', categoria: 'ok' };
  if (c.temDesenho) return { prefixo: '[Desenho]', corCsv: 'Red', corResolve: 'ResolveColorRed', categoria: 'desenho' };
  const origem = origemDe(c);
  if (origem === 'cliente') return { prefixo: '[Cliente]', corCsv: 'Yellow', corResolve: 'ResolveColorYellow', categoria: 'cliente' };
  if (origem === 'freela') return { prefixo: '[Freela]', corCsv: 'Cyan', corResolve: 'ResolveColorCyan', categoria: 'freela' };
  return { prefixo: '[Equipe]', corCsv: 'Cyan', corResolve: 'ResolveColorCyan', categoria: 'equipe' };
}

// ---------------------------------------------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------------------------------------------

// Controles inválidos em XML 1.0 (menos tab, LF e CR) e substitutos UTF-16 soltos (UTF-8 inválido). Sem lookbehind: Safari antigo não tem.
const CONTROLES_INVALIDOS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
function semInvalidos(s: string): string {
  const t = s.replace(CONTROLES_INVALIDOS, '');
  let saida = '';
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const d = t.charCodeAt(i + 1);
      if (d >= 0xDC00 && d <= 0xDFFF) { saida += t[i] + t[i + 1]; i++; }   // par válido (emoji): mantém
    } else if (!(c >= 0xDC00 && c <= 0xDFFF)) {
      saida += t[i];
    }
  }
  return saida;
}
const aLinhas = (s: string) => s.replace(/\r\n?/g, '\n');

function nomeDoMarcador(prefixo: string, autor: string | null): string {
  const a = semInvalidos(String(autor ?? '')).replace(/\s+/g, ' ').trim();
  return `${prefixo} ${a || 'Sem nome'}`;
}

const tirarExtensao = (s: string) => s.replace(/\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,5}$/i, '').trim();

/** Os arquivos da Lumos costumam terminar em "_v03": tira o sufixo para a versão não aparecer duas vezes no título/nome. */
const tirarVersaoDoFim = (s: string) => s.replace(/[\s._-]*v\d{1,3}$/i, '').trim();

/** Nome do vídeo sem a extensão (".mp4", ".mov"…), sem quebra de linha. Não confunde "Vídeo 1.5" com extensão. */
function tituloDoVideo(fileName: string | null | undefined): string {
  return tirarVersaoDoFim(tirarExtensao(semInvalidos(String(fileName ?? '')).replace(/\s+/g, ' ').trim())) || 'video';
}

const rotuloVersao = (versao: number | null | undefined) =>
  `v${String(Number.isFinite(versao as number) && (versao as number) > 0 ? Math.floor(versao as number) : 1).padStart(2, '0')}`;

const EXTENSAO: Record<FormatoDeMarcadores, string> = { edl: 'edl', csv: 'csv', fcpxml: 'fcpxml' };
const MIME: Record<FormatoDeMarcadores, string> = {
  csv: 'text/csv;charset=utf-8',
  edl: 'text/plain;charset=utf-8',
  fcpxml: 'application/xml;charset=utf-8',
};

/** <nome-do-video>-v03-marcadores.<ext>. Mantém acentos; troca / \ : * ? " < > | e controles por "-". */
export function nomeDoArquivo(fileName: string, versao: number, formato: FormatoDeMarcadores): string {
  const limpo = Array.from(
    (tirarVersaoDoFim(tirarExtensao(String(fileName ?? '').replace(/[\u0000-\u001F\u007F]/g, '-').replace(/\s+/g, ' ').trim())) || 'video')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/^[.\s]+|[.\s]+$/g, ''),
  ).slice(0, 80).join('').replace(/^[.\s]+|[.\s]+$/g, '');
  return `${limpo || 'video'}-${rotuloVersao(versao)}-marcadores.${EXTENSAO[formato]}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Marcadores
// ---------------------------------------------------------------------------------------------------------------

/** Filtra, ordena e converte para frames. Lança Error(MENSAGEM_INICIO_INVALIDO) se o timecode inicial não vale. */
export function prepararMarcadores(lista: ComentarioParaExportar[], opcoes: OpcoesDeExportacao): Marcador[] {
  const fps = fpsCanonico(opcoes.fps);
  const inicio = framesDoTimecode(opcoes.inicio ?? INICIO_PADRAO, fps);
  if (inicio === null) throw new Error(MENSAGEM_INICIO_INVALIDO);
  return filtrarParaExportar(lista, opcoes.filtro ?? 'todos', opcoes.permitirCliente !== false).map(c => {
    const k = classificarMarcador(c);
    const frameRelativo = frameDoComentario(c.timecode_ms, fps);
    return {
      id: c.id,
      frameRelativo,
      frame: inicio + frameRelativo,
      nome: nomeDoMarcador(k.prefixo, c.author_name),
      texto: semInvalidos(aLinhas(String(c.body ?? ''))),
      prefixo: k.prefixo, categoria: k.categoria, corCsv: k.corCsv, corResolve: k.corResolve,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------------------------

const campoCsv = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function gerarCsv(marcadores: Marcador[], opcoes: Pick<OpcoesDeExportacao, 'fps'>): string {
  const fps = fpsCanonico(opcoes.fps);
  const linhas = ['Marker Name,Description,In,Out,Duration,Marker Type,Color'];
  for (const m of marcadores) {
    linhas.push([
      campoCsv(m.nome), campoCsv(m.texto),
      timecodeDeFrames(m.frame, fps), timecodeDeFrames(m.frame + 1, fps), '00:00:00:01',
      'Comment', m.corCsv,
    ].join(','));
  }
  return `\uFEFF${linhas.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// EDL (CMX 3600, marcadores do DaVinci Resolve)
// ---------------------------------------------------------------------------------------------------------------

/** Uma linha só, sem "|": nada no nome ou no texto pode virar etiqueta falsa do Resolve nem quebrar o evento. */
function linhaDeEdl(s: string): string {
  const partes = aLinhas(s).split('\n').map(p => p.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const linha = partes.join(' / ');
  // Texto que pareça outra linha do formato (comentário "*", evento numerado, título) ganha um "- " na frente.
  return /^(\*|\d{3,4}\s|TITLE:|FCM:)/.test(linha) ? `- ${linha}` : linha;
}

export function gerarEdl(marcadores: Marcador[], opcoes: Pick<OpcoesDeExportacao, 'fps' | 'fileName' | 'versao'>): string {
  const fps = fpsCanonico(opcoes.fps);
  const titulo = `${tituloDoVideo(opcoes.fileName)} ${rotuloVersao(opcoes.versao)} - Marcadores Lulu`;
  const largura = marcadores.length > 999 ? 4 : 3;
  const l: string[] = [`TITLE: ${titulo}`, 'FCM: NON-DROP FRAME', ''];
  marcadores.forEach((m, i) => {
    const tcIn = timecodeDeFrames(m.frame, fps), tcOut = timecodeDeFrames(m.frame + 1, fps);
    const nome = linhaDeEdl(m.nome);
    const texto = linhaDeEdl(m.texto);
    l.push(`${String(i + 1).padStart(largura, '0')}  001      V     C        ${tcIn} ${tcOut} ${tcIn} ${tcOut}`);
    if (EDL_COM_LOC) l.push(`* LOC: ${tcIn} ${m.corCsv.toUpperCase()} ${nome}`);
    l.push(` |C:${m.corResolve} |M:${nome} |D:1`);
    if (texto) l.push(texto);
    l.push('');
  });
  return l.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// FCPXML 1.9
// ---------------------------------------------------------------------------------------------------------------

function atributoXml(s: string): string {
  return semInvalidos(aLinhas(s))
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    .replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');
}

export function gerarFcpxml(marcadores: Marcador[], opcoes: OpcoesDeExportacao): string {
  const fps = fpsCanonico(opcoes.fps);
  const { num, den } = taxaReal(fps);
  const inicioFrames = framesDoTimecode(opcoes.inicio ?? INICIO_PADRAO, fps);
  if (inicioFrames === null) throw new Error(MENSAGEM_INICIO_INVALIDO);
  const tempo = (frames: number) => `${frames * den}/${num}s`;

  const duracaoDoVideo = Number.isFinite(opcoes.durationMs as number) && (opcoes.durationMs as number) > 0
    ? frameDoComentario(opcoes.durationMs as number, fps) : 0;
  const ultimo = marcadores.reduce((mx, m) => Math.max(mx, m.frameRelativo + 1), 0);
  const duracao = Math.max(duracaoDoVideo, ultimo, 1);

  const titulo = `${tituloDoVideo(opcoes.fileName)} ${rotuloVersao(opcoes.versao)}`;
  const inicio = tempo(inicioFrames);
  const l: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.9">',
    '  <resources>',
    `    <format id="r1" name="FFVideoFormatRateUndefined" frameDuration="${den}/${num}s"/>`,
    '  </resources>',
    '  <library>',
    '    <event name="Marcadores Lulu">',
    `      <project name="${atributoXml(`${titulo} - marcadores`)}">`,
    `        <sequence format="r1" duration="${tempo(duracao)}" tcStart="${inicio}" tcFormat="NDF">`,
    '          <spine>',
    `            <gap name="${atributoXml(titulo)}" offset="${inicio}" start="${inicio}" duration="${tempo(duracao)}">`,
  ];
  for (const m of marcadores) {
    l.push(`              <marker start="${tempo(m.frame)}" duration="${tempo(1)}" value="${atributoXml(m.nome)}" note="${atributoXml(m.texto)}"/>`);
  }
  l.push('            </gap>', '          </spine>', '        </sequence>', '      </project>', '    </event>', '  </library>', '</fcpxml>', '');
  return l.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Entrada principal
// ---------------------------------------------------------------------------------------------------------------

export function gerarArquivoDeMarcadores(
  lista: ComentarioParaExportar[], opcoes: OpcoesDeExportacao,
): { conteudo: string; nomeArquivo: string; mimeType: string; quantidade: number } {
  const formato = opcoes.formato ?? 'edl';
  const marcadores = prepararMarcadores(lista, opcoes);   // valida o timecode inicial
  const nomeArquivo = nomeDoArquivo(String(opcoes.fileName ?? ''), Number(opcoes.versao) || 1, formato);
  const base = { conteudo: '', nomeArquivo, mimeType: MIME[formato], quantidade: marcadores.length };
  if (!marcadores.length) return base;
  const conteudo = formato === 'csv' ? gerarCsv(marcadores, opcoes)
    : formato === 'fcpxml' ? gerarFcpxml(marcadores, opcoes)
    : gerarEdl(marcadores, opcoes);
  return { ...base, conteudo };
}
