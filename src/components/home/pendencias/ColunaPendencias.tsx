import type { ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { clsx } from 'clsx';
import { NOME, type Responsavel } from '@/lib/sociosTodos';

/** Uma coluna do quadro. No celular só a coluna da aba escolhida aparece. */
export default function ColunaPendencias({ responsavel, abertas, ativa, adicionar, vazia, children }: {
  responsavel: Responsavel; abertas: number; ativa: boolean; adicionar: ReactNode; vazia: boolean; children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `coluna-${responsavel}`, data: { coluna: responsavel } });
  return (
    <div
      ref={setNodeRef}
      data-coluna={responsavel}
      className={clsx(
        'min-w-0 flex-col gap-2 rounded-lumos border p-2 transition-colors',
        ativa ? 'flex' : 'hidden md:flex',
        isOver ? 'border-lumos-yellow bg-lumos-yellow/10' : 'border-lumos-border/60',
      )}
    >
      <div className="hidden items-center justify-between px-1 md:flex">
        <h3 className="text-[11px] font-black uppercase tracking-[2px] text-lumos-text-primary">{NOME[responsavel]}</h3>
        <span className="rounded-full bg-lumos-text-secondary/15 px-2 text-[11px] font-bold text-lumos-text-secondary">{abertas}</span>
      </div>
      {adicionar}
      {vazia
        ? <p className="py-4 text-center text-xs text-lumos-text-secondary">Nada por aqui.</p>
        : <ul className="space-y-1.5 md:max-h-[26rem] md:overflow-y-auto custom-scrollbar">{children}</ul>}
    </div>
  );
}
