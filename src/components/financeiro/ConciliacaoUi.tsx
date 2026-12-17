import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { clsx } from 'clsx';
import Modal from '@/components/common/Modal';
import StatusChip, { type StatusTone } from '@/components/ui/StatusChip';
import { dataBR } from '@/lib/dataSemHora';
import { ROTULO_SITUACAO, type LadoResumo, type ResumoDoProjeto, type SituacaoItem } from '@/lib/conciliacaoCore';
import type { ConciliacaoDoProjeto, ItemConciliacaoProjeto } from '@/hooks/useConciliacaoDoProjeto';

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

export const TEXTO_AJUDA_CONCILIACAO = "Conciliação compara com o extrato Cora; 'sem extrato' não é erro, só falta ligar.";

const TOM_DA_SITUACAO: Record<SituacaoItem, StatusTone> = {
  conciliado: 'ok',
  parcial: 'warn',
  sem_extrato: 'neutral',
  aguardando_extrato: 'info',
  data_futura: 'warn',
  extrato_sem_item: 'warn',
  em_aberto: 'neutral',
};

/** Ordem para classificar a coluna: o que pede atenção primeiro. */
export function ordemDoResumo(r: ResumoDoProjeto | null | undefined): number {
  if (!r) return 9;
  const ordem = { divergente: 0, pendentes: 1, aguardando: 2, sem_vinculo: 3, conciliado: 4 } as const;
  return Math.min(ordem[r.recebido.estado], ordem[r.pago.estado]);
}

function BadgeLado({ prefixo, lado }: { prefixo: string; lado: LadoResumo }) {
  return (
    <span title={lado.tooltip}>
      <StatusChip tone={lado.tom} className="normal-case tracking-normal text-[10px] px-2 py-0">
        {prefixo} {lado.rotulo}
      </StatusChip>
    </span>
  );
}

/** Coluna "Conciliação" da lista de Projetos: dois mini-badges, Rec. e Pago. */
export function BadgesConciliacao({ resumo, estado }: { resumo: ResumoDoProjeto | null | undefined; estado: 'carregando' | 'pronta' | 'indisponivel' }) {
  if (estado === 'indisponivel') return <span className="text-lumos-text-secondary/60">—</span>;
  if (!resumo) return <span className="text-lumos-text-secondary/60">{estado === 'carregando' ? '…' : '—'}</span>;
  return (
    <div className="flex flex-col items-end gap-1">
      <BadgeLado prefixo="Rec." lado={resumo.recebido} />
      <BadgeLado prefixo="Pago" lado={resumo.pago} />
    </div>
  );
}

/** Chip pequeno de um item (parcela recebida / custo pago); o clique mostra os extratos ligados. */
export function ChipSituacaoItem({ item }: { item: ItemConciliacaoProjeto | undefined }) {
  const [aberto, setAberto] = useState(false);
  if (!item || item.situacao === 'em_aberto') return null;
  return (
    <>
      <button type="button" onClick={e => { e.stopPropagation(); setAberto(true); }} title="Ver o que o extrato mostra para este item"
        className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-lumos-yellow">
        <StatusChip tone={TOM_DA_SITUACAO[item.situacao]} className="normal-case tracking-normal text-[9px] px-2 py-0 cursor-pointer hover:brightness-110">
          {ROTULO_SITUACAO[item.situacao]}
        </StatusChip>
      </button>
      {aberto && <ExtratosLigados item={item} onClose={() => setAberto(false)} />}
    </>
  );
}

