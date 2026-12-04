import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import Select from '@/components/ui/Select';
import DatePicker from '@/components/ui/DatePicker';
import { OPCOES_PRIORIDADE, OPCOES_TIPO } from '@/components/home/pendencias/comum';
import { NOME, type CamposEditaveis, type Prioridade, type Responsavel, type TipoPendencia } from '@/lib/sociosTodos';

/** "+ Adicionar" do topo da coluna: abre uma linha de texto; o item já nasce com o responsável da coluna. */
export default function AdicionarPendencia({ responsavel, aberto, onAbrir, onFechar, onAdicionar }: {
  responsavel: Responsavel; aberto: boolean; onAbrir: () => void; onFechar: () => void;
  onAdicionar: (nova: CamposEditaveis) => Promise<boolean>;
}) {
  if (!aberto) {
    return (
      <button
        type="button"
        onClick={onAbrir}
        aria-label={`Adicionar em ${NOME[responsavel]}`}
        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lumos border border-dashed border-lumos-border text-xs font-bold text-lumos-text-secondary transition-colors hover:border-lumos-yellow hover:text-lumos-text-primary"
      >
        <Plus className="w-3.5 h-3.5" /> Adicionar
      </button>
    );
  }
  return <Formulario responsavel={responsavel} onFechar={onFechar} onAdicionar={onAdicionar} />;
}

function Formulario({ responsavel, onFechar, onAdicionar }: {
  responsavel: Responsavel; onFechar: () => void; onAdicionar: (nova: CamposEditaveis) => Promise<boolean>;
}) {
  const [titulo, setTitulo] = useState('');
  const [prioridade, setPrioridade] = useState<Prioridade>('media');
  const [tipo, setTipo] = useState<TipoPendencia>('fazer');
  const [prazo, setPrazo] = useState<string | null>(null);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const nova: CamposEditaveis = { titulo: titulo.trim(), responsavel, prioridade, tipo, prazo };
    if (!nova.titulo) return;
    // Limpa na hora, para dar para emendar o próximo; se o banco recusar, o que foi digitado volta.
    setTitulo(''); setPrioridade('media'); setTipo('fazer'); setPrazo(null);
    if (await onAdicionar(nova)) return;
    setTitulo(atual => atual || nova.titulo);
    setPrioridade(nova.prioridade); setTipo(nova.tipo); setPrazo(nova.prazo);
  };

  return (
    <form onSubmit={enviar} aria-label={`Nova pendência em ${NOME[responsavel]}`} className="space-y-1.5 rounded-lumos border border-lumos-yellow/60 p-2">
      <input
        autoFocus
        value={titulo}
        onChange={e => setTitulo(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') onFechar(); }}
        aria-label="Texto da pendência"
        placeholder="Digite e dê Enter"
        enterKeyHint="done"
        className="input-lumos h-9 w-full text-sm"
      />
      <div className="grid grid-cols-2 gap-1.5 md:grid-cols-1 lg:grid-cols-2 xl:grid-cols-3">
        <div className="min-w-0">
          <Select ariaLabel="Prioridade" value={prioridade} onChange={v => setPrioridade(v as Prioridade)} options={OPCOES_PRIORIDADE} className="input-lumos h-9 !min-w-0 !px-2 text-xs" />
        </div>
        <div className="min-w-0">
          <Select ariaLabel="Tipo" value={tipo} onChange={v => setTipo(v as TipoPendencia)} options={OPCOES_TIPO} className="input-lumos h-9 !min-w-0 !px-2 text-xs" />
        </div>
        <div className="col-span-2 min-w-0 md:col-span-1 lg:col-span-2 xl:col-span-1">
          <DatePicker value={prazo} onChange={setPrazo} placeholder="Prazo" align="right" className="w-full h-9 !min-w-0 !px-2 text-xs" />
        </div>
      </div>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onFechar} className="btn-secondary h-8 !px-3 !py-0 text-xs">Fechar</button>
        <button type="submit" disabled={!titulo.trim()} className="btn-primary h-8 !px-3 !py-0 text-xs">Adicionar</button>
      </div>
    </form>
  );
}
