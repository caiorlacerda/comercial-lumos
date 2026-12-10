import { useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { AlertTriangle, Frame, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useVideoFonte } from '@/hooks/useVideoFonte';
import { SPEEDS, drawShape, estimarFps, timecode, type Point, type Shape } from '@/lib/reviewCanvas';
import GuiasDeEnquadramento, { PROPORCOES, type GuiaId } from '@/components/producao/GuiasDeEnquadramento';

/**
 * Player do portal do freela: o mesmo funcionamento da revisão pública (timecode, velocidade,
 * qualidade, guias, tela cheia, atalhos de teclado e desenho por cima do vídeo).
 */
interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Cópia no Cloudflare Stream, quando pronta. */
  hlsUrl: string | null;
  /** Arquivo direto (endereço assinado). Vazio quando não deu para assinar. */
  arquivoUrl: string;
  currentMs: number;
  onCurrentMs: (ms: number) => void;
  durationMs: number;
  onDurationMs: (ms: number) => void;
  fps: number;
  /** Chamado com o fps medido, quando o banco não informa. */
  onFps?: (fps: number) => void;
  marcadores: { id: string; timecode_ms: number; titulo: string }[];
  onMarcador: (id: string) => void;
  /** O que aparece desenhado sobre o quadro. */
  desenhos: Shape[];
  /** Ferramenta escolhida para desenhar; null quando só assistindo. */
  ferramenta: Shape['type'] | null;
  cor: string;
  onDesenhar: (s: Shape) => void;
  onPlay: () => void;
}

const BOTAO = 'p-3.5 lg:p-2 rounded-lumos hover:bg-lumos-text-secondary/10 transition-colors';
const BOTAO_TEXTO = 'min-w-11 lg:min-w-0 px-3 py-3.5 lg:px-2.5 lg:py-1.5 rounded-lumos hover:bg-lumos-text-secondary/10 text-xs font-bold transition-colors';
const ITEM_DE_MENU = 'w-full text-left px-2 py-2.5 lg:py-1.5 text-xs font-semibold rounded hover:bg-lumos-text-secondary/10';

