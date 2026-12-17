// Regras puras do cadastro de fornecedor: documento, telefone, e-mail, nome, pagamento.
// Sem React, Supabase nem alias "@/" — o `node --test` importa este arquivo direto.
//
// Os avisos (nome, documento, telefone, e-mail, PIX) só sugerem a correção; quem decide é o
// fornecedor. O que BLOQUEIA o envio é só o que está em `errosDoCadastro`.
import { acharBanco } from './bancos.ts';
import { formatName } from './format.ts';

// ───────────────────────── Atuação e tipo de cadastro ─────────────────────────

/** Só decide o tom dos avisos (nome, documento). O tipo do cadastro é escolhido na tela. */
export type Atuacao = 'pf' | 'mei' | 'empresa';
export type TipoFornecedor = 'profissional' | 'empresa';

export const ROTULO_ATUACAO: Record<Atuacao, string> = {
  pf: 'Pessoa física',
  mei: 'MEI',
  empresa: 'Empresa',
};

const EMPRESA_NO_NOME = /\b(ltda|eireli)\b|\bs\.\s?a\b\.?|\bs\/a\b|\s(sa)$/i;

// ───────────────────────── Texto: invisíveis e dígitos ─────────────────────────

// Faixas de pontos de código (hífen suave, espaços de largura zero, marcas de direção, separadores de linha).
const FAIXAS_INVISIVEIS: Array<[number, number]> = [[0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2060, 0x2064], [0xfeff, 0xfeff]];
const INVISIVEIS = new RegExp(
  '[' + FAIXAS_INVISIVEIS.map(([a, b]) => String.fromCodePoint(a) + (b > a ? '-' + String.fromCodePoint(b) : '')).join('') + ']',
  'g',
);

/** Tira hífen suave, espaços de largura zero e marcas de direção, que vêm de copiar/colar. */
export function limparInvisiveis(s?: string | null): string {
  return (s ?? '').replace(INVISIVEIS, '');
}

export function soDigitos(s?: string | null): string {
  return limparInvisiveis(s).replace(/\D/g, '');
}

// ───────────────────────── CPF / CNPJ ─────────────────────────

function todosIguais(d: string): boolean {
  return /^(\d)\1+$/.test(d);
}

function dvCpf(base: string): number {
  let soma = 0;
  for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
  const r = (soma * 10) % 11;
  return r === 10 ? 0 : r;
}

export function validarCpf(entrada?: string | null): boolean {
  const d = soDigitos(entrada);
  if (d.length !== 11 || todosIguais(d)) return false;
  return dvCpf(d.slice(0, 9)) === Number(d[9]) && dvCpf(d.slice(0, 10)) === Number(d[10]);
}

const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function dvCnpj(base: string, pesos: number[]): number {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) soma += Number(base[i]) * pesos[i];
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

export function validarCnpj(entrada?: string | null): boolean {
  const d = soDigitos(entrada);
  if (d.length !== 14 || todosIguais(d)) return false;
  return dvCnpj(d, PESOS_CNPJ_1) === Number(d[12]) && dvCnpj(d, PESOS_CNPJ_2) === Number(d[13]);
}

export type ModoDocumento = 'cpf' | 'cnpj' | 'auto';

function mascaraCpf(d: string): string {
  let o = d.slice(0, 3);
  if (d.length > 3) o += '.' + d.slice(3, 6);
  if (d.length > 6) o += '.' + d.slice(6, 9);
  if (d.length > 9) o += '-' + d.slice(9, 11);
  return o;
}

function mascaraCnpj(d: string): string {
  let o = d.slice(0, 2);
  if (d.length > 2) o += '.' + d.slice(2, 5);
  if (d.length > 5) o += '.' + d.slice(5, 8);
  if (d.length > 8) o += '/' + d.slice(8, 12);
  if (d.length > 12) o += '-' + d.slice(12, 14);
  return o;
}

/** Máscara progressiva enquanto digita. No modo `auto`, até 11 dígitos é CPF e acima disso é CNPJ. */
export function mascararDocumento(entrada?: string | null, modo: ModoDocumento = 'auto'): string {
  const max = modo === 'cpf' ? 11 : 14;
  const d = soDigitos(entrada).slice(0, max);
  if (modo === 'cpf') return mascaraCpf(d);
  if (modo === 'cnpj') return mascaraCnpj(d);
  return d.length <= 11 ? mascaraCpf(d) : mascaraCnpj(d);
}

export function modoDaAtuacao(a: Atuacao | null): ModoDocumento {
  // PF aceita colar um CNPJ por engano (a máscara vira CNPJ e o aviso oferece trocar a opção).
  return a === 'mei' || a === 'empresa' ? 'cnpj' : 'auto';
}

export function tipoDoDocumento(entrada?: string | null): 'cpf' | 'cnpj' | null {
  const n = soDigitos(entrada).length;
  return n === 11 ? 'cpf' : n === 14 ? 'cnpj' : null;
}

// ───────────────────────── Número de documento dentro do nome ─────────────────────────

export type TipoNumeroNoNome = 'cnpj_prefixo' | 'cpf_sufixo' | 'cnpj_apos_barra' | 'numero_solto';

