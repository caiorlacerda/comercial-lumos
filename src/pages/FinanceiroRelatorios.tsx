import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import { clsx } from 'clsx';
import {
  Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useBarraDeCarregamento } from '@/lib/progressoDeCarregamento';
import { EsqueletoPagina } from '@/components/ui/Esqueleto';
import Select from '@/components/ui/Select';
import { useAuth } from '@/hooks/useAuth';
import { PERIODO_LABELS, intervaloDoPreset, type PeriodoPreset } from '@/lib/periodos';
import { buscarMovimentacoes } from '@/lib/movimentacoesConsulta';
import { erroDeColunaIcp } from '@/lib/movimentacaoHeranca';
import { analisarMovimentacoes, type Analise, type LinhaAgrupada, type MovAnalise } from '@/lib/analiseMovimentacoes';

/**
 * ANÁLISES — a fonte é o extrato (Movimentações), não mais os projetos (reforma do Financeiro: "Análise > Movimentações").
 * Totais do período, por Categoria, por ICP e a evolução mês a mês. A análise por projeto continua em Projetos.
 */

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const pct = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

function TabelaAgrupada({ titulo, subtitulo, linhas, rotuloColuna }: {
  titulo: string; subtitulo: string; linhas: LinhaAgrupada[]; rotuloColuna: string;
}) {
  return (
    <div className="card overflow-hidden">
      <div className="p-4 border-b border-lumos-border">
        <h2 className="text-sm font-black uppercase tracking-wider text-lumos-text-primary">{titulo}</h2>
        <p className="text-[11px] text-lumos-text-secondary mt-0.5">{subtitulo}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left min-w-[560px]">
          <thead>
            <tr className="bg-lumos-text-primary/5 border-b border-lumos-border text-[10px] font-bold text-lumos-text-secondary uppercase">
              <th className="px-4 py-3">{rotuloColuna}</th>
              <th className="px-4 py-3 text-right">Entradas</th>
              <th className="px-4 py-3 text-right">Saídas</th>
              <th className="px-4 py-3 text-right">Resultado</th>
              <th className="px-4 py-3 text-right">% das entradas</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-lumos-border">
            {linhas.map(l => (
              <tr key={l.chave} className={clsx(l.qtd === 0 && 'opacity-50')}>
                <td className="px-4 py-3 text-sm font-bold text-lumos-text-primary">
                  {l.rotulo} <span className="text-[10px] font-semibold text-lumos-text-secondary">({l.qtd})</span>
                </td>
                <td className="px-4 py-3 text-right text-sm tabular-nums text-green-500 font-bold">{brl(l.entradas)}</td>
                <td className="px-4 py-3 text-right text-sm tabular-nums text-red-500 font-bold">{brl(l.saidas)}</td>
                <td className={clsx('px-4 py-3 text-right text-sm tabular-nums font-black', l.resultado >= 0 ? 'text-lumos-text-primary' : 'text-red-500')}>
                  {brl(l.resultado)}
                </td>
                <td className="px-4 py-3 text-right text-sm tabular-nums text-lumos-text-secondary">{pct(l.pctEntradas)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function FinanceiroRelatorios() {
  const { isAdmin } = useAuth();
  const [preset, setPreset] = useState<PeriodoPreset>('este_ano');
  const [customIni, setCustomIni] = useState('');
  const [customFim, setCustomFim] = useState('');
  const [movs, setMovs] = useState<MovAnalise[]>([]);
  const [loading, setLoading] = useState(true);
  useBarraDeCarregamento(loading);
  const [erro, setErro] = useState(false);
  // false enquanto a coluna icp (migration 2026121600) não existe neste ambiente: tudo cai em "Sem classificação".
  const [icpDisponivel, setIcpDisponivel] = useState(true);

  const intervalo = useMemo(() => {
    if (preset === 'personalizado') return { inicio: customIni || null, fim: customFim || null };
    return intervaloDoPreset(preset);
  }, [preset, customIni, customFim]);

  const load = useCallback(async () => {
    setLoading(true);
    let comIcp = true;
    let { data, error } = await buscarMovimentacoes<MovAnalise>({ ...intervalo, campos: 'data, valor, categoria, icp' });
    if (error && erroDeColunaIcp(error)) {
      comIcp = false;
      ({ data, error } = await buscarMovimentacoes<MovAnalise>({ ...intervalo, campos: 'data, valor, categoria' }));
    }
    if (error) {
      console.error('[Análises] erro ao ler o extrato:', error.message);
      setErro(true);
      setMovs([]);
    } else {
      setErro(false);
      setIcpDisponivel(comIcp);
      setMovs((data || []).map(m => ({ ...m, icp: m.icp ?? null })));
    }
    setLoading(false);
  }, [intervalo]);
  useEffect(() => { if (isAdmin) load(); }, [isAdmin, load]);

  const analise: Analise = useMemo(() => analisarMovimentacoes(movs), [movs]);

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] bg-lumos-bg">
        <div className="card p-6 border border-red-500/30 max-w-md text-center space-y-4">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
          <h2 className="text-lg font-black text-lumos-text-primary uppercase tracking-wider">Acesso Negado</h2>
          <p className="text-xs text-lumos-text-secondary leading-relaxed">
            Esta tela de análises é de uso exclusivo dos administradores e sócios da Lumos.
          </p>
        </div>
      </div>
    );
  }

  if (loading && movs.length === 0 && !erro) return <EsqueletoPagina />;

  const { totais, porCategoria, porIcp, porMes, semCategoria } = analise;
  const dadosGrafico = porMes.map(m => ({ name: m.rotulo, Entradas: m.entradas, Saídas: m.saidas, Resultado: m.resultado }));

  return (
    <div className="space-y-6 font-work-sans max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-lumos-text-primary tracking-tight">Análises</h1>
        <p className="text-lumos-text-secondary text-sm">Resultado do extrato por categoria, ICP e mês. A fonte é Movimentações.</p>
      </div>

      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="w-44">
          <Select value={preset} onChange={v => setPreset(v as PeriodoPreset)} className="input-lumos h-9 w-full text-xs"
            options={(Object.keys(PERIODO_LABELS) as PeriodoPreset[]).map(p => ({ value: p, label: PERIODO_LABELS[p] }))} />
        </div>
        {preset === 'personalizado' && (
          <div className="flex items-center gap-1.5">
            <input type="date" value={customIni} onChange={e => setCustomIni(e.target.value)} className="input-lumos h-9 text-xs" />
            <span className="text-xs text-lumos-text-secondary">até</span>
            <input type="date" value={customFim} onChange={e => setCustomFim(e.target.value)} className="input-lumos h-9 text-xs" />
          </div>
        )}
        <span className="ml-auto text-[11px] text-lumos-text-secondary">
          {totais.qtd} {totais.qtd === 1 ? 'movimentação' : 'movimentações'} no período
        </span>
      </div>

      {erro ? (
        <div className="card p-10 text-center space-y-2">
          <p className="text-sm font-bold text-lumos-text-primary">Não consegui ler o extrato</p>
          <p className="text-xs text-lumos-text-secondary">Tente de novo em instantes.</p>
          <button onClick={load} className="btn-secondary h-9 px-4 text-xs mt-2">Tentar de novo</button>
        </div>
      ) : (
        <>
          {semCategoria.qtd > 0 && (
            <div className="card p-4 flex items-start gap-3 border-amber-500/30 bg-amber-500/5">
              <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-lumos-text-primary">
                {semCategoria.qtd} {semCategoria.qtd === 1 ? 'movimentação' : 'movimentações'} ({brl(semCategoria.valor)}) sem categoria —{' '}
                <Link to="/financeiro/movimentacoes" className="text-lumos-yellow font-bold hover:underline">classifique em Movimentações</Link>.
              </p>
            </div>
          )}

          {!icpDisponivel && (
            <p className="text-[11px] text-lumos-text-secondary">
              ICP indisponível: a migration 2026121600 ainda não foi aplicada neste ambiente.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="card p-4">
              <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Entradas</p>
              <p className="text-2xl font-black text-green-500 tabular-nums mt-1">{brl(totais.entradas)}</p>
            </div>
            <div className="card p-4">
              <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Saídas</p>
              <p className="text-2xl font-black text-red-500 tabular-nums mt-1">{brl(totais.saidas)}</p>
            </div>
            <div className="card p-4">
              <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Resultado líquido</p>
              <p className={clsx('text-2xl font-black tabular-nums mt-1', totais.resultado >= 0 ? 'text-lumos-text-primary' : 'text-red-500')}>
                {brl(totais.resultado)}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <TabelaAgrupada titulo="Por categoria" subtitulo="Filme, Live, Digital e Lumos ADM; o resto fica em Sem categoria."
              rotuloColuna="Categoria" linhas={porCategoria} />
            <TabelaAgrupada titulo="Por ICP" subtitulo="Parceiro e 360; o resto fica em Sem classificação."
              rotuloColuna="ICP" linhas={porIcp} />
          </div>

          <div className="card p-4 space-y-4">
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-lumos-text-primary">Evolução mensal</h2>
              <p className="text-[11px] text-lumos-text-secondary mt-0.5">
                Mês sem movimentação no meio do período aparece zerado: pode ser extrato que ainda não foi importado.
              </p>
            </div>
            {dadosGrafico.length === 0 ? (
              <div className="text-center py-12 text-xs text-lumos-text-secondary italic">Sem movimentações neste período.</div>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={280}>
                  <ComposedChart data={dadosGrafico} barGap={4}>
                    <CartesianGrid vertical={false} stroke="rgba(127,127,127,0.15)" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#888' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={(v: number) => `R$${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                      tick={{ fontSize: 10, fill: '#888' }} axisLine={false} tickLine={false} width={55} />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        return (
                          <div className="bg-lumos-surface border border-lumos-border rounded-lumos p-3 shadow-xl text-xs font-work-sans">
                            <p className="font-black uppercase text-lumos-text-secondary mb-1.5">{label}</p>
                            {payload.map((p: any) => (
                              <p key={p.name} style={{ color: p.color ?? p.fill ?? p.stroke }} className="font-bold">
                                {p.name}: {brl(Number(p.value))}
                              </p>
                            ))}
                          </div>
                        );
                      }}
                      cursor={{ fill: 'rgba(127,127,127,0.06)' }}
                    />
                    <Legend formatter={(v) => <span className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider">{v}</span>} />
                    <Bar dataKey="Entradas" fill="#22c55e" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="Saídas" fill="#ef4444" radius={[2, 2, 0, 0]} />
                    <Line type="monotone" dataKey="Resultado" stroke="#EFC700" strokeWidth={2.5} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>

                <div className="overflow-x-auto">
                  <table className="w-full text-left min-w-[520px]">
                    <thead>
                      <tr className="bg-lumos-text-primary/5 border-b border-lumos-border text-[10px] font-bold text-lumos-text-secondary uppercase">
                        <th className="px-4 py-3">Mês</th>
                        <th className="px-4 py-3 text-right">Entradas</th>
                        <th className="px-4 py-3 text-right">Saídas</th>
                        <th className="px-4 py-3 text-right">Resultado</th>
                        <th className="px-4 py-3 text-right">Movimentações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-lumos-border">
                      {porMes.map(m => (
                        <tr key={m.mes} className={clsx(m.qtd === 0 && 'opacity-60')}>
                          <td className="px-4 py-3 text-sm font-bold text-lumos-text-primary">
                            {m.rotulo}
                            {m.qtd === 0 && <span className="ml-2 text-[10px] font-semibold text-amber-500">sem movimentação</span>}
                          </td>
                          <td className="px-4 py-3 text-right text-sm tabular-nums text-green-500 font-bold">{brl(m.entradas)}</td>
                          <td className="px-4 py-3 text-right text-sm tabular-nums text-red-500 font-bold">{brl(m.saidas)}</td>
                          <td className={clsx('px-4 py-3 text-right text-sm tabular-nums font-black', m.resultado >= 0 ? 'text-lumos-text-primary' : 'text-red-500')}>
                            {brl(m.resultado)}
                          </td>
                          <td className="px-4 py-3 text-right text-sm tabular-nums text-lumos-text-secondary">{m.qtd}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
