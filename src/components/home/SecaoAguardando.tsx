import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Hourglass } from 'lucide-react';
import { clsx } from 'clsx';

/**
 * "Aguardando revisão/cliente (N)": as tarefas pendentes que não dependem de mim ficam aqui, no fim da lista,
 * fechadas por padrão. Sem nenhuma tarefa, a seção nem aparece.
 */
export default function SecaoAguardando({ quantidade, children, className }: { quantidade: number; children: ReactNode; className?: string }) {
  const [aberta, setAberta] = useState(false);
  const idDaLista = useId();
  if (quantidade <= 0) return null;
  return (
    <section className={clsx('pt-1', className)}>
      <button
        type="button"
        onClick={() => setAberta(a => !a)}
        aria-expanded={aberta}
        aria-controls={idDaLista}
        className="w-full min-h-[44px] flex items-center justify-between gap-3 px-1 text-left text-lumos-text-secondary hover:text-lumos-text-primary transition-colors"
      >
        <span className="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest">
          <Hourglass className="w-3.5 h-3.5 flex-shrink-0" />
          Aguardando revisão/cliente ({quantidade})
        </span>
        <ChevronDown className={clsx('w-4 h-4 flex-shrink-0 transition-transform', aberta && 'rotate-180')} />
      </button>
      {aberta && <div id={idDaLista} className="space-y-3 mt-1">{children}</div>}
    </section>
  );
}
