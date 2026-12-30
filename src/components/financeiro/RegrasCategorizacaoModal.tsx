import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import Modal from '@/components/common/Modal';
import Select from '@/components/ui/Select';
import { useConfirm } from '@/components/ui/useConfirm';
import { OPCOES_CATEGORIA_DESPESA } from '@/lib/categoriaDespesa';
import {
  lerValorBR, ordenarRegras, regraCasa, validarRegra,
  type FormularioDeRegra, type MovDaRegra, type Regra,
} from '@/lib/regrasCategorizacao';

export interface SugestaoDeRegra {
  contraparte?: string;
  sentido?: 'entrada' | 'saida';
  categoria_despesa?: string | null;
}

interface Props {
  onClose: () => void;
  projetos: { id: string; name: string }[];
  /** Movimentações que estão na tela, para mostrar com quantas a regra casa. */
  movs: MovDaRegra[];
  /** Preenche uma regra nova a partir de uma linha do extrato. */
  sugestao: SugestaoDeRegra | null;
  profileId: string | null;
}

type Formulario = FormularioDeRegra & { id: string | null; nome: string; sentido: '' | 'entrada' | 'saida'; ativa: boolean };

const vazio: Formulario = {
  id: null, nome: '', contraparte: '', padrao_descricao: '', sentido: '', valor_min: '', valor_max: '',
  categoria_despesa: '', project_id: '', prioridade: '100', ativa: true,
};

const brl = (v: number | string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v));
const campoDeValor = (v: number | string | null) => (v == null ? '' : Number(v).toFixed(2).replace('.', ','));

const paraFormulario = (r: Regra): Formulario => ({
  id: r.id, nome: r.nome ?? '', contraparte: r.contraparte ?? '', padrao_descricao: r.padrao_descricao ?? '',
  sentido: r.sentido ?? '', valor_min: campoDeValor(r.valor_min), valor_max: campoDeValor(r.valor_max),
  categoria_despesa: r.categoria_despesa ?? '', project_id: r.project_id ?? '', prioridade: String(r.prioridade), ativa: r.ativa,
});

const Rotulo = ({ texto, children }: { texto: string; children: React.ReactNode }) => (
  <label className="space-y-1 block">
    <span className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">{texto}</span>
    {children}
  </label>
);

