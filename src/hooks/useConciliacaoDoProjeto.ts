import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { paginarTudo, type RespostaPagina } from '@/lib/movimentacoesConsultaCore';
import { carregarUltimoExtrato, erroDeTabelaConciliacao } from '@/lib/conciliacao';
import {
  dataLocal, resumoDoProjeto, situacaoDoItem, somarReais, type ItemDoProjeto, type ResumoDoProjeto, type SituacaoItem,
} from '@/lib/conciliacaoCore';
import { hojeLocalISO } from '@/lib/dataSemHora';

export interface MovLigada {
  id: string; // da ligação (conciliacoes.id)
  valor: number;
  mov: { id: string; data: string; identificacao: string | null; valor: number } | null;
}

export interface ItemConciliacaoProjeto {
  id: string;
  rotulo: string;
  quitado: boolean;
  valor: number;
  data: string | null;
  conciliado: number;
  situacao: SituacaoItem;
  ligacoes: MovLigada[];
}

export interface ConciliacaoDoProjeto {
  estado: 'desligado' | 'carregando' | 'indisponivel' | 'pronta';
  resumo: ResumoDoProjeto | null;
  parcelas: ItemConciliacaoProjeto[];
  /** Por id do custo (só os que têm algo a mostrar). */
  custos: Map<string, ItemConciliacaoProjeto>;
}

interface CustoDaPagina {
  id: string; description?: string | null; amount: number | string; status?: string | null; paid_at?: string | null; cost_date?: string | null;
}

const VAZIO: ConciliacaoDoProjeto = { estado: 'desligado', resumo: null, parcelas: [], custos: new Map() };

const CAMPOS_LIGACAO = 'id, valor, mov:bank_transactions(id, data, identificacao, valor)';

/**
 * A conciliação de UM projeto (detalhe). Só consulta quando `habilitado` (admin): para os demais a RLS devolveria vazio
 * e tudo pareceria "sem extrato". Sem a migration, estado 'indisponivel' (e nada de conciliação aparece).
 * Os custos vêm da própria página (já carregados); aqui entram parcelas, ligações, movimentações vinculadas e o último extrato.
 */
export function useConciliacaoDoProjeto(projectId: string | undefined, habilitado: boolean, custosDaPagina: CustoDaPagina[]): ConciliacaoDoProjeto {
  const [bruto, setBruto] = useState<{
    parcelas: any[]; custosLig: Record<string, MovLigada[]>; entradas: number; saidas: number; ultimoExtrato: string | null;
  } | null>(null);
  const [estado, setEstado] = useState<ConciliacaoDoProjeto['estado']>(habilitado ? 'carregando' : 'desligado');

  // Recarrega quando os custos da página mudam (pagou/desfez/editou).
  const chaveCustos = custosDaPagina.map(c => `${c.id}:${c.status ?? ''}:${c.paid_at ?? ''}:${c.amount}`).join('|');

  useEffect(() => {
    if (!habilitado || !projectId) { setEstado('desligado'); setBruto(null); return; }
    let vivo = true;
    (async () => {
      const [pr, cu, mv, ultimo] = await Promise.all([
        supabase.from('receivables')
          .select(`id, description, status, total_amount, received_amount, due_date, received_at, parcela_numero, parcela_total, conciliacoes(${CAMPOS_LIGACAO})`)
          .eq('project_id', projectId).neq('status', 'cancelado').order('due_date', { ascending: true }),
        supabase.from('project_costs').select(`id, conciliacoes(${CAMPOS_LIGACAO})`).eq('project_id', projectId),
        paginarTudo<{ tipo: string; valor: number | string }>((de, ate) =>
          supabase.from('bank_transactions').select('tipo, valor').eq('project_id', projectId).order('id', { ascending: true })
            .range(de, ate) as unknown as PromiseLike<RespostaPagina<{ tipo: string; valor: number | string }>>),
        carregarUltimoExtrato(),
      ]);
      if (!vivo) return;
      const erro = pr.error || cu.error;
      if (erro || mv.error) {
        if (!erroDeTabelaConciliacao(erro)) console.warn('Conciliação do projeto indisponível:', (erro || mv.error)?.message);
        setBruto(null);
        setEstado('indisponivel');
        return;
      }
      const movs = mv.data || [];
      const custosLig: Record<string, MovLigada[]> = {};
      for (const c of (cu.data || []) as any[]) custosLig[c.id] = (c.conciliacoes || []).map((l: any) => ({ ...l, valor: Number(l.valor) }));
      setBruto({
        parcelas: pr.data || [],
        custosLig,
        entradas: somarReais(movs.filter(m => m.tipo === 'credito').map(m => Math.abs(Number(m.valor)))),
        saidas: somarReais(movs.filter(m => m.tipo === 'debito').map(m => Math.abs(Number(m.valor)))),
        ultimoExtrato: ultimo,
      });
      setEstado('pronta');
    })();
    return () => { vivo = false; };
  }, [projectId, habilitado, chaveCustos]);

  return useMemo<ConciliacaoDoProjeto>(() => {
    if (!habilitado) return VAZIO;
    if (estado !== 'pronta' || !bruto) return { ...VAZIO, estado };
    const ctx = { ultimoExtrato: bruto.ultimoExtrato, hoje: hojeLocalISO() };

    const montar = (id: string, rotulo: string, quitado: boolean, valor: number, data: string | null, ligacoes: MovLigada[]): ItemConciliacaoProjeto => {
      const conciliado = somarReais(ligacoes.map(l => l.valor));
      return { id, rotulo, quitado, valor, data, conciliado, ligacoes, situacao: situacaoDoItem({ quitado, valor, data }, conciliado, ctx) };
    };

    const parcelas = bruto.parcelas.map(p => {
      const quitado = p.status === 'recebido';
      const rec = Number(p.received_amount) || 0;
      const valor = quitado && rec > 0 ? rec : Number(p.total_amount) || 0;
      const rotulo = p.parcela_numero && p.parcela_total ? `Parcela ${p.parcela_numero}/${p.parcela_total}` : (p.description || 'Parcela');
      const data = quitado ? (dataLocal(p.received_at) ?? dataLocal(p.due_date)) : dataLocal(p.due_date);
      return montar(p.id, rotulo, quitado, valor, data, (p.conciliacoes || []).map((l: any) => ({ ...l, valor: Number(l.valor) })));
    });

    const custos = new Map<string, ItemConciliacaoProjeto>();
    for (const c of custosDaPagina) {
      const quitado = c.status === 'pago' || !!c.paid_at;
      const data = dataLocal(c.paid_at) ?? dataLocal(c.cost_date);
      custos.set(c.id, montar(c.id, c.description || 'Custo', quitado, Number(c.amount) || 0, data, bruto.custosLig[c.id] ?? []));
    }

    const paraResumo = (i: ItemConciliacaoProjeto): ItemDoProjeto =>
      ({ id: i.id, quitado: i.quitado, valor: i.valor, data: i.data, conciliado: i.conciliado });
    const resumo = resumoDoProjeto({
      parcelas: parcelas.map(paraResumo),
      custos: [...custos.values()].map(paraResumo),
      entradasVinculadas: bruto.entradas,
      saidasVinculadas: bruto.saidas,
      ultimoExtrato: ctx.ultimoExtrato,
      hoje: ctx.hoje,
    });
    return { estado, resumo, parcelas, custos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [habilitado, estado, bruto, chaveCustos]);
}
