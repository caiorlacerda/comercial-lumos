import { useRef } from 'react';
import { Film } from 'lucide-react';
import { useVideoFonte } from '@/hooks/useVideoFonte';

/**
 * Player HLS do portfólio (o mesmo caminho da CDN da Revisão: hls.js, qualidade automática ou escolhida).
 * Sem manifesto pronto (cópia ainda no Stream) mostra um aviso em vez de tela preta.
 * Troque o `key` ao trocar de vídeo, para o player nascer do zero.
 */
export default function PlayerPortfolio({ hls, poster, autoPlay, className, razao }: {
  hls: string | null | undefined;
  poster?: string | null;
  autoPlay?: boolean;
  className?: string;
  /** Largura ÷ altura do vídeo. Sem ela o player usa o que o `className` definir. A altura nunca passa de 75% da tela. */
  razao?: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const { qualidades, qualidadeAtual, trocarQualidade } = useVideoFonte(ref, hls, '');

  const estilo = razao ? { aspectRatio: String(razao), maxHeight: '75dvh' } : undefined;

  if (!hls) {
    return (
      <div style={estilo} className={`flex flex-col items-center justify-center gap-2 bg-black text-white/70 ${className || ''}`}>
        <Film className="h-8 w-8 opacity-50" />
        <p className="text-sm">Este vídeo ainda está sendo preparado.</p>
      </div>
    );
  }

  return (
    <div style={estilo} className={`relative bg-black ${className || ''}`}>
      <video ref={ref} controls playsInline preload="metadata" autoPlay={autoPlay} poster={poster || undefined}
        controlsList="nodownload" onContextMenu={e => e.preventDefault()}
        className="h-full w-full bg-black object-contain" />
      {qualidades.length > 1 && (
        <select aria-label="Qualidade do vídeo" value={qualidadeAtual} onChange={e => trocarQualidade(Number(e.target.value))}
          className="absolute right-3 top-3 rounded-md border border-white/20 bg-black/60 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur focus:outline-none">
          <option value={-1}>Auto</option>
          {qualidades.map(q => <option key={q.id} value={q.id}>{q.rotulo}</option>)}
        </select>
      )}
    </div>
  );
}