export default function PortalPlayer({
  videoRef, hlsUrl, arquivoUrl, currentMs, onCurrentMs, durationMs, onDurationMs, fps, onFps,
  marcadores, onMarcador, desenhos, ferramenta, cor, onDesenhar, onPlay,
}: Props) {
  const caixaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barraRef = useRef<HTMLDivElement>(null);
  const traco = useRef<Shape | null>(null);
  const fpsMedido = useRef(false);

  const [tocando, setTocando] = useState(false);
  const [pronto, setPronto] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const [velocidade, setVelocidade] = useState(1);
  const [mudo, setMudo] = useState(false);
  const [volume, setVolume] = useState(1);
  const [telaCheia, setTelaCheia] = useState(false);
  const [menu, setMenu] = useState<'qualidade' | 'guias' | null>(null);
  const [guia, setGuia] = useState<GuiaId>(null);
  const [mascara, setMascara] = useState(false);
  const [dimensoes, setDimensoes] = useState({ w: 0, h: 0 });

  const { qualidades, qualidadeAtual, trocarQualidade, viaCdn } = useVideoFonte(videoRef, hlsUrl, arquivoUrl);
  const semFonte = !hlsUrl && !arquivoUrl;
  const pct = durationMs > 0 ? Math.min(100, (currentMs / durationMs) * 100) : 0;

  const tocarOuPausar = () => {
    const v = videoRef.current; if (!v) return;
    if (v.paused) v.play(); else v.pause();
  };
  const irParaVelocidade = (s: number) => {
    setVelocidade(s);
    if (videoRef.current) videoRef.current.playbackRate = s;
  };
  const pular = (segundos: number) => {
    const v = videoRef.current; if (!v) return;
    v.currentTime = Math.min(v.duration || Infinity, Math.max(0, v.currentTime + segundos));
    onCurrentMs(v.currentTime * 1000);
  };
  const passoDeVelocidade = (dir: 1 | -1) => {
    const v = videoRef.current; if (!v) return;
    const i = SPEEDS.indexOf(v.playbackRate);
    irParaVelocidade(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir))]);
  };

  // No iPhone o Safari só põe o próprio <video> em tela cheia.
  const alternarTelaCheia = () => {
    const doc = document as any;
    if (document.fullscreenElement || doc.webkitFullscreenElement) { (document.exitFullscreen || doc.webkitExitFullscreen)?.call(document); return; }
    if (caixaRef.current?.requestFullscreen) { caixaRef.current.requestFullscreen(); return; }
    const v = videoRef.current as any;
    if (v?.webkitEnterFullscreen) {
      try {
        v.controls = true;
        v.addEventListener('webkitendfullscreen', () => { v.controls = false; }, { once: true });
        v.webkitEnterFullscreen();
      } catch { v.controls = false; }
    }
  };

  const redesenhar = useCallback(() => {
    const cv = canvasRef.current, v = videoRef.current; if (!cv || !v) return;
    cv.width = v.clientWidth; cv.height = v.clientHeight;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const s of desenhos) drawShape(ctx, s, cv.width, cv.height);
    if (traco.current) drawShape(ctx, traco.current, cv.width, cv.height);
  }, [desenhos, videoRef]);

  useEffect(() => { redesenhar(); }, [redesenhar]);
  useEffect(() => {
    window.addEventListener('resize', redesenhar);
    return () => window.removeEventListener('resize', redesenhar);
  }, [redesenhar]);
  useEffect(() => {
    const aoMudar = () => { setTelaCheia(!!document.fullscreenElement); setTimeout(() => redesenhar(), 60); };
    document.addEventListener('fullscreenchange', aoMudar);
    return () => document.removeEventListener('fullscreenchange', aoMudar);
  }, [redesenhar]);

  // Atalhos: espaço/K toca, setas ←→ pulam 5 s (10 s com Shift), ↑↓ mudam a velocidade.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      switch (e.key) {
        case ' ': case 'k': e.preventDefault(); tocarOuPausar(); break;
        case 'ArrowLeft': e.preventDefault(); pular(e.shiftKey ? -10 : -5); break;
        case 'ArrowRight': e.preventDefault(); pular(e.shiftKey ? 10 : 5); break;
        case 'ArrowUp': e.preventDefault(); passoDeVelocidade(1); break;
        case 'ArrowDown': e.preventDefault(); passoDeVelocidade(-1); break;
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, []);

  const ponto = (e: React.PointerEvent): Point => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const comecarTraco = (e: React.PointerEvent) => {
    if (!ferramenta) return;
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* sem captura, segue */ }
    traco.current = { type: ferramenta, color: cor, points: [ponto(e)] };
  };
  const moverTraco = (e: React.PointerEvent) => {
    if (!traco.current) return;
    if (traco.current.type === 'draw') traco.current.points.push(ponto(e));
    else traco.current.points[1] = ponto(e);
    redesenhar();
  };
  const terminarTraco = () => {
    const s = traco.current;
    traco.current = null;
    // Um toque sem arrastar não é desenho.
    if (s && s.points.length > 1) onDesenhar(s);
  };

  const buscarNaBarra = (x: number) => {
    const r = barraRef.current?.getBoundingClientRect(); if (!r || durationMs <= 0) return;
    const fracao = Math.min(1, Math.max(0, (x - r.left) / r.width));
    const v = videoRef.current;
    if (v) { v.currentTime = (fracao * durationMs) / 1000; onCurrentMs(fracao * durationMs); }
  };
  const arrastarBarra = (e: React.PointerEvent) => {
    buscarNaBarra(e.clientX);
    const mover = (ev: PointerEvent) => buscarNaBarra(ev.clientX);
    const soltar = () => { window.removeEventListener('pointermove', mover); window.removeEventListener('pointerup', soltar); };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
  };

  return (
    <div ref={caixaRef} className={clsx('flex flex-col gap-2', telaCheia ? 'bg-black text-white' : 'rounded-[18px] border border-lumos-border bg-lumos-surface/70 p-2 backdrop-blur-xl lg:p-3')}>
      <div className={clsx('relative select-none overflow-hidden bg-black', telaCheia ? 'flex min-h-0 w-full flex-1 items-center justify-center' : 'aspect-video w-full rounded-xl')}>
        <div className={telaCheia ? 'relative flex h-full w-full items-center justify-center' : 'absolute inset-0'}>
          <video
            ref={videoRef}
            preload="metadata"
            playsInline
            className={clsx('block', telaCheia ? 'h-auto max-h-full w-auto max-w-full object-contain' : 'h-full w-full object-contain')}
            onClick={tocarOuPausar}
            onTimeUpdate={e => onCurrentMs(e.currentTarget.currentTime * 1000)}
            onLoadedMetadata={e => {
              onDurationMs(e.currentTarget.duration * 1000);
              setDimensoes({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
              redesenhar();
            }}
            onLoadedData={e => { setPronto(true); setFalhou(e.currentTarget.videoWidth === 0); }}
            onCanPlay={() => setPronto(true)}
            onError={() => { setPronto(true); setFalhou(true); }}
            onPlay={e => {
              setTocando(true);
              onPlay();
              if (onFps && !fpsMedido.current) { fpsMedido.current = true; estimarFps(e.currentTarget, onFps); }
            }}
            onPause={() => setTocando(false)}
          />
          <canvas
            ref={canvasRef}
            className={clsx('absolute inset-0 h-full w-full', ferramenta ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
            onPointerDown={comecarTraco}
            onPointerMove={moverTraco}
            onPointerUp={terminarTraco}
            onPointerLeave={terminarTraco}
            onPointerCancel={terminarTraco}
          />
          <GuiasDeEnquadramento guia={guia} mascara={mascara} larguraVideo={dimensoes.w} alturaVideo={dimensoes.h} />
        </div>
        {!pronto && !falhou && !semFonte && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black">
            <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-lumos-yellow" />
          </div>
        )}
        {(falhou || semFonte) && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/90 px-6 text-center">
            <AlertTriangle className="h-8 w-8 text-lumos-yellow" />
            <p className="max-w-sm text-sm font-semibold text-white">Não foi possível exibir este vídeo agora.</p>
            <p className="max-w-sm text-xs leading-relaxed text-white/60">Recarregue a página. Se continuar, avise a equipe Lumos.</p>
          </div>
        )}
      </div>

      {/* Barra de progresso com os comentários marcados */}
      <div className={clsx('pt-1', telaCheia ? 'px-4' : 'px-1')}>
        <div ref={barraRef} onPointerDown={arrastarBarra} className="relative flex h-9 cursor-pointer touch-none items-center lg:h-5">
          <div className="absolute left-0 right-0 h-1.5 rounded-full bg-lumos-text-secondary/20" />
          <div className="absolute left-0 h-1.5 rounded-full bg-lumos-yellow" style={{ width: `${pct}%` }} />
          {durationMs > 0 && marcadores.map(m => (
            <button
              key={m.id}
              type="button"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onMarcador(m.id)}
              title={m.titulo}
              aria-label="Abrir comentário"
              className="absolute z-10 flex h-7 w-7 -translate-x-1/2 items-center justify-center lg:h-2.5 lg:w-2.5"
              style={{ left: `${Math.min(100, (m.timecode_ms / durationMs) * 100)}%` }}
            >
              <span className="block h-2.5 w-2.5 rounded-full bg-lumos-yellow ring-2 ring-lumos-bg" />
            </button>
          ))}
        </div>
      </div>

      <div className={clsx('flex flex-wrap items-center gap-1 lg:gap-2', telaCheia && 'px-4 pb-3')}>
        <button type="button" onClick={tocarOuPausar} className={BOTAO} aria-label={tocando ? 'Pausar' : 'Tocar'}>
          {tocando ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </button>
        {/* No celular o volume é o do aparelho. */}
        <div className="hidden items-center gap-1.5 sm:flex">
          <button
            type="button"
            className={BOTAO}
            aria-label={mudo ? 'Ligar o som' : 'Desligar o som'}
            onClick={() => { const v = videoRef.current; if (v) { v.muted = !v.muted; setMudo(v.muted); } }}
          >
            {mudo || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input
            type="range" min={0} max={1} step={0.05} value={mudo ? 0 : volume} aria-label="Volume"
            onChange={e => {
              const n = Number(e.target.value);
              const v = videoRef.current;
              if (v) { v.volume = n; v.muted = n === 0; }
              setVolume(n); setMudo(n === 0);
            }}
            className="w-16 cursor-pointer accent-lumos-yellow"
          />
        </div>
        <span className="font-mono text-xs font-bold tabular-nums text-lumos-text-secondary">
          {timecode(currentMs, fps)} <span className="hidden opacity-50 sm:inline">/ {durationMs ? timecode(durationMs, fps) : '—'}</span>
        </span>
        <div className="flex-1" />
        <button type="button" onClick={() => irParaVelocidade(SPEEDS[(SPEEDS.indexOf(velocidade) + 1) % SPEEDS.length])} className={BOTAO_TEXTO} title="Velocidade">
          {velocidade}x
        </button>
        {viaCdn && qualidades.length > 1 && (
          <div className="relative">
            <button type="button" onClick={() => setMenu(m => (m === 'qualidade' ? null : 'qualidade'))} className={BOTAO_TEXTO} title="Qualidade">
              {qualidades.find(q => q.id === qualidadeAtual)?.rotulo ?? 'AUTO'}
            </button>
            {menu === 'qualidade' && (
              <>
                <div className="fixed inset-0 z-[300]" onClick={() => setMenu(null)} />
                <div className="absolute bottom-full right-0 z-[301] mb-2 w-28 rounded-lumos border border-lumos-border bg-lumos-surface p-1 text-lumos-text-primary shadow-2xl">
                  {[{ id: -1, rotulo: 'Automática' }, ...qualidades].map(q => (
                    <button key={q.id} type="button" onClick={() => { trocarQualidade(q.id); setMenu(null); }}
                      className={clsx(ITEM_DE_MENU, qualidadeAtual === q.id && 'text-lumos-yellow')}>
                      {q.rotulo}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <div className="relative">
          <button type="button" onClick={() => setMenu(m => (m === 'guias' ? null : 'guias'))} title="Guias de enquadramento" aria-label="Guias de enquadramento"
            className={clsx(BOTAO, guia && 'text-lumos-yellow')}>
            <Frame className="h-4 w-4" />
          </button>
          {menu === 'guias' && (
            <>
              <div className="fixed inset-0 z-[300]" onClick={() => setMenu(null)} />
              <div className="absolute bottom-full right-0 z-[301] mb-2 w-52 rounded-lumos border border-lumos-border bg-lumos-surface p-1 text-lumos-text-primary shadow-2xl">
                {[{ id: null, label: 'Nenhuma' }, ...PROPORCOES].map(p => (
                  <button key={p.id ?? 'nenhuma'} type="button" onClick={() => setGuia(p.id)}
                    className={clsx(ITEM_DE_MENU, guia === p.id && 'text-lumos-yellow')}>
                    {p.label}
                  </button>
                ))}
                <label className="flex items-center gap-2 border-t border-lumos-border px-2 py-2 text-xs font-semibold">
                  <input type="checkbox" checked={mascara} onChange={e => setMascara(e.target.checked)} className="accent-lumos-yellow" />
                  Escurecer fora da guia
                </label>
              </div>
            </>
          )}
        </div>
        <button type="button" onClick={alternarTelaCheia} className={BOTAO} aria-label="Tela cheia" title="Tela cheia">
          <Maximize className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