export interface NumeroNoNome {
  /** Nome sem o número (igual ao original, só com espaços ajustados, se nada puder ser tirado). */
  limpo: string;
  /** O que foi tirado ("59.393.283", "39982285866"). Vazio se nada foi tirado. */
  removido: string;
  tipo: TipoNumeroNoNome | null;
}

// MEI: "59.393.283 SOFIA RIBEIRO…" (raiz do CNPJ colada antes do nome).
const RE_CNPJ_PREFIXO = /^\d{2}\.?\d{3}\.?\d{3}\s+(?=[A-Za-zÀ-ÿ])/;
// CPF colado no fim: "…Silva 39982285866" ou "…Silva 399.822.858-66".
const RE_CPF_SUFIXO = /\s+(\d{3}\.?\d{3}\.?\d{3}-?\d{2})$/;
// "TP STAGE / 63.567.676 LETICIA…": raiz do CNPJ logo depois de " / ".
const RE_CNPJ_APOS_BARRA = /(\s\/\s)(\d{2}\.?\d{3}\.?\d{3})\s+(?=[A-Za-zÀ-ÿ])/;

const compactar = (s: string) => limparInvisiveis(s).trim().replace(/\s+/g, ' ');

/**
 * Tira do nome o CNPJ de MEI no começo e o CPF no fim (e a raiz de CNPJ depois de " / ").
 * Não mexe em números do meio nem tenta adivinhar; se o resultado ficasse vazio, não tira nada.
 */
/**
 * Só ajusta a caixa quando o nome está TODO em maiúsculas ou TODO em minúsculas ("SOFIA OLIVEIRA" -> "Sofia Oliveira");
 * um nome já escrito em caixa mista fica como a pessoa digitou.
 */
export function ajustarCaixaDoNome(nome?: string | null): string {
  const base = compactar(nome ?? '');
  const letras = base.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const todoMaiusculo = letras.length > 3 && letras === letras.toUpperCase();
  const todoMinusculo = letras.length > 0 && letras === letras.toLowerCase();
  return todoMaiusculo || todoMinusculo ? formatName(base) : base;
}

/** Nome vindo de fora (Receita): tira o número (prefixo de CNPJ do MEI, CPF no fim) e põe em "Título". */
export function nomeLimpoEFormatado(nome?: string | null): string {
  return formatName(limparNumeroDoNome(nome).limpo);
}

export function limparNumeroDoNome(nome?: string | null): NumeroNoNome {
  const original = compactar(nome ?? '');
  let atual = original;
  const tirados: string[] = [];
  let tipo: TipoNumeroNoNome | null = null;

  const m1 = atual.match(RE_CPF_SUFIXO);
  if (m1) {
    const resto = atual.slice(0, m1.index).trim();
    if (resto) { atual = resto; tirados.push(m1[1]); tipo = 'cpf_sufixo'; }
  }
  const m2 = atual.match(RE_CNPJ_PREFIXO);
  if (m2) {
    const resto = atual.slice(m2[0].length).trim();
    if (resto) { atual = resto; tirados.push(m2[0].trim()); tipo = tipo ?? 'cnpj_prefixo'; }
  }
  const m3 = atual.match(RE_CNPJ_APOS_BARRA);
  if (m3) {
    const resto = (atual.slice(0, m3.index) + m3[1] + atual.slice((m3.index ?? 0) + m3[0].length)).trim();
    if (resto) { atual = resto; tirados.push(m3[2]); tipo = tipo ?? 'cnpj_apos_barra'; }
  }
  return { limpo: atual, removido: tirados.join(' '), tipo };
}

/** Número de documento no meio do nome que o botão não limpa (só avisa). */
function numeroSoltoNoNome(nome: string): string | null {
  for (const token of nome.split(' ')) {
    if (/^\d[\d./-]*\d$/.test(token) && token.replace(/\D/g, '').length >= 8) return token;
  }
  return null;
}

export interface DeteccaoNumeroNoNome extends NumeroNoNome {
  /** `true` quando o botão "Tirar do nome" consegue limpar (limpo difere do original). */
  limpavel: boolean;
}

/** `null` quando o nome não tem número de documento. */
export function detectarNumeroNoNome(nome?: string | null): DeteccaoNumeroNoNome | null {
  const original = compactar(nome ?? '');
  const r = limparNumeroDoNome(original);
  if (r.tipo) return { ...r, limpavel: true };
  const solto = numeroSoltoNoNome(original);
  if (solto) return { limpo: original, removido: solto, tipo: 'numero_solto', limpavel: false };
  return null;
}

// ───────────────────────── Telefone ─────────────────────────

export const DDDS_VALIDOS: ReadonlySet<string> = new Set([
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '21', '22', '24', '27', '28',
  '31', '32', '33', '34', '35', '37', '38',
  '41', '42', '43', '44', '45', '46', '47', '48', '49',
  '51', '53', '54', '55',
  '61', '62', '63', '64', '65', '66', '67', '68', '69',
  '71', '73', '74', '75', '77', '79',
  '81', '82', '83', '84', '85', '86', '87', '88', '89',
  '91', '92', '93', '94', '95', '96', '97', '98', '99',
]);

const comSinalDeMais = (s?: string | null) => /^\s*\+/.test(limparInvisiveis(s));

