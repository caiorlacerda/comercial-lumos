import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBarraDeCarregamento } from '@/lib/progressoDeCarregamento';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import { AlertTriangle, Info, Loader2, Save } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import Select from '@/components/ui/Select';
import { hojeLocalISO } from '@/lib/dataSemHora';
import {
  HORIZONTES, INDICADORES, INDICADOR_LABEL, gradeVazia, gradeParaLinhas, janelaDoHorizonte, listarReferencias,
  margemEsperada, montarGrade, primeiroDiaDoMes, referenciaAnterior, rotuloMes, ehTabelaInexistente,
  type Grade, type Horizonte, type Indicador, type LinhaMeta,
} from '@/lib/metasHorizonte';

/**
 * METAS — quadro independente (reforma do Financeiro: "Meta > nenhum").
 * Não lê Movimentações, Contas nem Projetos: é a expectativa da Lumos para os próximos 3, 6 e 12 meses em três
 * indicadores (nº de projetos, faturamento e lucro), digitada à mão e guardada em metas_horizonte.
 */

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(v);

// Campo de moeda em reais: digita só números e a máscara cuida das casas (mesmo padrão de Contas).
function CampoMoeda({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const formatado = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  return (
    <input
      type="text" inputMode="numeric" disabled={disabled}
      className="input-lumos w-full h-10 text-right font-bold disabled:opacity-50"
      value={formatado}
      onChange={e => {
        const digitos = e.target.value.replace(/\D/g, '');
        onChange(digitos ? parseInt(digitos, 10) / 100 : 0);
      }}
    />
  );
}

export default function FinanceiroMetas() {
  const toast = useToast();
  // O objeto do toast muda a cada render do provider; a ref evita refazer a consulta quando um aviso aparece.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const { profile } = useAuth();
  const hoje = hojeLocalISO();
  const [loading, setLoading] = useState(true);
  useBarraDeCarregamento(loading);
  const [indisponivel, setIndisponivel] = useState(false);
  const [linhas, setLinhas] = useState<LinhaMeta[]>([]);
  const [referencia, setReferencia] = useState(primeiroDiaDoMes(hoje));
  const [grade, setGrade] = useState<Grade>(gradeVazia());
  const [copiadoDe, setCopiadoDe] = useState<string | null>(null);
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('metas_horizonte')
      .select('referencia, horizonte_meses, indicador, valor');
    if (error) {
      if (ehTabelaInexistente(error)) {
        // Migration 2026121700 ainda não aplicada neste ambiente: quadro vazio e desabilitado, com aviso.
        console.warn('[Metas] metas_horizonte ainda não existe neste ambiente (migration 2026121700 pendente).');
        setIndisponivel(true);
        setLinhas([]);
      } else {
        console.error('[Metas] erro ao carregar metas_horizonte:', error.message);
        toastRef.current.error('Não consegui carregar as metas.');
      }
      setLoading(false);
      return;
    }
    setIndisponivel(false);
    setLinhas((data as LinhaMeta[]) || []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const referenciasComDados = useMemo(() => [...new Set(linhas.map(l => primeiroDiaDoMes(l.referencia)))], [linhas]);
  const opcoes = useMemo(
    () => listarReferencias(referenciasComDados, primeiroDiaDoMes(hoje)).map(r => ({ value: r, label: rotuloMes(r) })),
    [referenciasComDados, hoje],
  );

  // Ao trocar de referência (ou recarregar do banco): mostra o que está salvo; se a referência está vazia,
  // pré-preenche com a anterior mais recente (sem gravar) e avisa.
  useEffect(() => {
    const dela = linhas.filter(l => primeiroDiaDoMes(l.referencia) === referencia);
    if (dela.length > 0) {
      setGrade(montarGrade(dela));
      setCopiadoDe(null);
    } else {
      const anterior = referenciaAnterior(referenciasComDados, referencia);
      if (anterior) {
        setGrade(montarGrade(linhas.filter(l => primeiroDiaDoMes(l.referencia) === anterior)));
        setCopiadoDe(anterior);
      } else {
        setGrade(gradeVazia());
        setCopiadoDe(null);
      }
    }
    setSujo(false);
  }, [linhas, referencia, referenciasComDados]);

  const mudar = (indicador: Indicador, h: Horizonte, valor: number) => {
    setGrade(g => ({ ...g, [indicador]: { ...g[indicador], [h]: valor } }));
    setSujo(true);
  };

  const salvar = async () => {
    if (indisponivel) return;
    setSalvando(true);
    const { error } = await supabase
      .from('metas_horizonte')
      .upsert(gradeParaLinhas(referencia, grade, profile?.id ?? null), { onConflict: 'referencia,horizonte_meses,indicador' });
    setSalvando(false);
    if (error) {
      if (ehTabelaInexistente(error)) { setIndisponivel(true); return; }
      toast.error(`Não foi possível salvar: ${error.message}`);
      return;
    }
    toast.success('Metas salvas ✓');
    await load();
  };

  const desabilitado = indisponivel || loading;

  return (
    <div className="space-y-5 font-work-sans">
      <div>
        <h1 className="text-2xl font-bold text-lumos-text-primary tracking-tight">Metas</h1>
        <p className="text-lumos-text-secondary text-sm">
          O que a Lumos espera para os próximos 3, 6 e 12 meses. É um quadro à parte: não se mistura com Movimentações nem com Projetos.
        </p>
      </div>

      {indisponivel && (
        <div className="card p-4 flex items-start gap-3 border-amber-500/30 bg-amber-500/5">
          <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-lumos-text-primary">
            Metas indisponíveis: a migration 2026121700 ainda não foi aplicada neste ambiente.
          </p>
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-bold uppercase tracking-widest text-lumos-text-secondary">Plano de</span>
        <Select
          className="input-lumos h-10 px-4 text-sm min-w-[140px]"
          value={referencia}
          onChange={v => setReferencia(v)}
          options={opcoes}
          disabled={desabilitado}
          ariaLabel="Mês em que o plano começa"
        />
        <span className="text-[11px] text-lumos-text-secondary">mês em que o plano começa</span>
      </div>

      {copiadoDe && !indisponivel && (
        <div className="flex items-center gap-2 text-xs text-lumos-text-secondary bg-lumos-yellow/10 border border-lumos-yellow/30 rounded-lumos px-3 py-2">
          <Info className="w-3.5 h-3.5 text-lumos-yellow flex-shrink-0" />
          Copiado de {rotuloMes(copiadoDe)}; salve para confirmar.
        </div>
      )}

      {loading ? (
        <EsqueletoItens n={3} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left min-w-[640px]">
            <thead>
              <tr className="bg-lumos-text-primary/5 border-b border-lumos-border text-[10px] font-bold text-lumos-text-secondary uppercase">
                <th className="px-5 py-4 w-[200px]">Indicador</th>
                {HORIZONTES.map(h => (
                  <th key={h} className="px-5 py-4 text-right">
                    <div className="text-lumos-text-primary text-xs">{h} meses</div>
                    <div className="normal-case font-semibold tracking-normal">{janelaDoHorizonte(referencia, h).rotulo}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-lumos-border">
              {INDICADORES.map(ind => (
                <tr key={ind}>
                  <td className="px-5 py-3 text-sm font-bold text-lumos-text-primary">{INDICADOR_LABEL[ind]}</td>
                  {HORIZONTES.map(h => (
                    <td key={h} className="px-5 py-3">
                      {ind === 'projetos' ? (
                        <input
                          type="number" min={0} step={1} inputMode="numeric" disabled={desabilitado}
                          className="input-lumos w-full h-10 text-right font-bold disabled:opacity-50"
                          value={grade.projetos[h] || ''}
                          placeholder="0"
                          onChange={e => mudar('projetos', h, e.target.value === '' ? 0 : Math.max(0, Math.round(Number(e.target.value))))}
                        />
                      ) : (
                        <CampoMoeda value={grade[ind][h]} disabled={desabilitado} onChange={v => mudar(ind, h, v)} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="bg-lumos-text-primary/[0.03]">
                <td className="px-5 py-3 text-xs font-bold text-lumos-text-secondary uppercase tracking-wider">Margem esperada</td>
                {HORIZONTES.map(h => {
                  const m = margemEsperada(grade.lucro[h], grade.faturamento[h]);
                  return (
                    <td key={h} className="px-5 py-3 text-right text-sm font-bold text-lumos-text-primary">
                      {m == null ? <span className="text-lumos-text-secondary/50">—</span> : `${m.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[11px] text-lumos-text-secondary">
          A margem é lucro ÷ faturamento, calculada só com os números digitados aqui
          {grade.faturamento[12] > 0 ? ` (faturamento de 12 meses: ${brl(grade.faturamento[12])}).` : '.'}
        </p>
        <button
          onClick={salvar}
          disabled={desabilitado || salvando || (!sujo && !copiadoDe)}
          className="btn-primary h-10 px-6 flex items-center gap-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Salvar
        </button>
      </div>
    </div>
  );
}
