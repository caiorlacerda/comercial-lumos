import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Clock, MousePointerClick, Pencil, Send } from 'lucide-react';
import { clsx } from 'clsx';
import {
  PASSOS_DO_TOUR, contadorDoPasso, rotuloDoBotaoPrincipal, type IdDoPasso, type PassoDoTour,
} from '@/lib/tourDeComentarios';
import { alvoVisivel, posicionarCartao, type PosicaoDoCartao, type Retangulo } from '@/lib/posicaoDoTour';

const ICONE: Record<IdDoPasso, typeof Clock> = {
  player: MousePointerClick, comentario: Clock, desenho: Pencil, enviar: Send,
};

/** Respiro do destaque em volta do alvo. */
const RESPIRO = 6;
const ESCURO = 'rgba(0,0,0,0.66)';

/** O primeiro alvo do passo que está desenhado na tela (no celular as ferramentas ficam atrás de um botão). */
function acharAlvo(passo: PassoDoTour): HTMLElement | null {
  for (const nome of passo.alvos) {
    const el = document.querySelector<HTMLElement>(`[data-tour="${nome}"]`);
    if (el && alvoVisivel(el.getBoundingClientRect())) return el;
  }
  return null;
}

interface Props {
  aberto: boolean;
  /** Concluiu OU pulou: quem chama grava que o tour foi visto. */
  onTerminar: () => void;
  /** Classe de tema da página ('dark' | 'theme-light'): o portal vai para o <body>, fora dela, e perderia as variáveis de cor. */
  temaClasse?: string;
}

/**
 * Tour curto e opcional que ensina a comentar no vídeo. Sem dependência nova: portal + framer-motion.
 * "Pular" existe em todos os passos e o Esc também fecha.
 */