/** Dígitos sem o zero de operadora no começo ("011 9…") e sem o 55 do país (12/13 dígitos, ou colado com "+55"). */
function digitosNacionais(s?: string | null, progressivo = false): string {
  let d = soDigitos(s).replace(/^0+/, '');
  const ehPais = d.startsWith('55') && ((d.length === 12 || d.length === 13) || (progressivo && comSinalDeMais(s)));
  if (ehPais) d = d.slice(2);
  return d;
}

/** Máscara progressiva: (11) 99999-9999 ou (11) 9999-9999. Aceita colar "+55 11 …" e "011 …". */
export function mascararTelefone(entrada?: string | null): string {
  const d = digitosNacionais(entrada, true).slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2);
  const num = d.slice(2);
  const movel = num[0] === '9';
  const corte = movel ? 5 : 4;
  if (num.length <= corte) return `(${ddd}) ${num}`;
  return `(${ddd}) ${num.slice(0, corte)}-${num.slice(corte)}`;
}

/**
 * Telefone no padrão E.164 ("+5511999999999") quando dá para inferir; senão `null`
 * (quem chama grava o que foi digitado). As MESMAS regras do trigger do banco:
 * só dígitos; sem zeros de operadora; 10 ou 11 dígitos com DDD válido → +55…;
 * 12 ou 13 dígitos começando com 55 → +…; qualquer outro caso fica como veio.
 * Número com "+" que não é +55 (internacional) também fica como veio.
 */
export function telefoneParaE164(s?: string | null): string | null {
  if (!s) return null;
  const d = soDigitos(s).replace(/^0+/, '');
  if (comSinalDeMais(s) && !d.startsWith('55')) return null;
  if ((d.length === 10 || d.length === 11) && DDDS_VALIDOS.has(d.slice(0, 2))) return `+55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return `+${d}`;
  return null;
}

/** DDD existente + 10 ou 11 dígitos; com 11, o número começa com 9. */
export function telefoneValido(s?: string | null): boolean {
  const d = digitosNacionais(s);
  if (d.length !== 10 && d.length !== 11) return false;
  if (!DDDS_VALIDOS.has(d.slice(0, 2))) return false;
  if (d.length === 11 && d[2] !== '9') return false;
  return true;
}

/**
 * Link do WhatsApp (wa.me). O banco guarda telefone em E.164 (+5511999999999) nos cadastros novos e em
 * formatos soltos nos antigos. Só acrescenta o 55 do país quando o número é DDD + telefone (10/11 dígitos):
 * um número de 11 dígitos que começa com 55 é o DDD 55 (RS), não o país. Com 12/13 dígitos, já tem o país.
 */
export function linkDoWhatsApp(tel?: string | null): string | null {
  let d = soDigitos(tel).replace(/^0+/, '');
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return `https://wa.me/${d}`;
}

/** Valor que vai para o banco: E.164 quando possível, senão o que foi digitado (aparado). */
export function telefoneParaGravar(s?: string | null): string | null {
  const t = limparInvisiveis(s).trim();
  if (!t) return null;
  return telefoneParaE164(t) ?? t;
}

// ───────────────────────── E-mail ─────────────────────────

export function emailValido(s?: string | null): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((s ?? '').trim());
}

export function normalizarEmail(s?: string | null): string {
  return limparInvisiveis(s).replace(/\s+/g, '').toLowerCase();
}

const DOMINIOS_COMUNS = [
  'gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'yahoo.com.br', 'icloud.com',
  'uol.com.br', 'bol.com.br', 'live.com', 'terra.com.br', 'msn.com',
];
const ERROS_CONHECIDOS: Record<string, string> = {
  'gmai.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.clm': 'gmail.com',
  'gmail.cm': 'gmail.com', 'gmail.com.br': 'gmail.com', 'gnail.com': 'gmail.com',
  'hotmal.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'yahooo.com': 'yahoo.com',
};
// Domínios reais que parecem erro de digitação de outro: nunca sugerir troca.
const DOMINIOS_REAIS_PARECIDOS = new Set([
  'hotmail.com.br', 'outlook.com.br', 'live.com.br', 'ig.com.br', 'globo.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com', 'aol.com', 'pm.me',
]);

function distanciaDeEdicao(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const guarda = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = guarda;
    }
  }
  return prev[b.length];
}

/**
 * "ana@gmai.com" → "ana@gmail.com". Só sugere quando o domínio NÃO é um dos comuns e
 * (está no mapa de erros conhecidos ou fica a até 2 edições de um domínio comum — 1 para
 * domínios curtos). Domínio próprio (meetfilms.com.br) nunca recebe sugestão.
 */
export function sugerirDominio(email?: string | null): string | null {
  const e = normalizarEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return null;
  const local = e.slice(0, at);
  const dominio = e.slice(at + 1);
  if (!dominio || DOMINIOS_COMUNS.includes(dominio) || DOMINIOS_REAIS_PARECIDOS.has(dominio)) return null;
  const conhecido = ERROS_CONHECIDOS[dominio];
  if (conhecido) return `${local}@${conhecido}`;
  const limite = dominio.length >= 8 ? 2 : 1;
  let melhor: string | null = null;
  let menor = Infinity;
  for (const bom of DOMINIOS_COMUNS) {
    const dist = distanciaDeEdicao(dominio, bom);
    if (dist <= limite && dist < menor) { menor = dist; melhor = bom; }
  }
  return melhor ? `${local}@${melhor}` : null;
}

