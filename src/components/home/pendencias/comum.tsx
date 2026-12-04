import { clsx } from 'clsx';
import {
  COLUNAS, NOME, PRIORIDADES, ROTULO_PRIORIDADE, ROTULO_TIPO,
  type Prioridade, type TipoPendencia,
} from '@/lib/sociosTodos';

export const COR_PRIORIDADE: Record<Prioridade, { cheia: string; ponto: string }> = {
  alta: { cheia: 'bg-red-500 text-white', ponto: 'bg-red-500' },
  media: { cheia: 'bg-lumos-yellow text-black', ponto: 'bg-lumos-yellow' },
  baixa: { cheia: 'bg-lumos-text-secondary/25 text-lumos-text-primary', ponto: 'bg-lumos-text-secondary' },
};

export const TIPOS = Object.keys(ROTULO_TIPO) as TipoPendencia[];

export const OPCOES_RESPONSAVEL = COLUNAS.map(v => ({ value: v, label: NOME[v] }));
export const OPCOES_PRIORIDADE = PRIORIDADES.map(v => ({ value: v, label: ROTULO_PRIORIDADE[v], dotClass: COR_PRIORIDADE[v].ponto }));
export const OPCOES_TIPO = TIPOS.map(v => ({ value: v, label: ROTULO_TIPO[v] }));

const ETIQUETA = 'inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider';

export function EtiquetaPrioridade({ prioridade }: { prioridade: Prioridade }) {
  return <span className={clsx(ETIQUETA, COR_PRIORIDADE[prioridade].cheia)}>{ROTULO_PRIORIDADE[prioridade]}</span>;
}

export function EtiquetaTipo({ tipo }: { tipo: TipoPendencia }) {
  return <span className={clsx(ETIQUETA, 'border border-lumos-border text-lumos-text-secondary')}>{ROTULO_TIPO[tipo]}</span>;
}
