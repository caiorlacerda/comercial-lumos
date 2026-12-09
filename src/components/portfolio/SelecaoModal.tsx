import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Film, Loader2, Plus, X } from 'lucide-react';
import Modal from '@/components/common/Modal';
import { capaDoStream } from '@/lib/videoThumb';
import { moverItem, type PortfolioItem } from '@/lib/portfolio';

/**
 * Criar ou editar uma seleção (um link com vários vídeos): título, nota opcional, vídeos e ordem.
 * `videosIniciais` já vem na ordem em que a pessoa clicou (criar) ou na ordem salva (editar).
 */
export default function SelecaoModal({ aberto, editando, titulo0, descricao0, videosIniciais, todos, miniaturas, salvando, onClose, onSalvar }: {
  aberto: boolean;
  editando: boolean;
  titulo0: string;
  descricao0: string;
  videosIniciais: string[];
  todos: PortfolioItem[];
  miniaturas: Record<string, string>;
  salvando: boolean;
  onClose: () => void;
  onSalvar: (dados: { titulo: string; descricao: string | null }, videoIds: string[]) => void;
}) {
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [ids, setIds] = useState<string[]>([]);

  useEffect(() => {
    if (!aberto) return;
    setTitulo(titulo0); setDescricao(descricao0); setIds(videosIniciais);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const porId = useMemo(() => new Map(todos.map(v => [v.id, v])), [todos]);
  const naSelecao = ids.map(id => porId.get(id)).filter((v): v is PortfolioItem => !!v);
  const disponiveis = todos.filter(v => !ids.includes(v.id));
  const capa = (v: PortfolioItem) => capaDoStream(v.stream_hls, v.stream_status) || miniaturas[v.video_version_id] || null;

  if (!aberto) return null;
  const podeSalvar = !!titulo.trim() && naSelecao.length > 0 && !salvando;

  const Mini = ({ v }: { v: PortfolioItem }) => (
    <div className="relative h-9 w-16 flex-shrink-0 overflow-hidden rounded bg-lumos-bg/70 flex items-center justify-center">
      <Film className="h-4 w-4 text-lumos-text-secondary/30" />
      {capa(v) && <img src={capa(v)!} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />}
    </div>
  );

  return (
    <Modal
      isOpen
      onClose={salvando ? () => {} : onClose}
      title={editando ? 'Editar seleção' : 'Criar link de seleção'}
      size="lg"
      portal
      fecharAoClicarFora={false}
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={salvando} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar</button>
          <button type="button" disabled={!podeSalvar}
            onClick={() => onSalvar({ titulo: titulo.trim(), descricao: descricao.trim() || null }, ids)}
            className="btn-primary h-10 px-4 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50">
            {salvando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {editando ? 'Salvar' : 'Criar e copiar link'}
          </button>
        </>
      )}
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="sel-titulo" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary">Título da seleção</label>
          <input id="sel-titulo" value={titulo} onChange={e => setTitulo(e.target.value)} maxLength={120} autoFocus
            className="input-lumos h-10 w-full text-sm" placeholder="Ex.: Lives e eventos para a Ótica Sol" />
        </div>
        <div>
          <label htmlFor="sel-desc" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary">Nota <span className="font-medium normal-case">(opcional)</span></label>
          <textarea id="sel-desc" value={descricao} onChange={e => setDescricao(e.target.value)} rows={2} maxLength={600}
            className="input-lumos w-full resize-none py-2 text-sm" placeholder="Aparece no topo da página, abaixo do título" />
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary">Vídeos na seleção ({naSelecao.length})</p>
          {naSelecao.length === 0 ? (
            <p className="rounded-lumos border border-dashed border-lumos-border p-4 text-center text-xs text-lumos-text-secondary">Escolha pelo menos um vídeo abaixo.</p>
          ) : (
            <ol className="divide-y divide-lumos-border/60 rounded-lumos border border-lumos-border">
              {naSelecao.map((v, i) => (
                <li key={v.id} className="flex items-center gap-2.5 px-2.5 py-2">
                  <span className="w-5 text-center text-[11px] font-black text-lumos-text-secondary">{i + 1}</span>
                  <Mini v={v} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-lumos-text-primary">{v.titulo}</span>
                  <button type="button" aria-label="Subir" disabled={i === 0} onClick={() => setIds(l => moverItem(l, i, i - 1))}
                    className="rounded p-1.5 text-lumos-text-secondary hover:bg-lumos-text-secondary/10 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label="Descer" disabled={i === naSelecao.length - 1} onClick={() => setIds(l => moverItem(l, i, i + 1))}
                    className="rounded p-1.5 text-lumos-text-secondary hover:bg-lumos-text-secondary/10 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label="Tirar da seleção" onClick={() => setIds(l => l.filter(x => x !== v.id))}
                    className="rounded p-1.5 text-red-400 hover:bg-red-500/10"><X className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ol>
          )}
        </div>

        {disponiveis.length > 0 && (
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-lumos-text-secondary">Adicionar do portfólio</p>
            <ul className="max-h-48 divide-y divide-lumos-border/60 overflow-y-auto rounded-lumos border border-lumos-border custom-scrollbar">
              {disponiveis.map(v => (
                <li key={v.id}>
                  <button type="button" onClick={() => setIds(l => [...l, v.id])}
                    className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-lumos-text-secondary/[0.05]">
                    <Mini v={v} />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-lumos-text-primary">{v.titulo}</span>
                    <Plus className="h-4 w-4 flex-shrink-0 text-lumos-yellow" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