// ───────────────────────── Chave PIX e pagamento ─────────────────────────

export type TipoChavePix = 'cpf' | 'cnpj' | 'email' | 'celular' | 'aleatoria' | 'nenhuma';

export const ROTULO_CHAVE_PIX: Record<Exclude<TipoChavePix, 'nenhuma'>, string> = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  email: 'E-mail',
  celular: 'Celular',
  aleatoria: 'Aleatória',
};

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Formata a chave conforme o tipo (CPF/CNPJ/celular com máscara; e-mail em minúsculas; aleatória sem espaços). */
export function mascararChavePix(tipo: TipoChavePix | '', valor?: string | null): string {
  if (tipo === 'cpf') return mascararDocumento(valor, 'cpf');
  if (tipo === 'cnpj') return mascararDocumento(valor, 'cnpj');
  if (tipo === 'celular') return mascararTelefone(valor);
  if (tipo === 'email') return normalizarEmail(valor);
  if (tipo === 'aleatoria') return limparInvisiveis(valor).replace(/\s+/g, '').toLowerCase();
  return limparInvisiveis(valor).trim();
}

/** `null` = tudo certo (ou vazio); texto = aviso amigável (nunca bloqueia). */
export function validarChavePix(tipo: TipoChavePix | '', valor?: string | null): string | null {
  const v = limparInvisiveis(valor).trim();
  if (!v || tipo === '' || tipo === 'nenhuma') return null;
  if (tipo === 'cpf') return validarCpf(v) ? null : 'Esse CPF não passou na conferência. Confira os números.';
  if (tipo === 'cnpj') return validarCnpj(v) ? null : 'Esse CNPJ não passou na conferência. Confira os números.';
  if (tipo === 'email') return emailValido(v) ? null : 'Esse e-mail parece incompleto. Confira.';
  if (tipo === 'celular') {
    const d = digitosNacionais(v);
    return d.length === 11 && DDDS_VALIDOS.has(d.slice(0, 2)) && d[2] === '9' ? null : 'Confira o DDD e o número do celular.';
  }
  return RE_UUID.test(v) ? null : 'A chave aleatória tem 32 letras e números, no formato 8-4-4-4-12.';
}

export interface DadosPagamento {
  tipoChave: TipoChavePix | '';
  chave: string;
  banco: string;
  /** Código quando o banco veio da lista; vazio quando é "Outro". */
  bancoCodigo: string;
  agencia: string;
  conta: string;
  titular: 'eu' | 'outro';
  titularNome: string;
  titularDocumento: string;
}

export const PAGAMENTO_VAZIO: DadosPagamento = {
  tipoChave: '', chave: '', banco: '', bancoCodigo: '', agencia: '', conta: '',
  titular: 'eu', titularNome: '', titularDocumento: '',
};

/** Agência/conta aceitam só dígitos, hífen e X. */
export function limparAgenciaOuConta(s?: string | null): string {
  return limparInvisiveis(s).replace(/[^0-9xX-]/g, '').toUpperCase();
}

const umaLinha = (s?: string | null) => limparInvisiveis(s).replace(/\s+/g, ' ').trim();

const TITULAR_PROPRIO = 'o próprio (mesmo CPF/CNPJ do cadastro)';

function documentoParaTexto(doc: string): { rotulo: string; texto: string } {
  const t = tipoDoDocumento(doc);
  if (t === 'cpf') return { rotulo: 'CPF', texto: mascararDocumento(doc, 'cpf') };
  if (t === 'cnpj') return { rotulo: 'CNPJ', texto: mascararDocumento(doc, 'cnpj') };
  return { rotulo: 'CPF/CNPJ', texto: umaLinha(doc) };
}

/**
 * Texto padronizado gravado em `fornecedores.payment_info` (uma informação por linha, vazias
 * omitidas, ordem fixa). Sem nada preenchido devolve '' (o chamador grava null).
 */
export function montarPaymentInfo(d: DadosPagamento): string {
  const linhas: string[] = [];
  const chave = umaLinha(mascararChavePix(d.tipoChave, d.chave));
  if (chave && d.tipoChave && d.tipoChave !== 'nenhuma') {
    linhas.push(`PIX (${ROTULO_CHAVE_PIX[d.tipoChave]}): ${chave}`);
  }
  // Banco da lista: nome canônico + código ("Nubank (260)"), mesmo que tenha sido digitado em minúsculas.
  const daLista = d.bancoCodigo ? acharBanco(d.bancoCodigo) : null;
  const banco = daLista ? daLista.nome : umaLinha(d.banco);
  if (banco) linhas.push(`Banco: ${banco}${d.bancoCodigo ? ` (${umaLinha(d.bancoCodigo)})` : ''}`);
  const agencia = limparAgenciaOuConta(d.agencia);
  if (agencia) linhas.push(`Agência: ${agencia}`);
  const conta = limparAgenciaOuConta(d.conta);
  if (conta) linhas.push(`Conta: ${conta}`);

  if (d.titular === 'outro') {
    const nome = umaLinha(d.titularNome);
    const doc = soDigitos(d.titularDocumento) ? documentoParaTexto(d.titularDocumento) : null;
    if (nome && doc) linhas.push(`Titular: ${nome} — ${doc.rotulo} ${doc.texto}`);
    else if (nome) linhas.push(`Titular: ${nome}`);
    else if (doc) linhas.push(`Titular: ${doc.rotulo} ${doc.texto}`);
  } else if (linhas.length > 0) {
    linhas.push(`Titular: ${TITULAR_PROPRIO}`);
  }
  return linhas.join('\n');
}

