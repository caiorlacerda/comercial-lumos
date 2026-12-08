import { AlertTriangle } from 'lucide-react';
import Modal from '@/components/common/Modal';

/** A confirmação de excluir uma ordem do dia: o mesmo texto e os mesmos botões da página geral (/ordem-do-dia). */
export default function ConfirmarExclusaoDeOrdem({ ordem, ocupado, onCancelar, onConfirmar }: {
  ordem: { codigo: string; titulo: string } | null;
  ocupado?: boolean;
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  return (
    <Modal isOpen={!!ordem} onClose={() => { if (!ocupado) onCancelar(); }} title="Excluir Ordem do Dia" camada="z-[300]" portal>
      <div className="space-y-4">
        <div className="flex gap-4 items-start">
          <div className="p-3 bg-red-500/10 rounded-full flex-shrink-0">
            <AlertTriangle className="w-6 h-6 text-red-500" />
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-lumos-text-primary font-bold">Confirma a exclusão?</p>
            {ordem && <p className="text-xs font-bold text-lumos-text-primary truncate">{ordem.codigo} · {ordem.titulo}</p>}
            <p className="text-xs text-lumos-text-secondary">
              Esta ação não pode ser desfeita. Os dados deste documento serão permanentemente removidos.
            </p>
          </div>
        </div>
        <div className="flex gap-3 pt-2">
          <button onClick={onCancelar} disabled={ocupado} className="btn-secondary flex-1">Cancelar</button>
          <button onClick={onConfirmar} disabled={ocupado}
            className="bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white font-bold py-2 px-4 rounded-lumos flex-1 transition-all">
            {ocupado ? 'Excluindo…' : 'Sim, Excluir'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
