import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ExternalLink, Link2, Loader2, Undo2, X } from 'lucide-react';
import { clsx } from 'clsx';
import { BottomSheet } from '@/components/ui/BottomSheet';
import Select from '@/components/ui/Select';
import StatusChip from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { useToast } from '@/context/ToastContext';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { DadosConciliacao } from '@/hooks/useConciliacaoDados';
import { dataBR } from '@/lib/dataSemHora';
import {
  criarConciliacoes, desfazerConciliacao, mensagemDeErroConciliacao,
} from '@/lib/conciliacao';
import {
  datasDoItem, emCentavos, emReais, itemQuitado, restanteDaMov, saldoDoItem, somarReais, sugerirConciliacoes,
  valorDoItem, type ItemConciliavel, type Sugestao,
} from '@/lib/conciliacaoCore';

export interface MovDoDrawer {
  id: string;
  data: string;
  tipo: 'credito' | 'debito';
  valor: number;
  identificacao: string | null;
  descricao: string;
  project_id: string | null;
  projeto?: { name: string } | null;
}

interface Props {
  mov: MovDoDrawer | null;
  dados: DadosConciliacao;
  projetos: { id: string; name: string }[];
  profileId: string | null;
  onClose: () => void;
  /** Liga a movimentação ao projeto (leva categoria/ICP que o projeto tem; nunca apaga). Devolve false se falhou. */
  onVincular: (movId: string, projectId: string) => Promise<boolean>;
  /** Depois de conciliar ou desfazer: a tela recarrega as ligações e a lista. */
  onMudou: () => void;
}

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const paraTexto = (reais: number) => reais.toFixed(2).replace('.', ',');
const lerValor = (t: string): number => {
  const n = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

function rotuloDoItem(item: ItemConciliavel): { titulo: string; sub: string } {
  if (item.kind === 'parcela') {
    const parc = item.parcela_numero && item.parcela_total ? `Parcela ${item.parcela_numero}/${item.parcela_total}` : (item.descricao || 'Parcela');
    return { titulo: parc, sub: item.cliente || 'Cliente não informado' };
  }
  return { titulo: item.description || 'Custo', sub: item.fornecedor || item.supplier || 'Fornecedor não informado' };
}

function dataDoItemTexto(item: ItemConciliavel): string {
  const d = datasDoItem(item)[0];
  return d ? dataBR(d) : '—';
}

function AbrirNoProjeto({ projectId }: { projectId: string | null }) {
  if (!projectId) return null;
  return (
    <Link to={`/financeiro/custos-projeto/${projectId}`} className="inline-flex items-center gap-1 text-[11px] font-bold text-lumos-yellow hover:underline">
      Abrir no projeto <ExternalLink className="w-3 h-3" />
    </Link>
  );
}

function AvisoEmAberto({ item }: { item: ItemConciliavel }) {
  if (itemQuitado(item)) return null;
  return (
    <p className="text-[11px] text-warn-fg flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span>{item.kind === 'parcela' ? 'Ainda em aberto em Projetos' : 'Ainda pendente em Projetos'}: marque como {item.kind === 'parcela' ? 'recebido' : 'pago'} lá.</span>
      <AbrirNoProjeto projectId={item.project_id} />
    </p>
  );
}

function CorpoConciliacao({ mov, dados, projetos, profileId, onVincular, onMudou }: Omit<Props, 'onClose' | 'mov'> & { mov: MovDoDrawer }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [ocupado, setOcupado] = useState(false);
  const [vincular, setVincular] = useState(false); // desmarcado por padrão: ninguém é ligado a projeto sem querer
  const [projetoManual, setProjetoManual] = useState(mov.project_id || '');
  const [marcados, setMarcados] = useState<Record<string, string>>({}); // id do item → valor digitado

  const credito = mov.tipo === 'credito';
  const ligacoes = dados.porMov.get(mov.id) ?? [];
  const total = Math.abs(mov.valor);
  const restante = restanteDaMov(mov, ligacoes.map(l => l.valor));
  const itensDoTipo: ItemConciliavel[] = credito ? dados.parcelas : dados.custos;

  const sugestoes: Sugestao[] = useMemo(
    () => restante > 0
      ? sugerirConciliacoes({ ...mov, valor: credito ? restante : -restante }, itensDoTipo)
      : [],
    [mov, restante, credito, itensDoTipo],
  );

  const itensDoProjeto = useMemo(() => {
    if (!projetoManual) return [];
    return itensDoTipo
      .filter(i => i.project_id === projetoManual)
      .sort((a, b) => (datasDoItem(a)[0] ?? '').localeCompare(datasDoItem(b)[0] ?? ''));
  }, [itensDoTipo, projetoManual]);

  const atribuido = somarReais(Object.values(marcados).map(lerValor));
  const sobra = emReais(emCentavos(restante) - emCentavos(atribuido));
  const passaDaMov = emCentavos(atribuido) > emCentavos(restante) + 1;
  const algumInvalido = Object.entries(marcados).some(([id, t]) => {
    const item = itensDoTipo.find(i => i.id === id);
    const v = emCentavos(lerValor(t));
    return !item || v <= 0 || v > saldoDoItem(item) + 1;
  });
  const podeConciliar = Object.keys(marcados).length > 0 && !passaDaMov && !algumInvalido && !ocupado;

  const alternar = (item: ItemConciliavel) => setMarcados(prev => {
    if (prev[item.id] !== undefined) {
      const { [item.id]: _tira, ...resto } = prev;
      return resto;
    }
    const livre = emCentavos(restante) - prev_soma(prev);
    const sugerido = Math.max(0, Math.min(saldoDoItem(item), livre));
    return { ...prev, [item.id]: paraTexto(emReais(sugerido)) };
  });
  const prev_soma = (m: Record<string, string>) => Object.values(m).reduce((s, t) => s + emCentavos(lerValor(t)), 0);

  const executar = async (linhas: { item: ItemConciliavel; valor: number }[], origem: 'manual' | 'sugestao') => {
    if (ocupado || linhas.length === 0) return;
    setOcupado(true);
    const { error } = await criarConciliacoes(linhas.map(l => ({
      bank_transaction_id: mov.id,
      receivable_id: l.item.kind === 'parcela' ? l.item.id : null,
      project_cost_id: l.item.kind === 'custo' ? l.item.id : null,
      valor: l.valor,
      origem,
    })), profileId);
    if (error) {
      setOcupado(false);
      toast.error(mensagemDeErroConciliacao(error));
      return;
    }
    // Só depois de ligar (e se a pessoa marcou a caixa): vincula a movimentação ao projeto do item.
    const projetoDoItem = linhas[0].item.project_id;
    if (vincular && !mov.project_id && projetoDoItem) {
      const ok = await onVincular(mov.id, projetoDoItem);
      if (!ok) toast.warning('Conciliei, mas não consegui vincular a movimentação ao projeto.');
    }
    setMarcados({});
    setVincular(false);
    setOcupado(false);
    toast.success(linhas.length === 1 ? 'Conciliado ✓' : `${linhas.length} itens conciliados ✓`);
    onMudou();
  };

  const desfazer = async (id: string, rotulo: string) => {
    if (ocupado) return;
    const ok = await confirm({
      title: 'Desfazer conciliação',
      message: `Desfazer a ligação com "${rotulo}"? Nada muda em Projetos nem no extrato: só some o vínculo entre eles.`,
      confirmLabel: 'Desfazer',
    });
    if (!ok) return;
    setOcupado(true);
    const { error } = await desfazerConciliacao(id);
    setOcupado(false);
    if (error) { toast.error(mensagemDeErroConciliacao(error)); return; }
    toast.success('Ligação desfeita ✓');
    onMudou();
  };

  const nomeProjetoManual = projetos.find(p => p.id === projetoManual)?.name;

  return (
    <div className="space-y-5">
      {/* Resumo da movimentação */}
      <div className="rounded-lumos border border-lumos-border p-3 space-y-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-lumos-text-primary truncate">{mov.identificacao || mov.descricao}</p>
            <p className="text-[11px] text-lumos-text-secondary">
              {dataBR(mov.data)} · {credito ? 'Entrada' : 'Saída'} · {mov.projeto?.name ?? 'sem projeto'}
            </p>
          </div>
          <span className={clsx('text-base font-black tabular-nums flex-shrink-0', credito ? 'text-ok-fg' : 'text-danger-fg')}>
            {brl(mov.valor)}
          </span>
        </div>
        <p className="text-[11px] text-lumos-text-secondary">
          Conciliado {brl(somarReais(ligacoes.map(l => l.valor)))} de {brl(total)} · falta {brl(restante)}
        </p>
      </div>

      {/* Vincular ao projeto (só quando a movimentação ainda não tem projeto) */}
      {!mov.project_id && (
        <label className="flex items-start gap-2 text-[12px] text-lumos-text-secondary cursor-pointer">
          <input type="checkbox" checked={vincular} onChange={e => setVincular(e.target.checked)} className="accent-lumos-yellow mt-0.5" />
          <span>
            <b className="text-lumos-text-primary">Vincular esta movimentação ao projeto do item escolhido.</b>{' '}
            Leva a categoria e o ICP do projeto (só o que ele tem; nada é apagado). Deixe desmarcado para só conciliar.
          </span>
        </label>
      )}

      {/* Sugestões */}
      <section className="space-y-2">
        <h4 className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Sugestões</h4>
        {restante <= 0 ? (
          <p className="text-xs text-lumos-text-secondary">Esta movimentação já está conciliada por inteiro.</p>
        ) : sugestoes.length === 0 ? (
          <p className="text-xs text-lumos-text-secondary">Nenhuma sugestão com valor e data parecidos. Use a busca manual abaixo.</p>
        ) : sugestoes.map(s => {
          const r = rotuloDoItem(s.item);
          const valor = emReais(Math.min(emCentavos(s.saldo), emCentavos(restante)));
          return (
            <div key={s.item.id} className="rounded-lumos border border-lumos-border p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-lumos-text-primary truncate">{s.item.projeto || 'Sem projeto'}</p>
                  <p className="text-[11px] text-lumos-text-secondary truncate">{r.titulo} · {r.sub}</p>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-black tabular-nums text-lumos-text-primary">{brl(s.saldo)}</p>
                  <p className="text-[10px] text-lumos-text-secondary">{dataDoItemTexto(s.item)}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusChip tone={s.faixa === 'alta' ? 'ok' : 'info'}>{s.faixa === 'alta' ? 'Alta' : 'Média'}</StatusChip>
                {s.motivos.map(m => <span key={m} className="text-[10px] text-lumos-text-secondary border border-lumos-border rounded-full px-2 py-0.5">{m}</span>)}
              </div>
              <AvisoEmAberto item={s.item} />
              <button onClick={() => executar([{ item: s.item, valor }], 'sugestao')} disabled={ocupado}
                className="btn-primary h-9 px-4 text-xs w-full sm:w-auto disabled:opacity-60 flex items-center justify-center gap-2">
                {ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} Conciliar {brl(valor)}
              </button>
            </div>
          );
        })}
      </section>

      {/* Busca manual */}
      <section className="space-y-2">
        <h4 className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Buscar manualmente</h4>
        {mov.project_id ? (
          <p className="text-[11px] text-lumos-text-secondary">Movimentação ligada ao projeto {mov.projeto?.name ?? ''}: só os itens dele.</p>
        ) : (
          <Select value={projetoManual} onChange={v => { setProjetoManual(v); setMarcados({}); }} searchable searchPlaceholder="Buscar projeto…"
            className="input-lumos h-10 w-full text-sm" placeholder="Escolha o projeto"
            options={projetos.map(p => ({ value: p.id, label: p.name }))} />
        )}
        {projetoManual && itensDoProjeto.length === 0 && (
          <p className="text-xs text-lumos-text-secondary">
            {credito ? 'Este projeto não tem parcelas a receber.' : 'Este projeto não tem custos.'}
          </p>
        )}
        {itensDoProjeto.map(item => {
          const r = rotuloDoItem(item);
          const saldo = emReais(saldoDoItem(item));
          const marcado = marcados[item.id] !== undefined;
          const invalido = marcado && (emCentavos(lerValor(marcados[item.id])) <= 0 || emCentavos(lerValor(marcados[item.id])) > saldoDoItem(item) + 1);
          return (
            <div key={item.id} className={clsx('rounded-lumos border p-3 space-y-1', marcado ? 'border-lumos-yellow/50' : 'border-lumos-border', saldo <= 0 && 'opacity-60')}>
              <label className={clsx('flex items-start gap-2', saldo > 0 && 'cursor-pointer')}>
                <input type="checkbox" checked={marcado} disabled={saldo <= 0 || ocupado} onChange={() => alternar(item)}
                  className="accent-lumos-yellow mt-0.5" aria-label={`Selecionar ${r.titulo}`} />
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-bold text-lumos-text-primary truncate">{r.titulo}</span>
                  <span className="block text-[11px] text-lumos-text-secondary truncate">{r.sub} · {dataDoItemTexto(item)}</span>
                </span>
                <span className="text-right flex-shrink-0">
                  <span className="block text-xs font-black tabular-nums text-lumos-text-primary">{brl(valorDoItem(item))}</span>
                  <span className="block text-[10px] text-lumos-text-secondary">{saldo > 0 ? `saldo ${brl(saldo)}` : 'já conciliado'}</span>
                </span>
              </label>
              {marcado && (
                <div className="flex items-center gap-2 pl-6">
                  <span className="text-[11px] text-lumos-text-secondary">Valor desta ligação</span>
                  <input value={marcados[item.id]} inputMode="decimal" onChange={e => setMarcados(m => ({ ...m, [item.id]: e.target.value }))}
                    className={clsx('input-lumos h-8 w-28 text-xs text-right', invalido && 'border-danger')} aria-label="Valor desta ligação" />
                  {invalido && <span className="text-[11px] text-danger-fg">máx. {brl(saldo)}</span>}
                </div>
              )}
              <div className="pl-6"><AvisoEmAberto item={item} /></div>
            </div>
          );
        })}
        {Object.keys(marcados).length > 0 && (
          <div className="rounded-lumos bg-lumos-text-secondary/5 p-3 space-y-2">
            <p className="text-xs text-lumos-text-primary">
              Atribuído {brl(atribuido)} de {brl(restante)} da movimentação ·{' '}
              <span className={clsx('font-bold', passaDaMov ? 'text-danger-fg' : 'text-lumos-text-secondary')}>
                {passaDaMov ? `passa ${brl(Math.abs(sobra))}` : `restam ${brl(sobra)}`}
              </span>
            </p>
            {nomeProjetoManual && vincular && !mov.project_id && (
              <p className="text-[11px] text-lumos-text-secondary">A movimentação será vinculada a {nomeProjetoManual}.</p>
            )}
            <button disabled={!podeConciliar}
              onClick={() => executar(Object.entries(marcados).map(([id, t]) => ({
                item: itensDoTipo.find(i => i.id === id)!, valor: lerValor(t),
              })), 'manual')}
              className="btn-primary h-9 px-4 text-xs w-full sm:w-auto disabled:opacity-60 flex items-center justify-center gap-2">
              {ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              Conciliar {Object.keys(marcados).length} {Object.keys(marcados).length === 1 ? 'item' : 'itens'}
            </button>
          </div>
        )}
      </section>

      {/* Já conciliada com */}
      {ligacoes.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Já conciliada com</h4>
          {ligacoes.map(l => {
            const item = itensDoTipo.find(i => i.id === (l.receivable_id ?? l.project_cost_id));
            const r = item ? rotuloDoItem(item) : { titulo: 'Item não encontrado', sub: '' };
            return (
              <div key={l.id} className="rounded-lumos border border-lumos-border p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-lumos-text-primary truncate">{item?.projeto || 'Sem projeto'} · {r.titulo}</p>
                  <p className="text-[11px] text-lumos-text-secondary truncate">{r.sub} · {l.origem === 'sugestao' ? 'por sugestão' : 'manual'}</p>
                  {item && <AvisoEmAberto item={item} />}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="text-xs font-black tabular-nums">{brl(l.valor)}</span>
                  <button onClick={() => desfazer(l.id, `${item?.projeto || 'item'} · ${r.titulo}`)} disabled={ocupado}
                    className="h-8 px-2.5 rounded-lumos border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-danger-fg hover:border-danger/40 flex items-center gap-1 disabled:opacity-60">
                    <Undo2 className="w-3 h-3" /> Desfazer
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
      {dialog}
    </div>
  );
}

/** "Conciliar movimentação": painel lateral no desktop, bottom sheet no celular. */
export default function ConciliacaoDrawer(props: Props) {
  const { mov, onClose } = props;
  const desktop = useMediaQuery('(min-width: 1024px)');

  useEffect(() => {
    if (!mov || !desktop) return;
    const aoTecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', aoTecla);
    return () => window.removeEventListener('keydown', aoTecla);
  }, [mov, desktop, onClose]);

  if (!mov) return null;

  if (!desktop) {
    return (
      <BottomSheet open onOpenChange={o => { if (!o) onClose(); }} title="Conciliar movimentação">
        <CorpoConciliacao {...props} mov={mov} />
      </BottomSheet>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Conciliar movimentação">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <aside className="absolute right-0 top-0 h-full w-[520px] max-w-full bg-lumos-surface border-l border-lumos-border shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-lumos-border">
          <h3 className="text-lg font-bold text-lumos-text-primary">Conciliar movimentação</h3>
          <button onClick={onClose} aria-label="Fechar" className="p-1.5 rounded-full text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/10">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">
          <CorpoConciliacao {...props} mov={mov} />
        </div>
      </aside>
    </div>,
    document.body,
  );
}
