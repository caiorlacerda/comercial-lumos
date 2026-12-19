/**
 * QUEM ACESSOU O LINK DE REVISÃO DO CLIENTE (só administração). Regras PURAS (sem imports, para o teste rodar no Node).
 *
 * Cada vez que alguém abre o link e informa o nome, o banco grava UM registro de acesso (review_viewers). Os nomes são
 * digitados pelo visitante: repetem ("Ana", "ana"), incluem gente da equipe e testes, e quem sai antes de informar o
 * nome não é registrado. Por isso a tela mostra os dois números, rotulados: registros de acesso e nomes distintos.
 */

/** Uma linha de public.revisao_acessos_do_projeto(). `grupo_id` é a chave do vídeo (grupo de versões) no painel de Entregas. */
export interface LinhaDeAcesso {
  grupo_id: string;
  viewer_id: string;
  nome: string;
  /** E-mail informado ao se identificar (minúsculas). Ausente/nulo nos acessos de antes do campo existir ou se a função ainda não devolve a coluna. */
  email?: string | null;
  primeiro_acesso: string | null;
  ultimo_acesso: string | null;
}

/** E-mail para exibir: sem espaços e em minúsculas; vazio vira null (acesso antigo, nada para mostrar). */
export const emailParaExibir = (email: string | null | undefined): string | null => {
  const e = String(email ?? '').trim().toLowerCase();
  return e === '' ? null : e;
};

/** Nome para comparar: sem espaço sobrando, sem diferença de maiúscula e sem acento. */
export const nomeParaComparar = (nome: string | null | undefined): string =>
  String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

export function agruparPorVideo(linhas: LinhaDeAcesso[]): Record<string, LinhaDeAcesso[]> {
  const mapa: Record<string, LinhaDeAcesso[]> = {};
  for (const l of linhas) (mapa[l.grupo_id] ||= []).push(l);
  return mapa;
}

export interface ResumoDosAcessos {
  /** Quantos registros de acesso (cada identificação por nome). */
  registros: number;
  /** Quantos nomes diferentes (ignorando maiúscula, acento e espaços). */
  nomesDistintos: number;
  /** Do mais recente para o mais antigo. */
  lista: { id: string; nome: string; email: string | null; quando: string | null }[];
}

export function resumirAcessos(linhas: LinhaDeAcesso[] | null | undefined): ResumoDosAcessos {
  const itens = (linhas ?? []).map(l => ({ id: l.viewer_id, nome: String(l.nome ?? '').trim() || '(sem nome)', email: emailParaExibir(l.email), quando: l.primeiro_acesso ?? l.ultimo_acesso ?? null }));
  itens.sort((a, b) => (b.quando ? Date.parse(b.quando) : 0) - (a.quando ? Date.parse(a.quando) : 0));
  return {
    registros: itens.length,
    nomesDistintos: new Set(itens.map(i => nomeParaComparar(i.nome))).size,
    lista: itens,
  };
}

/** "17/12/2026 14:05", sempre no horário de Brasília, em qualquer fuso do aparelho. */
export function horarioDeBrasilia(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return 'horário não registrado';
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** Texto da dica e do diálogo: deixa claro que o número é de registros de acesso, não de pessoas. */
export const dicaDosAcessos = (r: ResumoDosAcessos): string =>
  `${r.registros} ${r.registros === 1 ? 'registro de acesso' : 'registros de acesso'} · ${r.nomesDistintos} ${r.nomesDistintos === 1 ? 'nome distinto' : 'nomes distintos'}`;
