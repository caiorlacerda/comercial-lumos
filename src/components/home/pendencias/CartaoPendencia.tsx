import { useDraggable } from '@dnd-kit/core';
import { ArrowRight, Check, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import ActionMenu from '@/components/ui/ActionMenu';
import { EtiquetaPrioridade, EtiquetaTipo } from '@/components/home/pendencias/comum';
import { COLUNAS, NOME, dataCurta, rotuloDoPrazo, urgencia, type PendenciaBase, type Responsavel } from '@/lib/sociosTodos';

/** Texto e etiquetas do cartão (usado no quadro e no cartão que "voa" durante o arraste). */
export function CorpoDoCartao({ p, hoje }: { p: PendenciaBase; hoje: string }) {
  const feito = !!p.concluido_em;
  const urgente = urgencia(p, hoje);
  return (
    <>
      <span className={clsx('block break-words text-sm leading-snug', feito ? 'line-through text-lumos-text-secondary' : 'text-lumos-text-primary')}>
        {p.titulo}
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1">
        <EtiquetaPrioridade prioridade={p.prioridade} />
        <EtiquetaTipo tipo={p.tipo} />
        {p.prazo && (
          <span className={clsx(
            'text-[10px] uppercase tracking-wider',
            urgente === 'atrasado' ? 'font-black text-red-500' : urgente === 'hoje' ? 'font-black text-lumos-text-primary' : 'text-lumos-text-secondary',
          )}>
            {feito ? dataCurta(p.prazo, hoje) : rotuloDoPrazo(p.prazo, hoje)}
          </span>
        )}
      </span>
    </>
  );
}

export default function CartaoPendencia({ p, hoje, arrastavel, onAbrir, onConcluir, onMover, onExcluir }: {
  /** `responsavel` só existe no quadro dos sócios; na lista pessoal não há "Mover para…" (passe `onMover` só no quadro). */
  p: PendenciaBase & { responsavel?: Responsavel }; hoje: string; arrastavel: boolean;
  onAbrir: () => void; onConcluir: () => void; onMover?: (destino: Responsavel) => void; onExcluir: () => void;
}) {
  const feito = !!p.concluido_em;
  const pode = arrastavel && !feito;
  // Só o miolo do cartão arrasta: o checkbox e o menu continuam sendo toques simples.
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: p.id, disabled: !pode });
  const atrasado = urgencia(p, hoje) === 'atrasado';

  return (
    <li
      ref={setNodeRef}
      data-pendencia={p.id}
      className={clsx(
        'flex items-start gap-0.5 rounded-lumos border p-1',
        atrasado ? 'border-red-500/60 bg-red-500/10' : 'border-lumos-border bg-lumos-surface',
        feito && 'opacity-70',
        isDragging && 'opacity-30',
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={feito}
        aria-label={`${feito ? 'Desfazer a conclusão' : 'Concluir'}: ${p.titulo}`}
        title={feito ? 'Desfazer' : 'Concluir'}
        onClick={onConcluir}
        className="flex-shrink-0 p-1.5"
      >
        <span className={clsx(
          'flex h-5 w-5 items-center justify-center rounded border transition-colors',
          feito ? 'bg-lumos-yellow border-lumos-yellow text-black'
            : atrasado ? 'border-red-500' : 'border-lumos-text-secondary/60 hover:border-lumos-yellow',
        )}>
          {feito && <Check className="w-3.5 h-3.5" />}
        </span>
      </button>

      <button
        type="button"
        onClick={onAbrir}
        {...(pode ? listeners : {})}
        title="Abrir para editar"
        style={{ WebkitTouchCallout: 'none' }}
        className={clsx('min-w-0 flex-1 touch-manipulation select-none py-1.5 text-left', pode && 'cursor-grab active:cursor-grabbing')}
      >
        <CorpoDoCartao p={p} hoje={hoje} />
      </button>

      <div className="flex-shrink-0">
        <ActionMenu
          label="Mais ações"
          items={[
            ...(feito || !onMover ? [] : COLUNAS.filter(c => c !== p.responsavel).map(c => ({
              label: `Mover para ${NOME[c]}`,
              icon: <ArrowRight />,
              onClick: () => onMover(c),
            }))),
            { label: 'Excluir', icon: <Trash2 />, danger: true, onClick: onExcluir },
          ]}
        />
      </div>
    </li>
  );
}
