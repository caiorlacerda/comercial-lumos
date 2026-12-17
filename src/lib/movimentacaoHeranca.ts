// Herança de Categoria e ICP do projeto para a movimentação (mesma regra do trigger
// fn_bank_tx_herda_do_projeto, para dar feedback imediato e funcionar antes da migration).
import type { Icp } from '@/lib/icp';

export interface DadosDoProjeto {
  categoria?: 'Filme' | 'Live' | 'Digital';
  icp?: Icp;
}

const CATEGORIAS_DE_PROJETO = ['Filme', 'Live', 'Digital'];
const ICPS = ['icp_1', 'icp_2'];

interface LinhaProjetoFinanceiro {
  project_id: string | null;
  icp: string | null;
  created_at?: string | null;
  categoria?: { nome: string } | { nome: string }[] | null;
}

// Uma entrada por projeto: vale a linha mais antiga de projetos_financeiro (igual ao trigger: ORDER BY created_at LIMIT 1).
export function montarMapaDeProjetos(linhas: LinhaProjetoFinanceiro[] | null | undefined): Map<string, DadosDoProjeto> {
  const ordenadas = [...(linhas ?? [])].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  const mapa = new Map<string, DadosDoProjeto>();
  for (const l of ordenadas) {
    if (!l.project_id || mapa.has(l.project_id)) continue;
    const nome = Array.isArray(l.categoria) ? l.categoria[0]?.nome : l.categoria?.nome;
    const dados: DadosDoProjeto = {};
    if (nome && CATEGORIAS_DE_PROJETO.includes(nome)) dados.categoria = nome as DadosDoProjeto['categoria'];
    if (l.icp && ICPS.includes(l.icp)) dados.icp = l.icp as Icp;
    mapa.set(l.project_id, dados);
  }
  return mapa;
}

export interface PatchDeVinculo {
  patch: Record<string, unknown>;
  // true quando o projeto não trouxe categoria e/ou ICP (e nada foi sobrescrito): avisar a pessoa.
  avisar: boolean;
}

// Monta o que gravar ao vincular (ou desvincular) um projeto.
//  - desvincular (null): só limpa project_id, categoria e ICP ficam como estão;
//  - vincular: project_id + categoria e ICP do projeto, SÓ o que o projeto tem (nunca apaga o que já estava);
//    ICP só entra se a coluna existe (icpDisponivel).
export function patchDeVinculo(
  projectId: string | null,
  mapa: Map<string, DadosDoProjeto>,
  icpDisponivel: boolean,
): PatchDeVinculo {
  if (!projectId) return { patch: { project_id: null }, avisar: false };
  const info = mapa.get(projectId);
  const patch: Record<string, unknown> = { project_id: projectId };
  if (info?.categoria) patch.categoria = info.categoria;
  if (icpDisponivel && info?.icp) patch.icp = info.icp;
  const faltaCategoria = !info?.categoria;
  const faltaIcp = icpDisponivel && !info?.icp;
  return { patch, avisar: faltaCategoria || faltaIcp };
}

// Erro de "coluna não existe" do Postgres/PostgREST citando icp (migration 2026121600 ainda não aplicada).
export function erroDeColunaIcp(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  return (err.code === '42703' || msg.includes('column')) && msg.includes('icp');
}
