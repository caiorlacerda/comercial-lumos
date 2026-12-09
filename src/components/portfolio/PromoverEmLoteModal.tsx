import { useEffect, useState } from 'react';
import { Loader2, Star } from 'lucide-react';
import Modal from '@/components/common/Modal';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/hooks/useAuth';
import { tituloDoArquivo } from '@/lib/portfolio';
import { promoverParaPortfolio } from '@/lib/portfolioDados';
import { TagsEditor, ToggleMostrarCliente } from './CamposDePortfolio';

export interface VideoParaPromover {
  video_version_id: string;
  group_id: string | null;
  project_id: string | null;
  file_name: string;
}

/**
 * Promover vários vídeos aprovados de uma vez: tags em comum, o mesmo ajuste de "mostrar cliente" e um
 * título por vídeo (já limpo do nome do arquivo, editável). Cada vídeo ganha o próprio link.
 * Se algum falhar, os que deram certo saem da lista e os que falharam ficam para tentar de novo.
 */
export default function PromoverEmLoteModal({ videos, ignorados, onClose, onConcluido }: {
  videos: VideoParaPromover[] | null;
  ignorados: number;
  onClose: () => void;
  /** Chamado a cada rodada com quantos entraram no portfólio (para atualizar selos); fecha quando todos entraram. */
  onConcluido: (promovidos: number, todos: boolean) => void;
}) {
  const toast = useToast();
  const { profile } = useAuth();
  const [lista, setLista] = useState<(VideoParaPromover & { titulo: string })[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [mostrarCliente, setMostrarCliente] = useState(true);
  const [salvando, setSalvando] = useState(false);

  const chave = videos ? videos.map(v => v.video_version_id).join('|') : '';
  useEffect(() => {
    if (!videos) return;
    setLista(videos.map(v => ({ ...v, titulo: tituloDoArquivo(v.file_name) })));
    setTags([]); setMostrarCliente(true); setSalvando(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  if (!videos) return null;
  const semTitulo = lista.some(v => !v.titulo.trim());

  const confirmar = async () => {
    if (salvando || semTitulo || !lista.length) return;
    setSalvando(true);
    const falhas: typeof lista = [];
    let promovidos = 0;
    for (const v of lista) {
      const r = await promoverParaPortfolio(
        { video_version_id: v.video_version_id, group_id: v.group_id, project_id: v.project_id },
        { titulo: v.titulo.trim(), descricao: null, tags, mostrar_cliente: mostrarCliente },
        profile?.id ?? null,
      );
      if (r.row || r.erro === 'ja_no_portfolio') promovidos++; // já estava lá: o resultado é o mesmo
      else falhas.push(v);
    }
    setSalvando(false);
    if (!falhas.length) {
      toast.success(`${promovidos} ${promovidos === 1 ? 'vídeo promovido' : 'vídeos promovidos'} ao portfólio ✓`);
      onConcluido(promovidos, true);
      onClose();
      return;
    }
    setLista(falhas);
    toast.error(`${promovidos} promovidos e ${falhas.length} não deram certo. Os que falharam continuam na lista: tente de novo.`);
    onConcluido(promovidos, false);
  };

  return (
    <Modal
      isOpen
      onClose={salvando ? () => {} : onClose}
      title="Promover em lote para o portfólio"
      size="lg"
      portal
      fecharAoClicarFora={false}
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={salvando} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar</button>
          <button type="button" onClick={confirmar} disabled={salvando || semTitulo || !lista.length}
            className="btn-primary h-10 px-4 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50">
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Star className="w-3.5 h-3.5" />}
            Promover {lista.length} {lista.length === 1 ? 'vídeo' : 'vídeos'}
          </button>
        </>
      )}
    >
      <div className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-lumos-text-primary">
            {lista.length} {lista.length === 1 ? 'vídeo aprovado será promovido' : 'vídeos aprovados serão promovidos'}
          </p>
          {ignorados > 0 && (
            <p className="mt-1 text-[11.5px] text-lumos-text-secondary">
              {ignorados} {ignorados === 1 ? 'vídeo selecionado foi ignorado' : 'vídeos selecionados foram ignorados'}: não {ignorados === 1 ? 'está aprovado' : 'estão aprovados'} ou já {ignorados === 1 ? 'está' : 'estão'} no portfólio.
            </p>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary mb-1.5" htmlFor="lote-tag">Tags em comum <span className="normal-case font-medium">(opcional)</span></label>
          <TagsEditor tags={tags} onChange={setTags} id="lote-tag" />
        </div>

        <ToggleMostrarCliente valor={mostrarCliente} onChange={setMostrarCliente} />

        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary">Títulos</p>
          <ul className="max-h-60 divide-y divide-lumos-border/60 overflow-y-auto rounded-lumos border border-lumos-border custom-scrollbar">
            {lista.map((v, i) => (
              <li key={v.video_version_id} className="px-2.5 py-1.5">
                <input value={v.titulo} maxLength={120} aria-label={`Título do vídeo ${i + 1}`}
                  onChange={e => setLista(l => l.map(x => x.video_version_id === v.video_version_id ? { ...x, titulo: e.target.value } : x))}
                  className="w-full bg-transparent text-[13px] text-lumos-text-primary outline-none py-1 focus:text-lumos-yellow" />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
