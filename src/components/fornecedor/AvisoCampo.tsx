import type { ReactNode } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { clsx } from 'clsx';
import type { Variante } from './estilos';

export interface AcaoDoAviso {
  rotulo: string;
  onClick: () => void;
}

interface Props {
  variante: Variante;
  texto: ReactNode;
  /** Correções de 1 clique ("Tirar do nome", "Corrigir", "Usar"…). */
  acoes?: AcaoDoAviso[];
  /** Mostra "Manter assim" e dispensa o aviso daquele valor. */
  onManter?: () => void;
  /** `info` = dica neutra; `aviso` = âmbar. Nunca bloqueia o envio. */
  tom?: 'aviso' | 'info';
  className?: string;
}

/** Faixa discreta abaixo do campo: texto + correção em 1 clique + "Manter assim". Nunca desabilita o envio. */
export default function AvisoCampo({ variante, texto, acoes = [], onManter, tom = 'aviso', className }: Props) {
  const publico = variante === 'publico';
  const Icone = tom === 'info' ? Info : AlertTriangle;
  return (
    <div
      role="status"
      className={clsx(
        'mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-xs leading-snug',
        tom === 'aviso'
          ? publico ? 'border-amber-300/40 bg-amber-300/10 text-amber-100' : 'border-yellow-500/30 bg-yellow-500/10 text-lumos-text-primary'
          : publico ? 'border-white/25 bg-white/5 text-white/80' : 'border-lumos-border bg-lumos-bg/40 text-lumos-text-secondary',
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 basis-[12rem] items-start gap-2">
        <Icone className={clsx('mt-px h-3.5 w-3.5 flex-shrink-0', tom === 'aviso' ? (publico ? 'text-amber-300' : 'text-yellow-500') : 'opacity-70')} />
        <span>{texto}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {acoes.map(a => (
          <button
            key={a.rotulo}
            type="button"
            onClick={a.onClick}
            className={clsx(
              'min-h-8 rounded-full px-3 text-[11px] font-bold transition',
              publico ? 'bg-[#efc700] text-[#161616] hover:brightness-110' : 'bg-lumos-yellow text-black hover:brightness-95',
            )}
          >
            {a.rotulo}
          </button>
        ))}
        {onManter && (
          <button
            type="button"
            onClick={onManter}
            className={clsx('min-h-8 px-2 text-[11px] font-semibold underline-offset-2 hover:underline', publico ? 'text-white/70' : 'text-lumos-text-secondary')}
          >
            Manter assim
          </button>
        )}
      </span>
    </div>
  );
}