const ROTULO_PARA_TIPO: Record<string, Exclude<TipoChavePix, 'nenhuma'>> = {
  'CPF': 'cpf', 'CNPJ': 'cnpj', 'E-mail': 'email', 'Celular': 'celular', 'Aleatória': 'aleatoria',
};

/**
 * Lê o texto no padrão de `montarPaymentInfo`. Devolve `null` se QUALQUER linha não
 * seguir o padrão (texto livre de cadastros antigos): nesse caso o texto é mostrado
 * intacto e nunca é convertido sozinho.
 */
export function lerPaymentInfo(texto?: string | null): DadosPagamento | null {
  const linhas = (texto ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (linhas.length === 0) return null;
  const r: DadosPagamento = { ...PAGAMENTO_VAZIO };
  const vistos = new Set<string>();
  for (const l of linhas) {
    let m: RegExpMatchArray | null;
    let campo: string;
    if ((m = l.match(/^PIX \((CPF|CNPJ|E-mail|Celular|Aleatória)\): (.+)$/))) {
      campo = 'pix';
      r.tipoChave = ROTULO_PARA_TIPO[m[1]];
      r.chave = m[2].trim();
    } else if ((m = l.match(/^Banco: (.+)$/))) {
      campo = 'banco';
      const b = m[1].match(/^(.*?)(?: \((\d{3})\))?$/);
      r.banco = (b?.[1] ?? m[1]).trim();
      r.bancoCodigo = b?.[2] ?? '';
    } else if ((m = l.match(/^Agência: (.+)$/))) {
      campo = 'agencia';
      r.agencia = m[1].trim();
    } else if ((m = l.match(/^Conta: (.+)$/))) {
      campo = 'conta';
      r.conta = m[1].trim();
    } else if ((m = l.match(/^Titular: (.+)$/))) {
      campo = 'titular';
      const v = m[1].trim();
      if (v === TITULAR_PROPRIO) {
        r.titular = 'eu';
      } else {
        r.titular = 'outro';
        const corte = v.lastIndexOf(' — ');
        const doc = (s: string) => s.match(/^(?:CPF|CNPJ|CPF\/CNPJ) (.+)$/);
        if (corte >= 0 && doc(v.slice(corte + 3))) {
          r.titularNome = v.slice(0, corte).trim();
          r.titularDocumento = doc(v.slice(corte + 3))![1].trim();
        } else if (doc(v)) {
          r.titularDocumento = doc(v)![1].trim();
        } else {
          r.titularNome = v;
        }
      }
    } else {
      return null;
    }
    if (vistos.has(campo)) return null;
    vistos.add(campo);
  }
  return r;
}

/** Nome e código do banco a partir do que foi digitado/escolhido (para a lista + "Outro"). */
export function bancoDaLista(nome: string): { banco: string; bancoCodigo: string } {
  const b = acharBanco(nome);
  return b ? { banco: b.nome, bancoCodigo: b.codigo } : { banco: umaLinha(nome), bancoCodigo: '' };
}

// ───────────────────────── Avisos (cada um com a correção pronta) ─────────────────────────

export type AvisoDoNome =
  | { id: 'numero'; texto: string; corrigir?: { rotulo: string; nome: string }; usarComoCpf?: { rotulo: string; documento: string } }
  | { id: 'caixa'; texto: string; corrigir: { rotulo: string; nome: string } }
  | { id: 'uma_palavra'; texto: string }
  | { id: 'sufixo_empresa'; texto: string; trocarAtuacao: Atuacao };

/** Avisos leves sobre o nome. Nenhum bloqueia; todos têm "Manter assim" na tela. */
export function avaliarNome(d: { nome?: string | null; atuacao: Atuacao | null; documento?: string | null }): AvisoDoNome[] {
  const nome = compactar(d.nome ?? '');
  if (!nome) return [];
  const avisos: AvisoDoNome[] = [];

  const num = detectarNumeroNoNome(nome);
  if (num) {
    const aviso: AvisoDoNome = {
      id: 'numero',
      texto: 'Parece que tem um número de CNPJ/CPF no nome. Você pode tirar?',
    };
    // "Tirar do nome" já deixa o nome em "Título" quando ele estava todo em maiúsculas/minúsculas.
    if (num.limpavel) aviso.corrigir = { rotulo: 'Tirar do nome', nome: ajustarCaixaDoNome(num.limpo) };
    if (num.tipo === 'cpf_sufixo' && validarCpf(num.removido) && !soDigitos(d.documento)) {
      aviso.usarComoCpf = { rotulo: 'Usar como CPF', documento: soDigitos(num.removido) };
    }
    avisos.push(aviso);
  }

  const base = num?.limpavel ? num.limpo : nome;
  const ajustado = formatName(base);
  const letras = base.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const todoMaiusculo = letras.length > 3 && letras === letras.toUpperCase();
  const todoMinusculo = letras.length > 0 && letras === letras.toLowerCase();
  if ((todoMaiusculo || todoMinusculo) && ajustado !== base) {
    avisos.push({
      id: 'caixa',
      texto: todoMaiusculo ? 'O nome está todo em maiúsculas.' : 'O nome está todo em minúsculas.',
      corrigir: { rotulo: 'Ajustar maiúsculas', nome: ajustado },
    });
  }

  if ((d.atuacao === 'pf' || d.atuacao === 'mei') && base.split(' ').filter(p => /[A-Za-zÀ-ÿ]/.test(p)).length === 1) {
    avisos.push({ id: 'uma_palavra', texto: 'Coloque nome e sobrenome.' });
  }

  if (d.atuacao === 'pf' && /\b(ltda|eireli|epp)\b|\s(me|mei|s\.?a\.?)$/i.test(base)) {
    avisos.push({
      id: 'sufixo_empresa',
      texto: 'Isso parece nome de empresa — você atua como Empresa?',
      trocarAtuacao: 'empresa',
    });
  }
  return avisos;
}

export type AvisoDoDocumento =
  | { id: 'dv'; texto: string }
  | { id: 'combina'; texto: string; trocarAtuacao: Atuacao };

/** Dígito verificador errado e documento que não combina com a opção "Como você atua?". */
export function avaliarDocumento(d: { documento?: string | null; atuacao: Atuacao | null; nome?: string | null }): AvisoDoDocumento[] {
  const tipo = tipoDoDocumento(d.documento);
  if (!tipo) return [];
  const avisos: AvisoDoDocumento[] = [];
  const ok = tipo === 'cpf' ? validarCpf(d.documento) : validarCnpj(d.documento);
  if (!ok) {
    avisos.push({
      id: 'dv',
      texto: `Esse ${tipo === 'cpf' ? 'CPF' : 'CNPJ'} não passou na conferência. Confira os números.`,
    });
  }
  if (tipo === 'cpf' && (d.atuacao === 'mei' || d.atuacao === 'empresa')) {
    avisos.push({
      id: 'combina',
      texto: `Esse número parece um CPF — você atua como ${ROTULO_ATUACAO.pf}?`,
      trocarAtuacao: 'pf',
    });
  } else if (tipo === 'cnpj' && d.atuacao === 'pf') {
    const sugerida: Atuacao = EMPRESA_NO_NOME.test(d.nome ?? '') ? 'empresa' : 'mei';
    avisos.push({
      id: 'combina',
      texto: `Esse número parece um CNPJ — você atua como ${ROTULO_ATUACAO[sugerida]}?`,
      trocarAtuacao: sugerida,
    });
  }
  return avisos;
}

/** Aviso de telefone (só quando preenchido e fora do padrão). */
export function avisoDoTelefone(s?: string | null): string | null {
  if (!soDigitos(s)) return null;
  return telefoneValido(s) ? null : 'Confira o DDD e o número.';
}

// ───────────────────────── Valores que vão para o banco ─────────────────────────

export interface CadastroBasico {
  nome: string;
  documento: string;
  telefone: string;
  email: string;
  cidade: string;
}

/** Colunas normalizadas (as mesmas regras do trigger do banco): documento só dígitos, telefone E.164, e-mail em minúsculas. */
export function normalizarParaGravar(d: CadastroBasico) {
  const nome = compactar(d.nome);
  const docDigitos = soDigitos(d.documento);
  const email = normalizarEmail(d.email);
  const cidade = compactar(d.cidade);
  return {
    nome,
    cnpj: docDigitos || null,
    telefone: telefoneParaGravar(d.telefone),
    email: email || null,
    cidade: cidade || null,
  };
}

// ───────────────────────── Cadastro: Pessoa × Empresa ─────────────────────────

/** Valores do formulário como aparecem na tela (documentos e telefone já com máscara). */
export interface DadosCadastro {
  tipo: TipoFornecedor | null;
  nome: string;
  cpf: string;
  rg: string;
  /** AAAA-MM-DD (input type="date"). */
  dataNascimento: string;
  /** Profissional que recebe por PJ ou MEI: liga CNPJ e razão social. */
  recebePorEmpresa: boolean;
  cnpj: string;
  razaoSocial: string;
  contatoNome: string;
  telefone: string;
  email: string;
  cidade: string;
  /** Só ajuda a achar a cidade; não é gravado. */
  cep: string;
}

export const CADASTRO_VAZIO: DadosCadastro = {
  tipo: null, nome: '', cpf: '', rg: '', dataNascimento: '', recebePorEmpresa: false, cnpj: '',
  razaoSocial: '', contatoNome: '', telefone: '', email: '', cidade: '', cep: '',
};

/** Link direto da equipe: `?tipo=pessoa` / `?tipo=profissional` / `?tipo=empresa`. */
export function tipoDaUrl(v?: string | null): TipoFornecedor | null {
  const t = (v ?? '').trim().toLowerCase();
  if (t === 'pessoa' || t === 'profissional') return 'profissional';
  return t === 'empresa' ? 'empresa' : null;
}

export function erroDoCpf(v?: string | null): string | null {
  const d = soDigitos(v);
  if (!d) return 'Informe o CPF.';
  if (d.length === 14) return 'Esse número é um CNPJ. Aqui vai o CPF da pessoa.';
  return validarCpf(d) ? null : 'CPF inválido. Confira os números.';
}

export function erroDoCnpj(v?: string | null): string | null {
  const d = soDigitos(v);
  if (!d) return 'Informe o CNPJ.';
  return validarCnpj(d) ? null : 'CNPJ inválido. Confira os números.';
}

/** `hojeISO` = data local AAAA-MM-DD. */
export function erroDaDataDeNascimento(v: string | null | undefined, hojeISO: string): string | null {
  const t = (v ?? '').trim();
  if (!t) return 'Informe a data de nascimento.';
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.toISOString().slice(0, 10) !== t || Number(m[1]) < 1900) return 'Data inválida. Confira o dia, o mês e o ano.';
  return t > hojeISO ? 'A data de nascimento não pode ser no futuro.' : null;
}

