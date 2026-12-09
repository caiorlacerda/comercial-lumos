import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import Modal from '@/components/common/Modal';
import Select from '@/components/ui/Select';
import DatePicker from '@/components/ui/DatePicker';
import { OPCOES_PRIORIDADE, OPCOES_RESPONSAVEL, OPCOES_TIPO } from '@/components/home/pendencias/comum';
import { NOME, type Apelido, type CamposEditaveis, type PendenciaBase, type Prioridade, type Responsavel, type TipoPendencia } from '@/lib/sociosTodos';

const ROTULO = 'mb-1 block text-[10px] font-black uppercase tracking-wider text-lumos-text-secondary';

export default function EditarPendencia({ item, pegoPor, onSalvar, onExcluir, onFechar }: {
  /** Sem `responsavel` (lista pessoal) a janela não mostra o campo Responsável. */
  item: PendenciaBase & { responsavel?: Responsavel }; pegoPor?: Apelido;
  onSalvar: (campos: CamposEditaveis) => Promise<void>; onExcluir: () => void; onFechar: () => void;
}) {
  const [titulo, setTitulo] = useState(item.titulo);
  const [responsavel, setResponsavel] = useState<Responsavel>(item.responsavel ?? 'ambos');
  const [prioridade, setPrioridade] = useState<Prioridade>(item.prioridade);
  const [tipo, setTipo] = useState<TipoPendencia>(item.tipo);
  const [prazo, setPrazo] = useState<string | null>(item.prazo);
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    if (!titulo.trim() || salvando) return;
    setSalvando(true);
    await onSalvar({ titulo, responsavel, prioridade, tipo, prazo });
    setSalvando(false);
  };

  return (
    <Modal
      isOpen
      onClose={onFechar}
      title="Editar pendência"
      size="md"
      portal
      fecharAoClicarFora={false}
      footer={(
        <>
          <button type="button" onClick={onExcluir} className="mr-auto flex h-10 items-center gap-1.5 rounded-lumos px-3 text-xs font-bold text-red-500 transition-colors hover:bg-red-500/10">
            <Trash2 className="w-4 h-4" /> Excluir
          </button>
          <button type="button" onClick={onFechar} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar</button>
          <button type="button" onClick={salvar} disabled={!titulo.trim() || salvando} className="btn-primary h-10 px-4 text-xs font-bold">Salvar</button>
        </>
      )}
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="pendencia-texto" className={ROTULO}>Texto</label>
          <textarea
            id="pendencia-texto"
            rows={3}
            value={titulo}
            onChange={e => setTitulo(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void salvar(); } }}
            className="input-lumos w-full resize-none text-sm"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {item.responsavel && (
            <div className="min-w-0">
              <span className={ROTULO}>Responsável</span>
              <Select ariaLabel="Responsável" value={responsavel} onChange={v => setResponsavel(v as Responsavel)} options={OPCOES_RESPONSAVEL} className="input-lumos h-10 !min-w-0 text-xs" />
            </div>
          )}
          <div className="min-w-0">
            <span className={ROTULO}>Prioridade</span>
            <Select ariaLabel="Prioridade" value={prioridade} onChange={v => setPrioridade(v as Prioridade)} options={OPCOES_PRIORIDADE} className="input-lumos h-10 !min-w-0 text-xs" />
          </div>
          <div className="min-w-0">
            <span className={ROTULO}>Tipo</span>
            <Select ariaLabel="Tipo" value={tipo} onChange={v => setTipo(v as TipoPendencia)} options={OPCOES_TIPO} className="input-lumos h-10 !min-w-0 text-xs" />
          </div>
          <div className="min-w-0">
            <span className={ROTULO}>Prazo</span>
            <DatePicker value={prazo} onChange={setPrazo} placeholder="Sem prazo" align="right" className="w-full h-10 !min-w-0 text-xs" />
          </div>
        </div>
        {pegoPor && <p className="text-[11px] text-lumos-text-secondary">Pego por {NOME[pegoPor]}.</p>}
      </div>
    </Modal>
  );
}
