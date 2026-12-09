import { useEffect, useState } from 'react';
import { Loader2, Star, X } from 'lucide-react';
import { clsx } from 'clsx';
import Modal from '@/components/common/Modal';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/hooks/useAuth';
import { TAGS_SUGERIDAS, MAX_TAGS, adicionarTag, removerTag, tituloDoArquivo } from '@/lib/portfolio';
import { atualizarPortfolio, promoverParaPortfolio, type PortfolioRow } from '@/lib/portfolioDados';

export type AlvoDoPortfolio =
  | { modo: 'novo'; video_version_id: string; group_id: string | null; project_id: string | null; file_name: string }
  | { modo: 'editar'; item: PortfolioRow };

/**
 * Janela rápida de "Promover para portfólio" e de "Editar no portfólio".
 * Promover grava a VERSÃO aprovada que a pessoa está vendo (video_version_id); o link público nasce aqui.
 */
export default function PromoverPortfolioModal({ alvo, onClose, onSalvo }: {
  alvo: AlvoDoPortfolio | null;
  onClose: () => void;
  onSalvo: (row: PortfolioRow, criado: boolean) => void;
}) {
  const toast = useToast();
  const { profile } = useAuth();
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagTexto, setTagTexto] = useState('');
  const [mostrarCliente, setMostrarCliente] = useState(true);
  const [salvando, setSalvando] = useState(false);

  // Reinicia os campos toda vez que a janela abre para um vídeo.
  const chave = !alvo ? '' : alvo.modo === 'novo' ? `n:${alvo.video_version_id}` : `e:${alvo.item.id}`;
  useEffect(() => {
    if (!alvo) return;
    if (alvo.modo === 'novo') {
      setTitulo(tituloDoArquivo(alvo.file_name)); setDescricao(''); setTags([]); setMostrarCliente(true);
    } else {
      setTitulo(alvo.item.titulo); setDescricao(alvo.item.descricao || ''); setTags(alvo.item.tags || []); setMostrarCliente(alvo.item.mostrar_cliente);
    }
    setTagTexto(''); setSalvando(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  if (!alvo) return null;

  const confirmarTag = () => {
    if (!tagTexto.trim()) return;
    setTags(t => adicionarTag(t, tagTexto));
    setTagTexto('');
  };
  const sugestoes = TAGS_SUGERIDAS.filter(s => !tags.some(t => t.toLowerCase() === s.toLowerCase()));

  const salvar = async () => {
    if (salvando) return;
    const t = titulo.trim();
    if (!t) { toast.error('Dê um título ao vídeo.'); return; }
    // Tag digitada e não confirmada também vale.
    const tagsFinais = tagTexto.trim() ? adicionarTag(tags, tagTexto) : tags;
    const dados = { titulo: t, descricao: descricao.trim() || null, tags: tagsFinais, mostrar_cliente: mostrarCliente };
    setSalvando(true);
    if (alvo.modo === 'novo') {
      const r = await promoverParaPortfolio(
        { video_version_id: alvo.video_version_id, group_id: alvo.group_id, project_id: alvo.project_id }, dados, profile?.id ?? null);
      setSalvando(false);
      if (r.row) { toast.success('Vídeo no portfólio ✓'); onSalvo(r.row, true); onClose(); return; }
      toast.error(r.erro === 'ja_no_portfolio' ? 'Este vídeo já está no portfólio.' : 'Não foi possível promover o vídeo.');
      return;
    }
    const row = await atualizarPortfolio(alvo.item.id, dados);
    setSalvando(false);
    if (row) { toast.success('Portfólio atualizado ✓'); onSalvo(row, false); onClose(); return; }
    toast.error('Não foi possível salvar.');
  };

  const editando = alvo.modo === 'editar';

  return (
    <Modal
      isOpen
      onClose={salvando ? () => {} : onClose}
      title={editando ? 'Editar no portfólio' : 'Promover para portfólio'}
      size="md"
      portal
      fecharAoClicarFora={false}
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={salvando} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar</button>
          <button type="button" onClick={salvar} disabled={salvando || !titulo.trim()}
            className="btn-primary h-10 px-4 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50">
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Star className="w-3.5 h-3.5" />}
            {editando ? 'Salvar' : 'Promover'}
          </button>
        </>
      )}
    >
      <div className="space-y-4">
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary mb-1.5" htmlFor="pf-titulo">Título</label>
          <input id="pf-titulo" value={titulo} onChange={e => setTitulo(e.target.value)} maxLength={120} autoFocus
            className="input-lumos h-10 w-full text-sm" placeholder="Como o vídeo aparece para quem recebe o link" />
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary mb-1.5" htmlFor="pf-desc">Descrição <span className="normal-case font-medium">(opcional)</span></label>
          <textarea id="pf-desc" value={descricao} onChange={e => setDescricao(e.target.value)} rows={3} maxLength={600}
            className="input-lumos w-full text-sm py-2 resize-none" placeholder="Uma ou duas frases sobre o vídeo" />
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary mb-1.5" htmlFor="pf-tag">Tags</label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lumos border border-lumos-border bg-lumos-bg/40 p-2 focus-within:border-lumos-yellow/60">
            {tags.map(t => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full bg-lumos-yellow/15 border border-lumos-yellow/40 text-lumos-yellow text-[11px] font-bold pl-2.5 pr-1 py-0.5">
                {t}
                <button type="button" onClick={() => setTags(x => removerTag(x, t))} aria-label={`Remover ${t}`} className="rounded-full p-0.5 hover:bg-lumos-yellow/20"><X className="w-3 h-3" /></button>
              </span>
            ))}
            <input id="pf-tag" value={tagTexto} onChange={e => setTagTexto(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); confirmarTag(); }
                else if (e.key === 'Backspace' && !tagTexto && tags.length) setTags(x => x.slice(0, -1));
              }}
              onBlur={confirmarTag}
              disabled={tags.length >= MAX_TAGS}
              placeholder={tags.length >= MAX_TAGS ? 'Limite de tags' : tags.length ? 'Nova tag…' : 'Digite e tecle Enter'}
              className="flex-1 min-w-[110px] bg-transparent outline-none text-sm text-lumos-text-primary placeholder:text-lumos-text-secondary/60 h-6" />
          </div>
          {sugestoes.length > 0 && tags.length < MAX_TAGS && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {sugestoes.map(s => (
                <button key={s} type="button" onClick={() => setTags(t => adicionarTag(t, s))}
                  className="rounded-full border border-lumos-border text-lumos-text-secondary text-[11px] font-semibold px-2.5 py-0.5 hover:border-lumos-yellow/50 hover:text-lumos-text-primary">
                  + {s}
                </button>
              ))}
            </div>
          )}
        </div>

        <label className="flex items-start gap-3 cursor-pointer select-none rounded-lumos border border-lumos-border p-3">
          <button type="button" role="switch" aria-checked={mostrarCliente} onClick={() => setMostrarCliente(v => !v)}
            className={clsx('relative mt-0.5 h-5 w-9 flex-shrink-0 rounded-full transition-colors', mostrarCliente ? 'bg-lumos-yellow' : 'bg-lumos-text-secondary/30')}>
            <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', mostrarCliente ? 'left-[18px]' : 'left-0.5')} />
          </button>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-lumos-text-primary">Mostrar nome do cliente no link público</span>
            <span className="block text-[11px] text-lumos-text-secondary mt-0.5">Desligado, o link não revela para quem o vídeo foi feito.</span>
          </span>
        </label>
      </div>
    </Modal>
  );
}
