import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { paginarTudo, type RespostaPagina } from '@/lib/movimentacoesConsultaCore';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { erroDeColunaCategoriaDespesa, erroDeEstruturaAusente } from '@/lib/categoriaDespesa';
import { escolherSaldoMaisRecente } from '@/lib/saldoExtratoCore';
import {
  dataDoSaldo, hojeEmSaoPaulo,
  type ContaAPagar, type CustoFixo, type FechamentoSalvo, type FontesDeCliente, type ImportComSaldos,
  type MovCaixa, type ProjetoFinanceiro, type Recebivel,
} from '@/lib/caixaFinanceiro';

export interface DadosDeCaixa {
  hoje: string;
  /** false = migration 2026123000 pendente. */
  temCategoria: boolean;
  /** false = migration 2026123002 pendente. */
  temFechamentos: boolean;
  movs: MovCaixa[];
  imports: ImportComSaldos[];
  saldo: { valor: number; ate: string } | null;
  recebiveis: Recebivel[];
  contas: ContaAPagar[];
  custosFixos: CustoFixo[];
  projetos: ProjetoFinanceiro[];
  fontes: FontesDeCliente;
  fechamentos: FechamentoSalvo[];
}

export type EstadoDoCaixa =
  | { estado: 'carregando' }
  | { estado: 'erro' }
  | { estado: 'pronto'; dados: DadosDeCaixa };

// Todas as linhas de uma tabela (o PostgREST corta em 1000 por requisição).
function todas<T>(tabela: string, campos: string): Promise<RespostaPagina<T>> {
  return paginarTudo<T>((de, ate) => supabase.from(tabela).select(campos).order('id', { ascending: true })
    .range(de, ate) as unknown as PromiseLike<RespostaPagina<T>>);
}

async function carregar(): Promise<DadosDeCaixa> {
  const campos = 'id, data, valor, identificacao, descricao, project_id, origem';
  let temCategoria = true;
  let movs = await todas<MovCaixa>('bank_transactions', `${campos}, categoria_despesa`);
  if (movs.error && erroDeColunaCategoriaDespesa(movs.error)) {
    temCategoria = false;
    movs = await todas<MovCaixa>('bank_transactions', campos);
  }

  const [imports, recebiveis, contas, custosFixos, projetosFin, clientes, projetos, conciliacoes, fechamentos] = await Promise.all([
    todas<ImportComSaldos>('bank_imports', 'id, saldo_inicial, saldo_final, periodo, created_at'),
    todas<Recebivel & { client_id: string | null }>('receivables', 'id, project_id, client_id, description, total_amount, received_amount, due_date, status, received_at'),
    todas<ContaAPagar>('payables', 'id, amount, due_date, status, fixed_cost_id, competencia'),
    todas<CustoFixo>('fixed_costs', 'id, name, amount, category, due_day, is_active'),
    todas<Omit<ProjetoFinanceiro, 'nome'> & { project: { name: string } | null }>('projetos_financeiro', 'id, project_id, status_titulo, data_recebimento_negociada, data_recebido, cancelado_em, project:projects(name)'),
    todas<{ id: string; name: string }>('clients', 'id, name'),
    todas<{ id: string; client_id: string | null }>('projects', 'id, client_id'),
    todas<{ bank_transaction_id: string; receivable_id: string | null; valor: number }>('conciliacoes', 'id, bank_transaction_id, receivable_id, valor'),
    todas<FechamentoSalvo>('fechamentos_mensais', 'id, mes, saldo_inicial, saldo_final, entradas, saidas, status, observacao, fechado_em'),
  ]);

  // Sem a conciliação ou o fechamento (migration pendente) a tela segue; qualquer outro erro não vira número errado.
  const obrigatorios = [movs, imports, recebiveis, contas, custosFixos, projetosFin, clientes, projetos];
  const falha = obrigatorios.find(r => r.error)?.error
    ?? [conciliacoes, fechamentos].find(r => r.error && !erroDeEstruturaAusente(r.error))?.error;
  if (falha) throw new Error(falha.message || 'Erro ao carregar o caixa.');

  const hoje = hojeEmSaoPaulo();
  const clienteDaParcela = new Map((recebiveis.data ?? []).map(r => [r.id as string, r.client_id]));
  const porMov = new Map<string, { clientId: string | null; valor: number }[]>();
  for (const c of conciliacoes.data ?? []) {
    if (!c.receivable_id) continue;
    if (!porMov.has(c.bank_transaction_id)) porMov.set(c.bank_transaction_id, []);
    porMov.get(c.bank_transaction_id)!.push({ clientId: clienteDaParcela.get(c.receivable_id) ?? null, valor: c.valor });
  }

  const listaImports = imports.data ?? [];
  const saldo = escolherSaldoMaisRecente(listaImports);

  return {
    hoje,
    temCategoria,
    temFechamentos: !fechamentos.error,
    movs: (movs.data ?? []).map(m => ({ ...m, categoria_despesa: m.categoria_despesa ?? null })),
    imports: listaImports,
    saldo: saldo ? { valor: saldo.valor, ate: dataDoSaldo(saldo.quando, hoje) } : null,
    recebiveis: recebiveis.data ?? [],
    contas: contas.data ?? [],
    custosFixos: custosFixos.data ?? [],
    projetos: (projetosFin.data ?? []).map(p => ({ ...p, nome: p.project?.name || 'Projeto sem nome' })),
    fontes: {
      clienteDoProjeto: new Map((projetos.data ?? []).filter(p => p.client_id).map(p => [p.id, p.client_id as string])),
      nomeDoCliente: new Map((clientes.data ?? []).map(c => [c.id, c.name])),
      conciliacoes: porMov,
    },
    fechamentos: fechamentos.data ?? [],
  };
}

/** Dados dos blocos de caixa. `ativo` = há bloco de caixa na tela e a pessoa pode ler o extrato. */
export function useCaixaFinanceiro(ativo: boolean) {
  const [resultado, setResultado] = useState<EstadoDoCaixa>({ estado: 'carregando' });

  const recarregar = useCallback(async () => {
    try {
      const dados = await carregar();
      setResultado({ estado: 'pronto', dados });
    } catch (error) {
      console.error('Erro ao carregar o caixa:', error);
      setResultado({ estado: 'erro' });
    }
  }, []);

  useEffect(() => { if (ativo) recarregar(); }, [ativo, recarregar]);
  useRealtimeRefetch(['bank_transactions', 'receivables', 'payables'], recarregar, { enabled: ativo, debounceMs: 1500 });

  return { caixa: resultado, recarregar };
}
