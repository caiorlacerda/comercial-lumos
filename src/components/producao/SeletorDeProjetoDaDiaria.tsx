import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import Select from '@/components/ui/Select';
import { formatBudgetCode } from '@/utils/formatters';
import { opcoesDeProjeto, type ProjetoDaLista } from '@/lib/projetosParaDiaria';

/**
 * Projeto de uma diária nova criada fora do projeto (Agenda). Obrigatório, com busca, só projetos ativos;
 * "Mostrar encerrados" inclui os concluídos (útil para testes). Quem lista é o banco, com a RLS de quem está
 * logado: só aparece o que a pessoa já enxerga.
 */
interface Props {
  value: string | null;
  onChange: (id: string | null) => void;
}

export default function SeletorDeProjetoDaDiaria({ value, onChange }: Props) {
  const [projetos, setProjetos] = useState<ProjetoDaLista[] | null>(null);
  const [erro, setErro] = useState(false);
  const [encerrados, setEncerrados] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const r = await supabase.from('projects').select('id, name, code, status, clients(name)')
        .in('status', ['ativo', 'concluido']).order('name');
      if (!vivo) return;
      if (r.error) { setErro(true); setProjetos([]); return; }
      setProjetos(((r.data as any[]) || []).map(p => ({
        id: p.id, name: p.name, code: p.code, status: p.status,
        cliente: (Array.isArray(p.clients) ? p.clients[0]?.name : p.clients?.name) ?? null,
      })));
    })();
    return () => { vivo = false; };
  }, []);

  const opcoes = useMemo(
    () => opcoesDeProjeto(projetos || [], encerrados, value, formatBudgetCode),
    [projetos, encerrados, value],
  );
  const temEncerrados = (projetos || []).some(p => p.status === 'concluido');

  return (
    <div>
      <label className="text-[10px] font-black text-lumos-text-secondary uppercase tracking-widest">
        Projeto <span className="text-red-400">*</span>
      </label>
      <Select value={value || ''} onChange={v => onChange(v || null)} searchable
        searchPlaceholder="Buscar projeto, código ou cliente…"
        placeholder={projetos === null ? 'Carregando projetos…' : 'Escolha o projeto da diária'}
        ariaLabel="Projeto da diária"
        className="input-lumos w-full h-10 mt-1 text-sm" options={opcoes} />
      {erro && <p className="text-[11px] text-red-400 mt-1">Não foi possível carregar os projetos. Feche e abra de novo.</p>}
      {temEncerrados && (
        <label className="mt-1.5 inline-flex items-center gap-2 text-[11px] text-lumos-text-secondary cursor-pointer select-none">
          <input type="checkbox" checked={encerrados} onChange={e => setEncerrados(e.target.checked)} />
          Mostrar projetos encerrados
        </label>
      )}
    </div>
  );
}
