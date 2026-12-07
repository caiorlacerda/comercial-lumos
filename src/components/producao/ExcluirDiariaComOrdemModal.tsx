import { AlertTriangle } from 'lucide-react';
import Modal from '@/components/common/Modal';
import { textosDaPergunta, type OrdemResumo } from '@/lib/textosExclusaoDeOrdem';

/** Excluir uma diária que tem ordem do dia: excluir as duas, só a diária ou cancelar. */
export default function ExcluirDiariaComOrdemModal({ nomeDaDiaria, ordens, ocupado, onAmbas, onSoDiaria, onCancelar }: {
  nomeDaDiaria: string;
  ordens: OrdemResumo[] | null;
  ocupado?: boolean;
  onAmbas: () => void;
  onSoDiaria: () => void;
  onCancelar: () => void;
}) {
  const t = textosDaPergunta(ordens?.length || 1);
  return (
    <Modal isOpen={!!ordens} onClose={() => { if (!ocupado) onCancelar(); }} title="Excluir diária" camada="z-[300]" portal>
      <div className="space-y-4">
        <div className="flex gap-4 items-start">
          <div className="p-3 bg-red-500/10 rounded-full flex-shrink-0">
            <AlertTriangle className="w-6 h-6 text-red-500" />
          </div>
          <div className="space-y-2 min-w-0">
            <p className="text-xs text-lumos-text-secondary truncate">Diária “{nomeDaDiaria}”</p>
            <p className="text-lumos-text-primary font-bold">{t.pergunta}</p>
            <ul className="space-y-0.5">
              {(ordens || []).map(o => (
                <li key={o.id} className="text-xs font-bold text-lumos-text-primary truncate">{o.codigo} · {o.titulo}</li>
              ))}
            </ul>
            <p className="text-xs text-lumos-text-secondary">
              Excluir a ordem não pode ser desfeito. {t.nota}
            </p>
          </div>
        </div>
        <div className="flex flex-col-reverse sm:flex-row gap-2 pt-2">
          <button onClick={onCancelar} disabled={ocupado} className="btn-secondary flex-1">Cancelar</button>
          <button onClick={onSoDiaria} disabled={ocupado} className="btn-secondary flex-1">{t.soDiaria}</button>
          <button onClick={onAmbas} disabled={ocupado}
            className="bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white font-bold py-2 px-4 rounded-lumos flex-1 transition-all">
            {ocupado ? 'Excluindo…' : t.ambas}
          </button>
        </div>
      </div>
    </Modal>
  );
}
