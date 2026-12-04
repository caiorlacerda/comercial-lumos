import { ListChecks } from 'lucide-react';
import { clsx } from 'clsx';
import { useProgressoDoChecklist } from '@/lib/progressoDoChecklist';
import { estaCompleto } from '@/lib/entregasPorArea';

/** Contador "X/N" das entregas por área. Tarefa sem checklist não mostra nada. */
export default function ProgressoDoChecklist({ taskId, className }: { taskId: string | null | undefined; className?: string }) {
  const p = useProgressoDoChecklist(taskId);
  if (!p) return null;
  const completo = estaCompleto(p);
  return (
    <span
      title={`Entregas por área: ${p.feitas} de ${p.total}`}
      aria-label={`Entregas por área: ${p.feitas} de ${p.total}`}
      className={clsx(
        'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-[2px] text-[9px] font-black leading-none whitespace-nowrap flex-shrink-0 tabular-nums',
        completo ? 'border-green-500/40 bg-green-500/10 text-green-500' : 'border-lumos-border bg-lumos-bg/40 text-lumos-text-secondary',
        className,
      )}
    >
      <ListChecks className="w-2.5 h-2.5" /> {p.feitas}/{p.total}
    </span>
  );
}