export default function RegrasCategorizacaoModal({ onClose, projetos, movs, sugestao, profileId }: Props) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [regras, setRegras] = useState<Regra[] | null>(null);
  const [form, setForm] = useState<Formulario | null>(() => sugestao ? {
    ...vazio,
    contraparte: sugestao.contraparte ?? '',
    sentido: sugestao.sentido ?? '',
    categoria_despesa: sugestao.categoria_despesa ?? '',
  } : null);
  const [gravando, setGravando] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('regras_categorizacao').select('*');
    if (error) { toast.error(`Erro ao carregar as regras: ${error.message}`); setRegras([]); return; }
    setRegras(ordenarRegras((data ?? []) as Regra[]));
  }, [toast]);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nomeDoProjeto = (id: string) => projetos.find(p => p.id === id)?.name ?? 'projeto';

  // Com quantas movimentações da tela a regra em edição casa.
  const casadas = useMemo(() => {
    if (!form || (!form.contraparte.trim() && !form.padrao_descricao.trim())) return null;
    const rascunho = {
      contraparte: form.contraparte.trim() || null,
      padrao_descricao: form.padrao_descricao.trim() || null,
      sentido: form.sentido || null,
      valor_min: lerValorBR(form.valor_min),
      valor_max: lerValorBR(form.valor_max),
    };
    const todas = movs.filter(m => regraCasa(rascunho, m));
    return { total: todas.length, semCategoria: todas.filter(m => m.categoria_despesa == null && m.categoria_despesa_origem !== 'manual').length };
  }, [form, movs]);

  const salvar = async () => {
    if (!form || gravando) return;
    const erro = validarRegra(form);
    if (erro) { toast.error(erro); return; }
    const linha = {
      nome: form.nome.trim() || null,
      contraparte: form.contraparte.trim() || null,
      padrao_descricao: form.padrao_descricao.trim() || null,
      sentido: form.sentido || null,
      valor_min: lerValorBR(form.valor_min),
      valor_max: lerValorBR(form.valor_max),
      categoria_despesa: form.categoria_despesa || null,
      project_id: form.project_id || null,
      prioridade: Number(form.prioridade),
      ativa: form.ativa,
    };
    setGravando(true);
    const { error } = form.id
      ? await supabase.from('regras_categorizacao').update(linha).eq('id', form.id)
      : await supabase.from('regras_categorizacao').insert({ ...linha, created_by: profileId });
    setGravando(false);
    if (error) { toast.error(`Erro ao salvar a regra: ${error.message}`); return; }
    toast.success('Regra salva ✓');
    setForm(null);
    carregar();
  };

  const alternar = async (r: Regra) => {
    if (!r.ativa && !r.categoria_despesa && !r.project_id) {
      toast.error('Esta regra ficou sem o que preencher. Edite antes de ativar.');
      return;
    }
    const { error } = await supabase.from('regras_categorizacao').update({ ativa: !r.ativa }).eq('id', r.id);
    if (error) toast.error(`Erro: ${error.message}`);
    carregar();
  };

  const excluir = async (r: Regra) => {
    if (!await confirm({ title: 'Excluir regra', message: 'As movimentações já categorizadas continuam como estão.', confirmLabel: 'Excluir', danger: true })) return;
    const { error } = await supabase.from('regras_categorizacao').delete().eq('id', r.id);
    if (error) toast.error(`Erro ao excluir: ${error.message}`);
    carregar();
  };

  const muda = (patch: Partial<Formulario>) => setForm(f => (f ? { ...f, ...patch } : f));
  const resumo = (r: Regra) => [
    r.contraparte && `contraparte contém "${r.contraparte}"`,
    r.padrao_descricao && `descrição contém "${r.padrao_descricao}"`,
    r.sentido && (r.sentido === 'entrada' ? 'só entradas' : 'só saídas'),
    r.valor_min != null && `de ${brl(r.valor_min)}`,
    r.valor_max != null && `até ${brl(r.valor_max)}`,
  ].filter(Boolean).join(' · ');

  return (
    <Modal isOpen onClose={onClose} title="Regras de categorização" size="lg" fecharAoClicarFora={!form}>
      {dialog}
      {form ? (
        <div className="space-y-3">
          <Rotulo texto="Nome (opcional)">
            <input value={form.nome} onChange={e => muda({ nome: e.target.value })} className="input-lumos w-full h-10 text-sm" />
          </Rotulo>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Rotulo texto="Contraparte contém">
              <input value={form.contraparte} onChange={e => muda({ contraparte: e.target.value })} className="input-lumos w-full h-10 text-sm" />
            </Rotulo>
            <Rotulo texto="Descrição contém">
              <input value={form.padrao_descricao} onChange={e => muda({ padrao_descricao: e.target.value })}
                placeholder="Ex: Boleto pago" className="input-lumos w-full h-10 text-sm" />
            </Rotulo>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Rotulo texto="Sentido">
              <Select value={form.sentido} onChange={v => muda({ sentido: v as Formulario['sentido'] })} className="input-lumos w-full h-10 text-sm"
                options={[{ value: '', label: 'Entradas e saídas' }, { value: 'entrada', label: 'Só entradas' }, { value: 'saida', label: 'Só saídas' }]} />
            </Rotulo>
            <Rotulo texto="Valor de (R$)">
              <input value={form.valor_min} onChange={e => muda({ valor_min: e.target.value })} inputMode="decimal" className="input-lumos w-full h-10 text-sm" />
            </Rotulo>
            <Rotulo texto="Valor até (R$)">
              <input value={form.valor_max} onChange={e => muda({ valor_max: e.target.value })} inputMode="decimal" className="input-lumos w-full h-10 text-sm" />
            </Rotulo>
          </div>
          <p className="text-[11px] text-lumos-text-secondary">A faixa de valor ignora o sinal: vale o mesmo para entrada e saída.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Rotulo texto="Preencher categoria de despesa">
              <Select value={form.categoria_despesa} onChange={v => muda({ categoria_despesa: v })} className="input-lumos w-full h-10 text-sm"
                options={[{ value: '', label: 'Não preencher' }, ...OPCOES_CATEGORIA_DESPESA.slice(1)]} />
            </Rotulo>
            <Rotulo texto="Preencher projeto">
              <Select value={form.project_id} onChange={v => muda({ project_id: v })} className="input-lumos w-full h-10 text-sm" searchable
                searchPlaceholder="Buscar projeto…"
                options={[{ value: '', label: 'Não preencher' }, ...projetos.map(p => ({ value: p.id, label: p.name }))]} />
            </Rotulo>
          </div>
          <div className="grid grid-cols-2 gap-3 items-end">
            <Rotulo texto="Prioridade (menor vence)">
              <input value={form.prioridade} onChange={e => muda({ prioridade: e.target.value })} inputMode="numeric" className="input-lumos w-full h-10 text-sm" />
            </Rotulo>
            <label className="flex items-center gap-2 h-10 text-sm text-lumos-text-primary cursor-pointer">
              <input type="checkbox" checked={form.ativa} onChange={e => muda({ ativa: e.target.checked })} className="accent-lumos-yellow" />
              Regra ativa
            </label>
          </div>
          {casadas && (
            <p className="text-[11px] text-lumos-text-secondary">
              Casa com {casadas.total} movimentaç{casadas.total === 1 ? 'ão' : 'ões'} da tela ({casadas.semCategoria} ainda sem categoria).
            </p>
          )}
          <div className="flex gap-3 pt-1">
            <button onClick={() => setForm(null)} disabled={gravando} className="btn-secondary flex-1">Cancelar</button>
            <button onClick={salvar} disabled={gravando} className="btn-primary flex-1 disabled:opacity-60">Salvar regra</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <button onClick={() => setForm(vazio)} className="btn-primary h-10 px-4 text-xs flex items-center gap-2">
            <Plus className="w-4 h-4" /> Nova regra
          </button>
          {regras === null ? (
            <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-lumos-text-secondary" /></div>
          ) : regras.length === 0 ? (
            <p className="text-xs text-lumos-text-secondary text-center py-8">Nenhuma regra cadastrada.</p>
          ) : (
            <ul className="divide-y divide-lumos-border/50">
              {regras.map(r => (
                <li key={r.id} className={clsx('py-2 flex items-center gap-3', !r.ativa && 'opacity-60')}>
                  <input type="checkbox" checked={r.ativa} onChange={() => alternar(r)} aria-label="Regra ativa" className="accent-lumos-yellow cursor-pointer" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-lumos-text-primary truncate">
                      {r.nome || [r.categoria_despesa, r.project_id && nomeDoProjeto(r.project_id)].filter(Boolean).join(' · ') || 'Regra sem ação'}
                    </p>
                    <p className="text-[11px] text-lumos-text-secondary">
                      {resumo(r)} → {[r.categoria_despesa, r.project_id && nomeDoProjeto(r.project_id)].filter(Boolean).join(' · ') || 'nada'} (prioridade {r.prioridade})
                    </p>
                  </div>
                  <button onClick={() => setForm(paraFormulario(r))} title="Editar"
                    className="p-1.5 text-lumos-text-secondary hover:text-lumos-text-primary rounded-full"><Pencil className="w-3.5 h-3.5" /></button>
                  <button onClick={() => excluir(r)} title="Excluir"
                    className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded-full"><Trash2 className="w-3.5 h-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