export type CampoDoCadastro = 'nome' | 'cpf' | 'rg' | 'dataNascimento' | 'cnpj' | 'razaoSocial' | 'contatoNome' | 'email';
export type ErrosDoCadastro = Partial<Record<CampoDoCadastro, string>>;

/** Ordem em que os campos aparecem na tela (o primeiro com erro recebe o foco). */
const ORDEM_DOS_CAMPOS: Record<TipoFornecedor, CampoDoCadastro[]> = {
  profissional: ['nome', 'cpf', 'rg', 'dataNascimento', 'email', 'cnpj'],
  empresa: ['cnpj', 'razaoSocial', 'nome', 'contatoNome', 'email'],
};

export function primeiroCampoComErro(erros: ErrosDoCadastro, tipo: TipoFornecedor): CampoDoCadastro | null {
  return ORDEM_DOS_CAMPOS[tipo].find(c => erros[c]) ?? null;
}

/** O que BLOQUEIA o envio do cadastro público. Objeto vazio = pode enviar. */
export function errosDoCadastro(d: DadosCadastro & { tipo: TipoFornecedor }, hojeISO: string): ErrosDoCadastro {
  const erros: ErrosDoCadastro = {};
  const marcar = (campo: CampoDoCadastro, erro: string | null) => { if (erro) erros[campo] = erro; };
  const email = emailValido(d.email) ? null
    : normalizarEmail(d.email) ? 'Esse e-mail parece incompleto. Confira antes de enviar.' : 'Informe o e-mail para enviar o cadastro.';

  if (d.tipo === 'profissional') {
    marcar('nome', d.nome.trim() ? null : 'Informe o nome completo.');
    marcar('cpf', erroDoCpf(d.cpf));
    marcar('rg', d.rg.trim() ? null : 'Informe o RG.');
    marcar('dataNascimento', erroDaDataDeNascimento(d.dataNascimento, hojeISO));
    marcar('email', email);
    if (d.recebePorEmpresa) marcar('cnpj', erroDoCnpj(d.cnpj));
  } else {
    marcar('cnpj', erroDoCnpj(d.cnpj));
    marcar('razaoSocial', d.razaoSocial.trim() ? null : 'Informe a razão social.');
    marcar('nome', d.nome.trim() ? null : 'Informe o nome fantasia (ou o nome de exibição).');
    marcar('contatoNome', d.contatoNome.trim() ? null : 'Informe o nome de quem responde pela empresa.');
    marcar('email', email);
  }
  return erros;
}

