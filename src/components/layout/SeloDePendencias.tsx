import { clsx } from 'clsx';

/** Número pequeno sobre o ícone do Início. Com zero, não desenha nada. */
export default function SeloDePendencias({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span
      title={`${n} ${n === 1 ? 'pendência aberta' : 'pendências abertas'}`}
      className={clsx('absolute flex h-4 min-w-4 items-center justify-center rounded-full bg-lumos-yellow px-1 text-[9px] font-black text-black ring-2 ring-lumos-surface', className)}
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}