export default function TourComentarioRevisao({ aberto, onTerminar, temaClasse = 'dark' }: Props) {
  const [indice, setIndice] = useState(0);
  const passo = PASSOS_DO_TOUR[indice];
  const ultimo = indice === PASSOS_DO_TOUR.length - 1;
  const reduzirMovimento = useReducedMotion();

  const [alvo, setAlvo] = useState<Retangulo | null>(null);
  const [pos, setPos] = useState<PosicaoDoCartao | null>(null);
  const cartaoRef = useRef<HTMLDivElement>(null);
  const principalRef = useRef<HTMLButtonElement>(null);

  // Mede o alvo e o cartão e calcula a posição. Chamado de novo a cada rolagem/redimensionamento.
  const medir = useCallback(() => {
    const el = acharAlvo(passo);
    const r = el?.getBoundingClientRect();
    const retangulo: Retangulo | null = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
    const c = cartaoRef.current?.getBoundingClientRect();
    const tamanho = { width: c?.width || 320, height: c?.height || 190 };
    setAlvo(retangulo);
    setPos(posicionarCartao(retangulo, tamanho, { width: window.innerWidth, height: window.innerHeight }));
  }, [passo]);

  // Ao entrar num passo: traz o alvo para o meio da tela (no celular a caixa de comentário fica abaixo da dobra)
  // e acompanha a rolagem, que é suave e leva alguns instantes.
  useLayoutEffect(() => {
    if (!aberto) return;
    const el = acharAlvo(passo);
    el?.scrollIntoView({ behavior: reduzirMovimento ? 'auto' : 'smooth', block: 'center' });
    medir();
    let vivo = true;
    let quadro = 0;
    const agendar = () => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { if (vivo) medir(); }); };
    window.addEventListener('scroll', agendar, true);   // true: pega a rolagem de qualquer contêiner
    window.addEventListener('resize', agendar);
    const acompanhar = setInterval(agendar, 120);       // cobre a rolagem suave e o teclado do celular
    const parar = setTimeout(() => clearInterval(acompanhar), 1500);
    return () => {
      vivo = false; cancelAnimationFrame(quadro);
      window.removeEventListener('scroll', agendar, true);
      window.removeEventListener('resize', agendar);
      clearInterval(acompanhar); clearTimeout(parar);
    };
  }, [aberto, passo, medir, reduzirMovimento]);

  // O cartão mudou de tamanho (texto do passo): reposiciona.
  useLayoutEffect(() => { if (aberto) medir(); }, [aberto, indice, medir]);

  // Foco no botão principal a cada passo; Esc pula; Tab fica dentro do cartão.
  useEffect(() => {
    if (!aberto) return;
    principalRef.current?.focus({ preventScroll: true });
  }, [aberto, indice]);
  useEffect(() => {
    if (!aberto) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onTerminar(); return; }
      if (e.key !== 'Tab') return;
      const focaveis = cartaoRef.current?.querySelectorAll<HTMLElement>('button');
      if (!focaveis?.length) return;
      const primeiro = focaveis[0]; const ultimoEl = focaveis[focaveis.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimoEl.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimoEl) { e.preventDefault(); primeiro.focus(); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aberto, onTerminar]);

  if (!aberto) return null;

  const Icone = ICONE[passo.id];
  const avancar = () => { if (ultimo) onTerminar(); else setIndice(i => i + 1); };

  return createPortal(
    <div className={temaClasse}>
      {/* Camada que segura os cliques e a rolagem por baixo: a página só anda pelo próprio tour.
          O escurecido é feito com quatro faixas em volta do alvo (e não com um box-shadow gigante): uma sombra de
          milhares de pixels vira uma camada enorme e a página inteira trava com o fundo animado por baixo. */}
      <div className="fixed inset-0 z-[600]" style={{ touchAction: 'none' }} aria-hidden data-testid="tour-fundo">
        {alvo ? (() => {
          const t = Math.max(0, alvo.top - RESPIRO);
          const l = Math.max(0, alvo.left - RESPIRO);
          const b = Math.max(t, alvo.top + alvo.height + RESPIRO);
          const r = Math.max(l, alvo.left + alvo.width + RESPIRO);
          return (
            <>
              <div className="absolute inset-x-0 top-0" style={{ height: t, background: ESCURO }} />
              <div className="absolute inset-x-0 bottom-0" style={{ top: b, background: ESCURO }} />
              <div className="absolute left-0" style={{ top: t, height: b - t, width: l, background: ESCURO }} />
              <div className="absolute right-0" style={{ top: t, height: b - t, left: r, background: ESCURO }} />
              <div className="pointer-events-none absolute rounded-[16px] ring-2 ring-[#efc700]"
                style={{ top: alvo.top - RESPIRO, left: alvo.left - RESPIRO, width: alvo.width + RESPIRO * 2, height: alvo.height + RESPIRO * 2 }} />
            </>
          );
        })() : (
          <div className="absolute inset-0" style={{ background: ESCURO }} />
        )}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={passo.id}
          ref={cartaoRef}
          role="dialog" aria-modal="true" aria-labelledby="tour-titulo" aria-describedby="tour-texto"
          data-testid="tour-cartao" data-lado={pos?.lado ?? 'medindo'}
          initial={reduzirMovimento ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: pos ? 1 : 0, y: 0 }}
          exit={reduzirMovimento ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: 0.18 }}
          className="fixed z-[601] w-[min(340px,calc(100vw-24px))] rounded-[16px] border border-lumos-border bg-lumos-surface p-4 text-lumos-text-primary shadow-2xl font-work-sans"
          style={{ top: pos?.top ?? 0, left: pos?.left ?? 0 }}>
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-lumos-yellow">
              <Icone className="h-3.5 w-3.5" aria-hidden /> {contadorDoPasso(indice)}
            </span>
            <button type="button" onClick={onTerminar}
              className="-my-2 -mr-2 rounded-lumos px-3 py-3 text-[12px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary">
              Pular
            </button>
          </div>
          <h2 id="tour-titulo" className="text-[17px] font-black leading-tight">{passo.titulo}</h2>
          <p id="tour-texto" className="mt-1.5 text-[13px] leading-snug text-lumos-text-secondary">{passo.texto}</p>
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="flex gap-1.5" aria-hidden>
              {PASSOS_DO_TOUR.map((p, i) => (
                <span key={p.id} className={clsx('h-1.5 rounded-full transition-all', i === indice ? 'w-5 bg-lumos-yellow' : 'w-1.5 bg-lumos-text-secondary/30')} />
              ))}
            </div>
            <button ref={principalRef} type="button" onClick={avancar}
              className="btn-primary h-11 rounded-full px-5 text-[13px] font-black">
              {rotuloDoBotaoPrincipal(indice)}
            </button>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>,
    document.body,
  );
}