/** Colunas normalizadas do cadastro. O que não pertence ao tipo escolhido vai como `null`. */
export function colunasDoCadastro(d: DadosCadastro & { tipo: TipoFornecedor }) {
  const { nome, telefone, email, cidade } = normalizarParaGravar({ ...d, documento: '' });
  const pessoa = d.tipo === 'profissional';
  const temPj = !pessoa || d.recebePorEmpresa;
  return {
    nome, telefone, email, cidade,
    tipo: d.tipo,
    cpf: pessoa ? soDigitos(d.cpf) || null : null,
    rg: pessoa ? compactar(d.rg) || null : null,
    data_nascimento: pessoa ? d.dataNascimento || null : null,
    cnpj: temPj ? soDigitos(d.cnpj) || null : null,
    razao_social: temPj ? compactar(d.razaoSocial) || null : null,
    contato_nome: pessoa ? null : compactar(d.contatoNome) || null,
  };
}

// ───────────────────────── Banco ainda sem as colunas novas ─────────────────────────
// O front é publicado no merge; a migration 2026121900 é aplicada à mão, depois.

const COLUNAS_NOVAS = ['cpf', 'rg', 'data_nascimento', 'razao_social', 'contato_nome'] as const;

/** Erro do PostgREST/Postgres para coluna que ainda não existe. */
export function faltaColunaNova(erro?: { code?: string; message?: string } | null): boolean {
  if (!erro) return false;
  const msg = erro.message ?? '';
  const semColuna = erro.code === 'PGRST204' || erro.code === '42703' || /schema cache|does not exist/i.test(msg);
  return semColuna && /\b(cpf|rg|data_nascimento|razao_social|contato_nome)\b/.test(msg);
}

