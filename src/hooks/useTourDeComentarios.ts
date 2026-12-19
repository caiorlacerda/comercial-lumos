import { useCallback, useEffect, useState } from 'react';
import {
  armazenamentoFunciona, lerEstadoDoTour, marcarTourVisto, registrarVisita, tourPodeAparecerAgora, tourPrecisaAparecer,
  type ArmazenamentoDoTour, type ContextoDoTour,
} from '@/lib/tourDeComentarios';

/** Espera a tela assentar (fade da página, layout do player) antes de abrir o tour. */
const ATRASO_DO_TOUR_MS = 700;

const navegador = (): ArmazenamentoDoTour | null => {
  try { return window.localStorage; } catch { return null; }   // acessar a propriedade já pode lançar
};

/**
 * Decide quando o tour de comentários aparece na revisão pública.
 *  - "Devido" é decidido UMA vez, ao abrir a página, ANTES de registrar a visita de agora
 *    (senão o retorno depois de 15 dias nunca seria percebido). A decisão não escreve nada,
 *    então o StrictMode (que roda o inicializador duas vezes) não a altera.
 *  - Depois de decidir, a visita é registrada (ultimaVisitaEm = agora).
 *  - Pular ou concluir grava tourVistoEm e fecha.
 */
export function useTourDeComentarios(contexto: ContextoDoTour) {
  const [devido] = useState(() => {
    const arm = navegador();
    return armazenamentoFunciona(arm) && tourPrecisaAparecer(lerEstadoDoTour(arm!), Date.now());
  });
  const [terminou, setTerminou] = useState(false);
  const [assentou, setAssentou] = useState(false);

  useEffect(() => {
    const arm = navegador();
    if (arm && armazenamentoFunciona(arm)) registrarVisita(arm, Date.now());
  }, []);

  const podeAgora = devido && !terminou && tourPodeAparecerAgora(contexto);
  useEffect(() => {
    if (!podeAgora) { setAssentou(false); return; }
    const t = setTimeout(() => setAssentou(true), ATRASO_DO_TOUR_MS);
    return () => clearTimeout(t);
  }, [podeAgora]);

  const terminar = useCallback(() => {
    const arm = navegador();
    if (arm) marcarTourVisto(arm, Date.now());
    setTerminou(true);
  }, []);

  return { mostrar: podeAgora && assentou, terminar };
}
