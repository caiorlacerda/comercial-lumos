import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Clock, Film, Loader2, Play } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import PaginaPublica, { MONO, SERIF, CARTAO_VIDRO } from '@/components/publico/PaginaPublica';
import PlayerPortfolio from '@/components/portfolio/PlayerPortfolio';
import { capaDoStream } from '@/lib/videoThumb';
import { formatarDuracao, slugValido, type SelecaoPublica, type VideoPublico } from '@/lib/portfolio';

/**
 * Páginas PÚBLICAS do portfólio (sem login): /portfolio/:slug (um vídeo) e /portfolio/selecao/:slug (uma seleção).
 * Só consomem as duas RPCs get_portfolio_*_publica, que devolvem dados limpos: nada de comentário, histórico de
 * revisão ou dado interno. Sempre no visual escuro das páginas públicas da Lumos.
 */
type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'nao_encontrado' }
  | { tipo: 'video'; video: VideoPublico }
  | { tipo: 'selecao'; selecao: SelecaoPublica };

const capa = (v: VideoPublico) => capaDoStream(v.stream_hls, v.stream_hls ? 'pronto' : null) || v.thumb_url || null;
const dataLonga = (s: string) => new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });

export default function PortfolioPublico({ tipo }: { tipo: 'video' | 'selecao' }) {
  const { slug } = useParams();
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [ativo, setAtivo] = useState(0);

  // Link de divulgação, não de busca: pede aos buscadores para não indexarem.
  useEffect(() => {
    const m = document.createElement('meta');
    m.name = 'robots'; m.content = 'noindex, nofollow';
    document.head.appendChild(m);
    return () => { m.remove(); };
  }, []);

  useEffect(() => {
    let vivo = true;
    setEstado({ tipo: 'carregando' }); setAtivo(0);
    if (!slugValido(slug)) { setEstado({ tipo: 'nao_encontrado' }); return; }
    (async () => {
      const { data, error } = tipo === 'video'
        ? await supabase.rpc('get_portfolio_video_publico', { p_slug: slug })
        : await supabase.rpc('get_portfolio_selecao_publica', { p_slug: slug });
      if (!vivo) return;
      if (error || !data || !(data as any).id) { setEstado({ tipo: 'nao_encontrado' }); return; }
      setEstado(tipo === 'video' ? { tipo: 'video', video: data as VideoPublico } : { tipo: 'selecao', selecao: data as SelecaoPublica });
    })();
    return () => { vivo = false; };
  }, [slug, tipo]);

  const videoAtual: VideoPublico | null = useMemo(() => {
    if (estado.tipo === 'video') return estado.video;
    if (estado.tipo === 'selecao') return estado.selecao.videos[ativo] || null;
    return null;
  }, [estado, ativo]);

  useEffect(() => {
    const t = estado.tipo === 'selecao' ? estado.selecao.titulo : estado.tipo === 'video' ? estado.video.titulo : null;
    document.title = t ? `${t} · Produtora Lumos` : 'Portfólio · Produtora Lumos';
  }, [estado]);

  if (estado.tipo === 'carregando') {
    return (
      <PaginaPublica>
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-white/70" /></div>
      </PaginaPublica>
    );
  }

  if (estado.tipo === 'nao_encontrado' || (estado.tipo === 'selecao' && estado.selecao.videos.length === 0)) {
    return (
      <PaginaPublica rodape="Portfólio">
        <div className={`${CARTAO_VIDRO} px-6 py-10 text-center`}>
          <Film className="mx-auto mb-4 h-8 w-8 text-white/60" />
          <h1 className="text-[34px] leading-tight" style={{ fontFamily: SERIF }}>Link não encontrado</h1>
          <p className="mx-auto mt-3 max-w-sm text-[15px] text-white/75">
            Este link pode ter sido removido ou digitado de forma incorreta. Peça um novo link a quem enviou.
          </p>
        </div>
      </PaginaPublica>
    );
  }

  const v = videoAtual!;
  const razao = v.width && v.height ? v.width / v.height : 16 / 9;
  const dur = formatarDuracao(v.duration_ms);
  const selecao = estado.tipo === 'selecao' ? estado.selecao : null;

  return (
    <PaginaPublica largura="max-w-5xl" rodape={selecao ? 'Seleção de vídeos' : 'Portfólio'}>
      {selecao && (
        <div className="mb-6">
          <p className="mb-2 text-[11px] uppercase tracking-[3px] text-[#d5d3d0]" style={{ fontFamily: MONO }}>Seleção · {dataLonga(selecao.criado_em)}</p>
          <h1 className="text-[38px] leading-[1.05] sm:text-[52px]" style={{ fontFamily: SERIF }}>{selecao.titulo}</h1>
          {selecao.descricao && <p className="mt-3 max-w-2xl whitespace-pre-line text-[15px] leading-relaxed text-white/80">{selecao.descricao}</p>}
        </div>
      )}

      <div className={`${CARTAO_VIDRO} overflow-hidden`}>
        <div className="bg-black">
          <PlayerPortfolio key={v.id} hls={v.stream_hls} poster={capa(v)}
            autoPlay={!!selecao && ativo > 0}
            razao={razao} className="mx-auto w-full" />
        </div>
        <div className="p-5 sm:p-6">
          {v.cliente_nome && (
            <p className="mb-2 text-[11px] uppercase tracking-[3px] text-[#d5d3d0]" style={{ fontFamily: MONO }}>{v.cliente_nome}</p>
          )}
          {selecao ? (
            <h2 className="text-[28px] leading-tight sm:text-[34px]" style={{ fontFamily: SERIF }}>{v.titulo}</h2>
          ) : (
            <h1 className="text-[34px] leading-tight sm:text-[44px]" style={{ fontFamily: SERIF }}>{v.titulo}</h1>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {dur && (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-white/70" style={{ fontFamily: MONO }}>
                <Clock className="h-3.5 w-3.5" /> {dur}
              </span>
            )}
            {v.tags.map(t => (
              <span key={t} className="rounded-full border border-white/[0.22] px-3 py-1 text-[11px] uppercase tracking-[2px] text-white/85" style={{ fontFamily: MONO }}>{t}</span>
            ))}
          </div>
          {v.descricao && <p className="mt-4 max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-white/80">{v.descricao}</p>}
        </div>
      </div>

      {selecao && selecao.videos.length > 1 && (
        <section className="mt-8" aria-label="Vídeos da seleção">
          <p className="mb-3 text-[11px] uppercase tracking-[3px] text-[#d5d3d0]" style={{ fontFamily: MONO }}>
            {selecao.videos.length} vídeos nesta seleção
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {selecao.videos.map((x, i) => {
              const d = formatarDuracao(x.duration_ms);
              return (
                <li key={x.id}>
                  <button type="button" onClick={() => { setAtivo(i); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    aria-current={i === ativo}
                    className={clsx(`${CARTAO_VIDRO} group block w-full overflow-hidden text-left transition`,
                      i === ativo ? 'border-[#efc700] ring-1 ring-[#efc700]' : 'hover:border-white/50')}>
                    <span className="relative flex aspect-video items-center justify-center bg-black/60">
                      <Film className="h-7 w-7 text-white/30" />
                      {capa(x) && <img src={capa(x)!} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />}
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/25">
                        <span className={clsx('flex h-10 w-10 items-center justify-center rounded-full bg-[#efc700] text-[#161616] transition-opacity', i === ativo ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}>
                          <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                        </span>
                      </span>
                      {d && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ fontFamily: MONO }}>{d}</span>}
                    </span>
                    <span className="block p-3">
                      <span className="block truncate text-[13.5px] font-semibold">{x.titulo}</span>
                      {x.cliente_nome && <span className="mt-0.5 block truncate text-[11px] text-white/60">{x.cliente_nome}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </PaginaPublica>
  );
}