/**
 * Regrava o mesmo cadastro no formato antigo sem perder nada: o CPF volta para a coluna `cnpj`
 * quando ela está livre, e o que não tem coluna vai para as observações.
 * `atuais` = o que a linha já tem (edição).
 */
export function semColunasNovas(payload: Record<string, any>, atuais: { cnpj?: string | null; notes?: string | null } = {}) {
  const saida: Record<string, any> = { ...payload };
  for (const k of COLUNAS_NOVAS) delete saida[k];

  const cpf: string | null = payload.cpf || null;
  const documento: string | null = 'cnpj' in payload ? payload.cnpj : atuais.cnpj ?? null;
  const linhas: string[] = [];
  if (cpf && !documento) saida.cnpj = cpf;
  else if (cpf && soDigitos(documento) !== cpf) linhas.push(`[CPF: ${mascararDocumento(cpf, 'cpf')}]`);
  if (payload.rg) linhas.push(`[RG: ${payload.rg}]`);
  if (payload.data_nascimento) linhas.push(`[Data de nascimento: ${String(payload.data_nascimento).split('-').reverse().join('/')}]`);
  if (payload.razao_social) linhas.push(`[Razão social: ${payload.razao_social}]`);
  if (payload.contato_nome) linhas.push(`[Contato: ${payload.contato_nome}]`);

  const base: string = ('notes' in payload ? payload.notes : atuais.notes) ?? '';
  const novas = linhas.filter(l => !base.includes(l));
  if (novas.length) saida.notes = [base.trim(), ...novas].filter(Boolean).join('\n');
  return { payload: saida, foiParaAsNotas: novas.length > 0 };
}

// ───────────────────────── Leitura de cadastros (novos e antigos) ─────────────────────────

interface LinhaDeFornecedor {
  tipo?: string | null;
  nome?: string | null;
  cpf?: string | null;
  cnpj?: string | null;
  rg?: string | null;
  data_nascimento?: string | null;
}

// Antes da coluna `tipo`, a heurística marcava empresa só quando o nome tinha cara de empresa.
const NOME_EMPRESA = /ltda|eireli|\bs\.?a\.?\b|produç|producoes|studio|filmes?\b|locadora|rental|marketing|log[íi]stica|equipamentos|serviços|servicos/i;

export function tipoDoFornecedor(f: LinhaDeFornecedor): TipoFornecedor {
  if (f.tipo) return f.tipo === 'empresa' ? 'empresa' : 'profissional';
  return soDigitos(f.cnpj).length === 14 && NOME_EMPRESA.test(f.nome ?? '') ? 'empresa' : 'profissional';
}

/** CPF (só dígitos) do cadastro: coluna `cpf`, ou os 11 dígitos que ficaram em `cnpj`. Nunca um CNPJ. */
export function cpfDoFornecedor(f: LinhaDeFornecedor): string | null {
  const cpf = soDigitos(f.cpf);
  if (cpf.length === 11) return cpf;
  const antigo = soDigitos(f.cnpj);
  return antigo.length === 11 ? antigo : null;
}

/** CNPJ (só dígitos) da empresa: a própria, ou a PJ que paga o profissional. */
export function cnpjDaEmpresa(f: LinhaDeFornecedor): string | null {
  const d = soDigitos(f.cnpj);
  return d.length === 14 ? d : null;
}

export function cpfPendente(f: LinhaDeFornecedor): boolean {
  return tipoDoFornecedor(f) === 'profissional' && !cpfDoFornecedor(f);
}

/** O que falta no cadastro de um profissional (aviso no editor; não impede salvar). */
export function pendenciasDoProfissional(f: LinhaDeFornecedor): string[] {
  const falta: string[] = [];
  if (!cpfDoFornecedor(f)) falta.push('CPF');
  if (!(f.rg ?? '').trim()) falta.push('RG');
  if (!f.data_nascimento) falta.push('data de nascimento');
  return falta;
}

/** Como mostrar os documentos de uma linha no editor: o CPF antigo, guardado em `cnpj`, aparece no campo de CPF. */
export function documentosParaEdicao(f?: LinhaDeFornecedor | null) {
  const cpf = soDigitos(f?.cpf);
  const doc = soDigitos(f?.cnpj);
  const cpfNoCnpj = !cpf && doc.length === 11;
  return { cpf: cpfNoCnpj ? doc : cpf, cnpj: cpfNoCnpj ? '' : doc, cpfNoCnpj };
}

/** Só o que mudou nos documentos. Se o CPF estava em `cnpj`, qualquer mudança grava os dois, para não perdê-lo. */
export function mudancasDosDocumentos(original: LinhaDeFornecedor | null | undefined, novo: { cpf: string; cnpj: string }) {
  const antes = documentosParaEdicao(original);
  const cpf = soDigitos(novo.cpf);
  const cnpj = soDigitos(novo.cnpj);
  const mudouCpf = cpf !== antes.cpf;
  const mudouCnpj = cnpj !== antes.cnpj;
  const migrar = antes.cpfNoCnpj && (mudouCpf || mudouCnpj);
  const saida: { cpf?: string | null; cnpj?: string | null } = {};
  if (mudouCpf || migrar) saida.cpf = cpf || null;
  if (mudouCnpj || migrar) saida.cnpj = cnpj || null;
  return saida;
}

