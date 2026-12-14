import type { CSSProperties } from 'react';
import { CAMPO_PUBLICO, MONO, ROTULO_PUBLICO } from '@/components/publico/PaginaPublica';

/** `publico` = formulário aberto (vidro escuro); `interno` = editor da equipe (tokens lumos-*). */
export type Variante = 'publico' | 'interno';

export interface Estilos {
  rotulo: string;
  rotuloStyle?: CSSProperties;
  campo: string;
  ajuda: string;
  /** Título de um bloco ("Como você quer receber?"). */
  bloco: string;
  blocoStyle?: CSSProperties;
  /** Botão-cartão da pergunta inicial e das chips (selecionado / não). */
  opcao: string;
  opcaoAtiva: string;
}

const PUBLICO: Estilos = {
  rotulo: ROTULO_PUBLICO,
  rotuloStyle: { fontFamily: MONO },
  campo: `${CAMPO_PUBLICO} h-10`,
  ajuda: 'text-xs text-white/60',
  bloco: 'border-b border-white/[0.22] pb-2 text-[11px] uppercase tracking-[3px] text-[#efc700]',
  blocoStyle: { fontFamily: MONO },
  opcao: 'border-white/[0.22] bg-[#161616]/55 text-white hover:border-white/50',
  opcaoAtiva: 'border-[#efc700] bg-[#efc700]/10 text-white',
};

const INTERNO: Estilos = {
  rotulo: 'block text-xs font-bold text-lumos-text-secondary uppercase tracking-widest',
  campo: 'input-lumos w-full h-10 px-4',
  ajuda: 'text-[11px] text-lumos-text-secondary',
  bloco: 'text-xs font-bold uppercase tracking-widest text-lumos-text-secondary',
  opcao: 'border-lumos-border bg-lumos-bg/30 text-lumos-text-primary hover:border-lumos-text-secondary',
  opcaoAtiva: 'border-lumos-yellow bg-lumos-yellow/10 text-lumos-text-primary',
};

export const estilosDa = (v: Variante): Estilos => (v === 'publico' ? PUBLICO : INTERNO);
