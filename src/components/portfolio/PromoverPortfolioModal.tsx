import { useEffect, useState } from 'react';
import { Loader2, Star } from 'lucide-react';
import Modal from '@/components/common/Modal';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/hooks/useAuth';
import { tituloDoArquivo } from '@/lib/portfolio';
import { TagsEditor, ToggleMostrarCliente } from './CamposDePortfolio';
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
    setSalvando(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  if (!alvo) return null;

  const salvar = async () => {
    if (salvando) return;
    const t = titulo.trim();
    if (!t) { toast.error('Dê um título ao vídeo.'); return; }
    const dados = { titulo: t, descricao: descricao.trim() || null, tags, mostrar_cliente: mostrarCliente };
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
          <TagsEditor tags={tags} onChange={setTags} />
        </div>

        <ToggleMostrarCliente valor={mostrarCliente} onChange={setMostrarCliente} />
      </div>
    </Modal>
  );
}
