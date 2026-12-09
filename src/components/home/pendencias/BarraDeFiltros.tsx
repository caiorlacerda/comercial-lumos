import { clsx } from 'clsx';
import { COR_PRIORIDADE, TIPOS } from '@/components/home/pendencias/comum';
import { PRIORIDADES, ROTULO_PRIORIDADE, ROTULO_TIPO, SEM_FILTRO, type Filtros, type Prioridade } from '@/lib/sociosTodos';

/** Chips de prioridade, de tipo e a chave "Só atrasados" + "Limpar filtros": iguais no quadro dos sócios e na lista pessoal. */
export default function BarraDeFiltros({ filtros, onChange }: { filtros: Filtros; onChange: (f: Filtros) => void }) {
  const filtrando = filtros.prioridades.length > 0 || filtros.tipo !== 'todos' || filtros.soAtrasados;
  const alternarPrioridade = (pr: Prioridade) => onChange({
    ...filtros,
    prioridades: filtros.prioridades.includes(pr) ? filtros.prioridades.filter(x => x !== pr) : [...filtros.prioridades, pr],
  });
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div role="group" aria-label="Filtrar por prioridade" className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-black uppercase tracking-wider text-lumos-text-secondary">Prioridade</span>
        {PRIORIDADES.map(pr => (
          <Chip key={pr} ligado={filtros.prioridades.includes(pr)} onClick={() => alternarPrioridade(pr)} corLigado={COR_PRIORIDADE[pr].cheia}>
            <span className={clsx('h-2 w-2 rounded-full', filtros.prioridades.includes(pr) ? 'bg-current' : COR_PRIORIDADE[pr].ponto)} />
            {ROTULO_PRIORIDADE[pr]}
          </Chip>
        ))}
      </div>
      <div role="group" aria-label="Filtrar por tipo" className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-black uppercase tracking-wider text-lumos-text-secondary">Tipo</span>
        {(['todos', ...TIPOS] as Filtros['tipo'][]).map(t => (
          <Chip key={t} ligado={filtros.tipo === t} onClick={() => onChange({ ...filtros, tipo: t })}>
            {t === 'todos' ? 'Todos' : t === 'discutir' ? 'Pauta' : ROTULO_TIPO[t]}
          </Chip>
        ))}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={filtros.soAtrasados}
        onClick={() => onChange({ ...filtros, soAtrasados: !filtros.soAtrasados })}
        className="flex h-7 items-center gap-2 text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary"
      >
        <span className={clsx('relative h-4 w-7 rounded-full transition-colors', filtros.soAtrasados ? 'bg-red-500' : 'bg-lumos-text-secondary/30')}>
          <span className={clsx('absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all', filtros.soAtrasados ? 'left-3.5' : 'left-0.5')} />
        </span>
        Só atrasados
      </button>
      {filtrando && (
        <button type="button" onClick={() => onChange(SEM_FILTRO)} className="text-[11px] font-bold text-lumos-text-secondary underline hover:text-lumos-text-primary">
          Limpar filtros
        </button>
      )}
    </div>
  );
}

function Chip({ ligado, onClick, corLigado = 'bg-lumos-yellow text-black', children }: {
  ligado: boolean; onClick: () => void; corLigado?: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={ligado}
      onClick={onClick}
      className={clsx(
        'flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition-colors',
        ligado ? `${corLigado} border-transparent` : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary',
      )}
    >
      {children}
    </button>
  );
}
