// Consultas públicas que ajudam a preencher o cadastro: CNPJ (BrasilAPI) e CEP (ViaCEP).
// Tudo é AUXÍLIO: qualquer falha (rede, 404, 429, timeout, JSON estranho) devolve `null`
// em silêncio, sem toast e sem erro para o fornecedor. CPF nunca é consultado.
//
// A parte de mapeamento é pura (testável com `node --test`); só `buscarJson` usa `fetch`.
import { nomeLimpoEFormatado, soDigitos, validarCnpj, type Atuacao, type TipoFornecedor } from './fornecedorDados.ts';
import { formatName } from './format.ts';

export interface OpcoesDeConsulta {
  /** `fetch` alternativo (testes). Padrão: o `fetch` global. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export const TEMPO_LIMITE_PADRAO_MS = 6000;

/** GET que devolve o JSON ou `null`. Nunca lança; respeita o tempo limite mesmo se o `fetch` ignorar o sinal. */
async function buscarJson(url: string, opts: OpcoesDeConsulta): Promise<unknown | null> {
  const f = opts.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!f) return null;
  const controle = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const estouro = new Promise<null>(resolve => {
    timer = setTimeout(() => { controle.abort(); resolve(null); }, opts.timeoutMs ?? TEMPO_LIMITE_PADRAO_MS);
  });
  const chamada = (async () => {
    const r = await f(url, { signal: controle.signal });
    if (!r.ok) return null;
    return (await r.json()) as unknown;
  })().catch(() => null);
  try {
    return await Promise.race([chamada, estouro]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** "São Paulo, SP" — o formato do campo Cidade do editor. */
export function montarCidade(municipio?: unknown, uf?: unknown): string | null {
  const m = formatName(texto(municipio));
  const u = texto(uf).toUpperCase();
  if (!m) return null;
  return u ? `${m}, ${u}` : m;
}

// ───────────────────────── CNPJ (BrasilAPI) ─────────────────────────

export interface DadosCnpj {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string;
  /** Razão social de MEI traz um prefixo numérico ("59393283 SOFIA…"). */
  mei: boolean;
  situacao: string;
  situacaoAtiva: boolean;
  /** "São Paulo, SP" */
  cidade: string | null;
  cep: string;
  /** Endereço só para conferência na tela; não é gravado. */
  endereco: string;
}

// Razão social de MEI: "59.393.283 NOME" ou "59393283 NOME" (8 dígitos do CNPJ, com ou sem pontos).
const PREFIXO_NUMERICO = /^\d{2}\.?\d{3}\.?\d{3}\s+/;

/** Mapeia a resposta da BrasilAPI. Tolera campos ausentes/nulos; sem nome nenhum, devolve `null`. */
export function mapearCnpj(json: unknown, cnpj = ''): DadosCnpj | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as Record<string, unknown>;
  const razaoSocial = texto(j.razao_social);
  const nomeFantasia = texto(j.nome_fantasia);
  if (!razaoSocial && !nomeFantasia) return null;
  const situacao = texto(j.descricao_situacao_cadastral);
  const logradouro = [texto(j.descricao_tipo_de_logradouro), texto(j.logradouro)].filter(Boolean).join(' ');
  const endereco = [
    [logradouro, texto(j.numero)].filter(Boolean).join(', '),
    texto(j.bairro),
  ].filter(Boolean).join(' – ');
  return {
    cnpj,
    razaoSocial,
    nomeFantasia,
    mei: j.opcao_pelo_mei === true || PREFIXO_NUMERICO.test(razaoSocial),
    situacao,
    situacaoAtiva: !situacao || situacao.toUpperCase() === 'ATIVA',
    cidade: montarCidade(j.municipio, j.uf),
    cep: soDigitos(texto(j.cep)),
    endereco,
  };
}

/**
 * Nome sugerido a partir da Receita. MEI: razão social sem o prefixo numérico, em "Título"
 * ("Sofia Ribeiro Lopes de Araujo"). Empresa: nome fantasia, senão a razão social em "Título".
 * Com a atuação indefinida, vale o que a própria Receita diz (opção pelo MEI).
 */
export function nomeSugeridoDaReceita(d: DadosCnpj, atuacao: Atuacao | null): string {
  const comoMei = atuacao === 'mei' || (atuacao !== 'empresa' && d.mei);
  // Mesma limpeza do detector do formulário (prefixo de CNPJ do MEI e CPF no fim) e mesma capitalização.
  const razaoLimpa = nomeLimpoEFormatado(d.razaoSocial);
  const fantasiaLimpa = nomeLimpoEFormatado(d.nomeFantasia);
  return comoMei ? razaoLimpa || fantasiaLimpa : fantasiaLimpa || razaoLimpa;
}

/**
 * O que a Receita preenche no formulário. Profissional que recebe por PJ: SÓ a razão social —
 * o nome é o da pessoa e nunca é tocado. Empresa: razão social, nome de exibição e cidade.
 * Sem `trocar`, só preenche o que está vazio (ou o que a própria Receita preencheu antes).
 */
export function patchDaReceita(
  atual: { tipo: TipoFornecedor | null; nome: string; razaoSocial: string; cidade: string },
  d: DadosCnpj,
  opts: { trocar?: boolean; razaoAnterior?: string } = {},
): { nome?: string; razaoSocial?: string; cidade?: string } {
  const patch: { nome?: string; razaoSocial?: string; cidade?: string } = {};
  const razao = d.razaoSocial.replace(/\s+/g, ' ').trim();
  const livre = (v: string) => opts.trocar || !v.trim();
  if (razao && razao !== atual.razaoSocial && (livre(atual.razaoSocial) || atual.razaoSocial === opts.razaoAnterior)) patch.razaoSocial = razao;
  if (atual.tipo === 'empresa') {
    const nome = nomeSugeridoDaReceita(d, 'empresa');
    if (nome && nome !== atual.nome && livre(atual.nome)) patch.nome = nome;
    if (d.cidade && !atual.cidade.trim()) patch.cidade = d.cidade;
  }
  return patch;
}

const cacheDeCnpj = new Map<string, Promise<DadosCnpj | null>>();
const cacheDeCep = new Map<string, Promise<DadosCep | null>>();

/** Esquece os resultados guardados (cada formulário novo começa do zero). */
export function limparCacheDeConsultas(): void {
  cacheDeCnpj.clear();
  cacheDeCep.clear();
}

/**
 * Consulta um CNPJ na BrasilAPI. SÓ consulta 14 dígitos com dígito verificador válido —
 * qualquer outra entrada (inclusive CPF) devolve `null` SEM fazer requisição. Uma consulta por
 * CNPJ por sessão do formulário (o resultado, mesmo vazio, fica em memória).
 */
export function consultarCnpj(entrada?: string | null, opts: OpcoesDeConsulta = {}): Promise<DadosCnpj | null> {
  const d = soDigitos(entrada);
  if (d.length !== 14 || !validarCnpj(d)) return Promise.resolve(null);
  const guardado = cacheDeCnpj.get(d);
  if (guardado) return guardado;
  const p = buscarJson(`https://brasilapi.com.br/api/cnpj/v1/${d}`, opts).then(j => (j ? mapearCnpj(j, d) : null));
  cacheDeCnpj.set(d, p);
  return p;
}

// ───────────────────────── CEP (ViaCEP) ─────────────────────────

export interface DadosCep {
  cep: string;
  /** "São Paulo, SP" */
  cidade: string;
  logradouro: string;
  bairro: string;
}

/** Mapeia a resposta do ViaCEP; `erro: true` (CEP inexistente) e respostas sem cidade viram `null`. */
export function mapearCep(json: unknown, cep = ''): DadosCep | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as Record<string, unknown>;
  if (j.erro === true || j.erro === 'true') return null;
  const cidade = montarCidade(j.localidade, j.uf);
  if (!cidade) return null;
  return { cep, cidade, logradouro: texto(j.logradouro), bairro: texto(j.bairro) };
}

/** Consulta um CEP de 8 dígitos no ViaCEP. Outra entrada devolve `null` sem requisição. O CEP em si não é gravado. */
export function consultarCep(entrada?: string | null, opts: OpcoesDeConsulta = {}): Promise<DadosCep | null> {
  const d = soDigitos(entrada);
  if (d.length !== 8) return Promise.resolve(null);
  const guardado = cacheDeCep.get(d);
  if (guardado) return guardado;
  const p = buscarJson(`https://viacep.com.br/ws/${d}/json/`, opts).then(j => (j ? mapearCep(j, d) : null));
  cacheDeCep.set(d, p);
  return p;
}