function ExtratosLigados({ item, onClose }: { item: ItemConciliacaoProjeto; onClose: () => void }) {
  return (
    <Modal isOpen onClose={onClose} title={`Extrato · ${item.rotulo}`} maxWidth="max-w-md" portal>
      <div className="space-y-3" onClick={e => e.stopPropagation()}>
        <p className="text-xs text-lumos-text-secondary">
          {ROTULO_SITUACAO[item.situacao]}. Projetos diz {brl(item.valor)}; ligado ao extrato: {brl(item.conciliado)}.
        </p>
        {item.ligacoes.length === 0 ? (
          <p className="text-xs text-lumos-text-secondary">
            Nenhuma movimentação ligada. Concilie em Movimentações (a sugestão aparece lá).
          </p>
        ) : item.ligacoes.map(l => (
          <div key={l.id} className="rounded-lumos border border-lumos-border p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-lumos-text-primary truncate">{l.mov?.identificacao || 'Movimentação'}</p>
              <p className="text-[11px] text-lumos-text-secondary">{l.mov ? dataBR(l.mov.data) : '—'}</p>
            </div>
            <span className="text-xs font-black tabular-nums">{brl(l.valor)}</span>
          </div>
        ))}
        <Link to={`/financeiro/movimentacoes${item.ligacoes[0]?.mov?.identificacao ? `?q=${encodeURIComponent(item.ligacoes[0].mov.identificacao)}` : ''}`}
          className="inline-flex items-center gap-1 text-xs font-bold text-lumos-yellow hover:underline">
          Abrir em Movimentações <ExternalLink className="w-3 h-3" />
        </Link>
      </div>
    </Modal>
  );
}

function LinhaLado({ titulo, lado }: { titulo: string; lado: LadoResumo }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">{titulo}</span>
        <span title={lado.tooltip}><StatusChip tone={lado.tom} className="normal-case tracking-normal text-[10px] px-2 py-0">{lado.rotulo}</StatusChip></span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div><p className="text-[10px] text-lumos-text-secondary">Projeto</p><p className="font-black tabular-nums text-lumos-text-primary">{brl(lado.projeto)}</p></div>
        <div><p className="text-[10px] text-lumos-text-secondary">Extrato vinculado</p><p className="font-black tabular-nums text-lumos-text-primary">{brl(lado.extrato)}</p></div>
      </div>
      {lado.estado === 'divergente' && Math.abs(lado.diferenca) > 0.01 && (
        <p className={clsx('text-[11px]', lado.tom === 'danger' ? 'text-danger-fg' : 'text-warn-fg')}>
          Diferença de {brl(Math.abs(lado.diferenca))} {lado.diferenca < 0 ? 'a mais no extrato' : 'a menos no extrato'}.
        </p>
      )}
    </div>
  );
}

/** Cartão "Conciliação" do detalhe do projeto (só admin): recebido e pago, projeto x extrato, e as parcelas com o chip. */
export function CartaoConciliacao({ dados }: { dados: ConciliacaoDoProjeto }) {
  if (dados.estado !== 'pronta' || !dados.resumo) return null;
  const { resumo } = dados;
  return (
    <div className="card p-6 space-y-4" data-testid="cartao-conciliacao">
      <h3 className="text-sm font-bold text-lumos-text-primary uppercase tracking-wider">Conciliação</h3>
      <LinhaLado titulo="Recebido" lado={resumo.recebido} />
      <LinhaLado titulo="Pago" lado={resumo.pago} />
      <p className="text-xs text-lumos-text-secondary">
        {resumo.pendentes === 0 ? 'Nenhum item pendente de conciliar.' : `${resumo.pendentes} ${resumo.pendentes === 1 ? 'item pendente' : 'itens pendentes'} de conciliar.`}
      </p>
      {dados.parcelas.length > 0 && (
        <div className="space-y-1.5 border-t border-lumos-border pt-3">
          <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Parcelas</p>
          {dados.parcelas.map(p => (
            <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-lumos-text-primary">
                {p.rotulo} <span className="text-lumos-text-secondary">· {brl(p.valor)}{p.data ? ` · ${dataBR(p.data)}` : ''}</span>
              </span>
              {p.quitado || p.conciliado > 0 ? <ChipSituacaoItem item={p} /> : <span className="text-[10px] text-lumos-text-secondary">em aberto</span>}
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-lumos-text-secondary">{TEXTO_AJUDA_CONCILIACAO}</p>
    </div>
  );
}
