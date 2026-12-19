import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { dicaDosAcessos, horarioDeBrasilia, type ResumoDosAcessos } from '@/lib/acessosDaRevisao';

/** Quem informou o nome ao abrir o link do cliente deste vídeo. Só a administração chega aqui (o painel decide). */
export default function AcessosDoLinkModal({ titulo, resumo, onClose }: { titulo: string; resumo: ResumoDosAcessos; onClose: () => void }) {
  useEffect(() => {
    const fecha = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', fecha);
    return () => window.removeEventListener('keydown', fecha);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[400] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Acessos ao link do cliente"
        className="w-full sm:max-w-md max-h-[85vh] flex flex-col bg-lumos-surface border border-lumos-border rounded-t-2xl sm:rounded-lumos shadow-2xl pb-[env(safe-area-inset-bottom)]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-lumos-border">
          <div className="min-w-0">
            <h2 className="text-sm font-black text-lumos-text-primary">Acessos ao link do cliente</h2>
            <p className="text-[11px] text-lumos-text-secondary truncate" title={titulo}>{titulo}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-1.5 rounded-full border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-lumos-border">
          <p className="text-xs font-bold text-lumos-text-primary" data-testid="resumo-acessos">{dicaDosAcessos(resumo)}</p>
          <p className="text-[11px] text-lumos-text-secondary mt-1">
            Cada registro é uma vez que alguém informou nome e e-mail ao abrir o link. Os dados são digitados pelo visitante: podem se repetir,
            ser da equipe ou ser de teste, e quem saiu antes de se identificar não aparece. Acessos antigos não têm e-mail.
          </p>
        </div>

        <ul className="overflow-y-auto custom-scrollbar divide-y divide-lumos-border/60">
          {resumo.lista.map(a => (
            <li key={a.id} className="flex items-baseline justify-between gap-3 px-5 py-2">
              <span className="min-w-0">
                <span className="block text-sm text-lumos-text-primary break-words">{a.nome}</span>
                {a.email && <span className="block text-[11px] text-lumos-text-secondary break-all" data-testid="email-do-acesso">{a.email}</span>}
              </span>
              <span className="text-[11px] text-lumos-text-secondary whitespace-nowrap tabular-nums">{horarioDeBrasilia(a.quando)}</span>
            </li>
          ))}
          {resumo.lista.length === 0 && <li className="px-5 py-6 text-sm text-lumos-text-secondary text-center">Ninguém informou o nome neste link ainda.</li>}
        </ul>
        <p className="px-5 py-2 text-[10px] text-lumos-text-secondary border-t border-lumos-border">Horários de Brasília. Inclui links antigos e revogados deste vídeo.</p>
      </div>
    </div>,
    document.body,
  );
}
