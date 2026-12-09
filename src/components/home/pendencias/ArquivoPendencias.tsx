import { useState } from 'react';
import { Archive, ChevronDown } from 'lucide-react';
import { clsx } from 'clsx';
import { EtiquetaPrioridade, EtiquetaTipo } from '@/components/home/pendencias/comum';
import { NOME, diaEmSaoPaulo, type PendenciaBase, type Responsavel } from '@/lib/sociosTodos';

const dataBR = (iso: string) => diaEmSaoPaulo(iso).split('-').reverse().join('/');

/** Arquivo: as concluídas de dias anteriores, só para ver. Some de vez 14 dias depois de criada. */
export default function ArquivoPendencias({ itens }: { itens: (PendenciaBase & { responsavel?: Responsavel })[] }) {
  const [aberto, setAberto] = useState(false);
  return (
    <div className="rounded-lumos border border-lumos-border/60">
      <button
        type="button"
        aria-expanded={aberto}
        onClick={() => setAberto(a => !a)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] font-black uppercase tracking-[2px] text-lumos-text-secondary hover:text-lumos-text-primary"
      >
        <Archive className="w-3.5 h-3.5" />
        Arquivo
        <span className="rounded-full bg-lumos-text-secondary/15 px-2 text-[11px] font-bold normal-case tracking-normal">{itens.length}</span>
        <ChevronDown className={clsx('ml-auto w-4 h-4 transition-transform', aberto && 'rotate-180')} />
      </button>
      {aberto && (
        <div className="space-y-1.5 border-t border-lumos-border/50 p-2">
          {itens.length === 0
            ? <p className="py-2 text-center text-xs text-lumos-text-secondary">Nenhuma tarefa arquivada.</p>
            : (
              <ul className="space-y-1.5 md:max-h-[20rem] md:overflow-y-auto custom-scrollbar">
                {itens.map(p => (
                  <li key={p.id} data-arquivada={p.id} className="rounded-lumos border border-lumos-border bg-lumos-surface p-2 opacity-80">
                    <span className="block break-words text-sm leading-snug text-lumos-text-secondary line-through">{p.titulo}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1">
                      <EtiquetaPrioridade prioridade={p.prioridade} />
                      <EtiquetaTipo tipo={p.tipo} />
                      <span className="text-[10px] uppercase tracking-wider text-lumos-text-secondary">
                        {p.responsavel ? `${NOME[p.responsavel]} · ` : ''}concluída em {dataBR(p.concluido_em!)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          <p className="px-1 text-[10px] text-lumos-text-secondary">As tarefas arquivadas são apagadas de vez 14 dias depois de criadas.</p>
        </div>
      )}
    </div>
  );
}
