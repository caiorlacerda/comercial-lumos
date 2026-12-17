import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  carregarConciliacoes, carregarItensConciliaveis, erroDeTabelaConciliacao, type LinhaConciliacao,
} from '@/lib/conciliacao';
import { somarReais, type CustoCandidato, type ParcelaCandidata } from '@/lib/conciliacaoCore';

export type EstadoConciliacao = 'desligado' | 'carregando' | 'indisponivel' | 'pronta';

export interface DadosConciliacao {
  estado: EstadoConciliacao;
  conciliacoes: LinhaConciliacao[];
  /** Parcelas (não canceladas) com o que já foi conciliado de cada uma. */
  parcelas: ParcelaCandidata[];
  /** Custos de projeto com o que já foi conciliado de cada um. */
  custos: CustoCandidato[];
  /** Ligações de cada movimentação. */
  porMov: Map<string, LinhaConciliacao[]>;
  recarregar: () => Promise<void>;
}

/**
 * Carrega o que a conciliação precisa (ligações, parcelas e custos). Só consulta quando `habilitado` (admin):
 * para os demais a RLS devolveria vazio e tudo pareceria "sem extrato".
 * Sem a migration (tabela inexistente) o estado é 'indisponivel' e as demais consultas nem rodam.
 */
export function useConciliacaoDados(habilitado: boolean): DadosConciliacao {
  const [estado, setEstado] = useState<EstadoConciliacao>(habilitado ? 'carregando' : 'desligado');
  const [conciliacoes, setConciliacoes] = useState<LinhaConciliacao[]>([]);
  const [parcelasBase, setParcelasBase] = useState<Omit<ParcelaCandidata, 'conciliado'>[]>([]);
  const [custosBase, setCustosBase] = useState<Omit<CustoCandidato, 'conciliado'>[]>([]);
  const versao = useRef(0);

  const carregar = useCallback(async () => {
    const minha = ++versao.current;
    const rc = await carregarConciliacoes();
    if (minha !== versao.current) return;
    if (rc.error || !rc.data) {
      // Tabela inexistente = migration pendente (esperado). Qualquer outro erro também esconde a conciliação, sem quebrar a tela.
      if (!erroDeTabelaConciliacao(rc.error)) console.warn('Conciliação indisponível:', rc.error?.message);
      setConciliacoes([]);
      setEstado('indisponivel');
      return;
    }
    const itens = await carregarItensConciliaveis();
    if (minha !== versao.current) return;
    if (itens.error) {
      console.warn('Conciliação indisponível (itens):', itens.error.message);
      setEstado('indisponivel');
      return;
    }
    setConciliacoes(rc.data);
    setParcelasBase(itens.parcelas);
    setCustosBase(itens.custos);
    setEstado('pronta');
  }, []);

  useEffect(() => {
    if (!habilitado) { versao.current++; setEstado('desligado'); return; }
    setEstado(e => (e === 'pronta' ? e : 'carregando'));
    carregar();
  }, [habilitado, carregar]);

  const porMov = useMemo(() => {
    const m = new Map<string, LinhaConciliacao[]>();
    for (const c of conciliacoes) {
      const l = m.get(c.bank_transaction_id);
      if (l) l.push(c); else m.set(c.bank_transaction_id, [c]);
    }
    return m;
  }, [conciliacoes]);

  const parcelas = useMemo<ParcelaCandidata[]>(() => {
    const soma = new Map<string, number[]>();
    for (const c of conciliacoes) if (c.receivable_id) soma.set(c.receivable_id, [...(soma.get(c.receivable_id) ?? []), c.valor]);
    return parcelasBase.map(p => ({ ...p, conciliado: somarReais(soma.get(p.id) ?? []) }));
  }, [parcelasBase, conciliacoes]);

  const custos = useMemo<CustoCandidato[]>(() => {
    const soma = new Map<string, number[]>();
    for (const c of conciliacoes) if (c.project_cost_id) soma.set(c.project_cost_id, [...(soma.get(c.project_cost_id) ?? []), c.valor]);
    return custosBase.map(c => ({ ...c, conciliado: somarReais(soma.get(c.id) ?? []) }));
  }, [custosBase, conciliacoes]);

  return { estado, conciliacoes, parcelas, custos, porMov, recarregar: carregar };
}
