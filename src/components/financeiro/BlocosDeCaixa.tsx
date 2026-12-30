import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { AlertCircle, BarChart3, CalendarCheck, CheckCircle2, Loader2, PieChart, TrendingUp, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/components/ui/useConfirm';
import StatusChip from '@/components/ui/StatusChip';
import { dataBR } from '@/lib/dataSemHora';
import { lerValorBR } from '@/lib/regrasCategorizacao';
import {
  montarAlertas, montarFechamentos, noPeriodo, projetarCaixa, receitaPorCliente, resumoPorMes, saidasPorCategoria,
  type LinhaDeFechamento,
} from '@/lib/caixaFinanceiro';
import type { DadosDeCaixa, EstadoDoCaixa } from '@/hooks/useCaixaFinanceiro';

export const BLOCOS_DE_CAIXA = [
  'chart-fluxo-caixa', 'saidas-por-categoria', 'receita-por-cliente',
  'projecao-caixa', 'alertas-financeiro', 'fechamento-mensal',
] as const;
export type BlocoDeCaixaId = typeof BLOCOS_DE_CAIXA[number];

export const ehBlocoDeCaixa = (id: string): id is BlocoDeCaixaId => (BLOCOS_DE_CAIXA as readonly string[]).includes(id);

/** O bloco depende de uma migration que ainda não foi aplicada? Então ele não aparece. */
export function blocoDisponivel(id: string, caixa: EstadoDoCaixa): boolean {
  if (caixa.estado !== 'pronto') return true;
  const { temCategoria, temFechamentos } = caixa.dados;
  if (id === 'saidas-por-categoria' || id === 'receita-por-cliente') return temCategoria;
  if (id === 'fechamento-mensal') return temCategoria && temFechamentos;
  return true;
}

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const eixo = (v: number) => `R$${Math.abs(v) >= 1000 ? (v / 1000).toFixed(0) + 'k' : v}`;

const TITULOS: Record<BlocoDeCaixaId, { texto: string; Icone: typeof BarChart3 }> = {
  'chart-fluxo-caixa': { texto: 'Entradas, saídas e resultado por mês', Icone: BarChart3 },
  'saidas-por-categoria': { texto: 'Saídas por categoria de despesa', Icone: PieChart },
  'receita-por-cliente': { texto: 'Receita por cliente', Icone: Users },
  'projecao-caixa': { texto: 'Saldo atual e projeção de caixa', Icone: TrendingUp },
  'alertas-financeiro': { texto: 'Alertas do financeiro', Icone: AlertCircle },
  'fechamento-mensal': { texto: 'Fechamento mensal', Icone: CalendarCheck },
};

interface Props {
  id: BlocoDeCaixaId;
  caixa: EstadoDoCaixa;
  podeVerExtrato: boolean;
  /** Parcelas a receber e contas a pagar só são lidas por admin. */
  isAdmin: boolean;
  /** Período do seletor do Dashboard: [inicio, fimExclusivo). */
  inicio: string;
  fimExclusivo: string;
  perfilId: string | null;
  onMudou: () => void;
}

export default function BlocoDeCaixa(props: Props) {
  const { id, caixa, podeVerExtrato } = props;
  const { texto, Icone } = TITULOS[id];
  return (
    <div className="w-full space-y-4">
      <h3 className="text-xs font-black text-lumos-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-lumos-border pb-3">
        <Icone className="w-4 h-4 text-lumos-yellow" /> {texto}
      </h3>
      {!podeVerExtrato ? (
        <Aviso>Este bloco lê o extrato, restrito a quem tem acesso ao financeiro.</Aviso>
      ) : caixa.estado === 'carregando' ? (
        <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-lumos-text-secondary" /></div>
      ) : caixa.estado === 'erro' ? (
        <Aviso>Não foi possível carregar os dados do caixa. Recarregue a página.</Aviso>
      ) : (
        <Conteudo {...props} dados={caixa.dados} />
      )}
    </div>
  );
}

const Aviso = ({ children }: { children: React.ReactNode }) => (
  <p className="text-xs text-lumos-text-secondary italic text-center py-8">{children}</p>
);
const Nota = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[10px] text-lumos-text-secondary leading-relaxed">{children}</p>
);

function Conteudo(props: Props & { dados: DadosDeCaixa }) {
  switch (props.id) {
    case 'chart-fluxo-caixa': return <FluxoMensal dados={props.dados} />;
    case 'saidas-por-categoria': return <SaidasPorCategoria {...props} />;
    case 'receita-por-cliente': return <ReceitaPorCliente {...props} />;
    case 'projecao-caixa': return <Projecao {...props} />;
    case 'alertas-financeiro': return <Alertas {...props} />;
    case 'fechamento-mensal': return <Fechamento {...props} />;
  }
}

// Fim do extrato importado, para explicar um período vazio.
const ultimaData = (dados: DadosDeCaixa) => dados.movs.reduce((max, m) => (m.data > max ? m.data : max), '');
const semMovimento = (dados: DadosDeCaixa) => {
  const fim = ultimaData(dados);
  return fim ? `Sem movimentações neste período. O extrato vai até ${dataBR(fim)}.` : 'Importe um extrato em Movimentações.';
};

// ── Entradas, saídas e resultado por mês ─────────────────────────────────────
function FluxoMensal({ dados }: { dados: DadosDeCaixa }) {
  const meses = useMemo(() => resumoPorMes(dados.movs).slice(-12), [dados.movs]);
  if (meses.length === 0) return <Aviso>Importe um extrato em Movimentações.</Aviso>;
  const temProprias = meses.some(m => m.proprias.entradas > 0 || m.proprias.saidas > 0);
  return (
    <>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={meses} barGap={2}>
          <CartesianGrid vertical={false} stroke="rgba(128,128,128,0.15)" />
          <XAxis dataKey="rotulo" tick={{ fontSize: 9, fill: '#888' }} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={eixo} tick={{ fontSize: 9, fill: '#888' }} axisLine={false} tickLine={false} width={48} />
          <Tooltip
            cursor={{ fill: 'rgba(128,128,128,0.06)' }}
            content={({ active, payload, label }) => !active || !payload?.length ? null : (
              <div className="bg-lumos-surface border border-lumos-border rounded-lumos p-3 shadow-xl text-xs font-work-sans">
                <p className="font-black uppercase text-lumos-text-secondary mb-1.5">{label}</p>
                {payload.map((p: any) => <p key={p.name} style={{ color: p.fill }} className="font-bold">{p.name}: {brl(p.value)}</p>)}
              </div>
            )}
          />
          <Legend itemSorter={null} formatter={(v) => <span className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider">{v}</span>} />
          <Bar dataKey="entradas" name="Entradas" fill="#22c55e" radius={[2, 2, 0, 0]} />
          <Bar dataKey="saidas" name="Saídas" fill="#ef4444" radius={[2, 2, 0, 0]} />
          <Bar dataKey="resultado" name="Resultado" fill="#EFC700" radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>

      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary text-right">
              <th className="text-left py-1.5">Mês</th><th className="px-2">Entradas</th><th className="px-2">Saídas</th>
              <th className="px-2">Resultado</th>
              {temProprias && <th className="px-2" title="Entre contas da própria Lumos: não somam">Transf. próprias</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-lumos-border/50">
            {[...meses].reverse().map(m => (
              <tr key={m.mes} className="text-right">
                <td className="text-left py-1.5 font-bold text-lumos-text-primary">{m.rotulo}</td>
                <td className="px-2 text-ok-fg whitespace-nowrap">{brl(m.entradas)}</td>
                <td className="px-2 text-danger-fg whitespace-nowrap">{brl(m.saidas)}</td>
                <td className={clsx('px-2 font-black whitespace-nowrap', m.resultado >= 0 ? 'text-lumos-text-primary' : 'text-danger-fg')}>{brl(m.resultado)}</td>
                {temProprias && (
                  <td className="px-2 text-lumos-text-secondary whitespace-nowrap">
                    {brl(m.proprias.entradas - m.proprias.saidas)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Nota>
        Últimos {meses.length} meses do extrato. {dados.temCategoria
          ? 'Saídas operacionais: incluem Sócios/pró-labore e não incluem transferências entre contas da própria Lumos (marcadas na categoria de despesa).'
          : 'Todo o extrato está somado: separar as transferências entre contas próprias depende da categoria de despesa, que ainda não está disponível.'}
      </Nota>
    </>
  );
}

// ── Saídas por categoria de despesa ──────────────────────────────────────────
function SaidasPorCategoria({ dados, inicio, fimExclusivo }: Props & { dados: DadosDeCaixa }) {
  const r = useMemo(() => saidasPorCategoria(noPeriodo(dados.movs, inicio, fimExclusivo)), [dados.movs, inicio, fimExclusivo]);
  if (r.total === 0 && r.transferenciasProprias === 0) return <Aviso>{semMovimento(dados)}</Aviso>;
  return (
    <>
      <ul className="space-y-2">
        {r.linhas.map(l => (
          <li key={l.categoria} className="text-xs">
            <div className="flex justify-between gap-2">
              <span className="font-bold text-lumos-text-primary truncate">{l.categoria}</span>
              <span className="tabular-nums whitespace-nowrap text-lumos-text-secondary">
                {brl(l.valor)} <span className="text-[10px]">({l.pct.toFixed(0)}%)</span>
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-lumos-border/40 mt-1 overflow-hidden">
              <div className="h-full rounded-full bg-lumos-yellow" style={{ width: `${Math.max(l.pct, 1)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <div className="border-t border-lumos-border pt-2 space-y-1 text-xs tabular-nums">
        <div className="flex justify-between font-black text-lumos-text-primary"><span>Saídas operacionais</span><span>{brl(r.total)}</span></div>
        <div className="flex justify-between text-lumos-text-secondary"><span>das quais Sócios/pró-labore</span><span>{brl(r.socios)}</span></div>
        <div className="flex justify-between text-lumos-text-secondary"><span>Transferências próprias (não somam)</span><span>{brl(r.transferenciasProprias)}</span></div>
      </div>
    </>
  );
}

// ── Receita por cliente ──────────────────────────────────────────────────────
function ReceitaPorCliente({ dados, inicio, fimExclusivo }: Props & { dados: DadosDeCaixa }) {
  const r = useMemo(
    () => receitaPorCliente(noPeriodo(dados.movs, inicio, fimExclusivo), dados.fontes),
    [dados.movs, dados.fontes, inicio, fimExclusivo],
  );
  if (r.total === 0 && r.naoClassificada.valor === 0) return <Aviso>{semMovimento(dados)}</Aviso>;
  return (
    <>
      <div className="max-h-72 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
        {r.linhas.map(l => (
          <div key={l.chave} className="flex justify-between gap-2 text-xs">
            <span className="font-bold text-lumos-text-primary truncate">
              {l.rotulo}
              {l.tipo === 'contraparte' && <span className="ml-1.5 text-[9px] font-black uppercase text-lumos-text-secondary">contraparte</span>}
            </span>
            <span className="tabular-nums whitespace-nowrap text-ok-fg">{brl(l.valor)}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-lumos-border pt-2 space-y-1 text-xs tabular-nums">
        <div className="flex justify-between font-black text-lumos-text-primary"><span>Receita classificada</span><span>{brl(r.total)}</span></div>
        {r.naoClassificada.qtd > 0 && (
          <div className="flex justify-between text-warn-fg">
            <span>Receita não classificada ({r.naoClassificada.qtd} entrada{r.naoClassificada.qtd === 1 ? '' : 's'} sem categoria)</span>
            <span>{brl(r.naoClassificada.valor)}</span>
          </div>
        )}
      </div>
      <Nota>"Contraparte" é o nome que veio no extrato, não o cliente cadastrado. Ligue a entrada a um projeto ou concilie para aparecer o cliente.</Nota>
    </>
  );
}

// ── Saldo atual e projeção ───────────────────────────────────────────────────
function Projecao({ dados, isAdmin }: Props & { dados: DadosDeCaixa }) {
  const horizontes = useMemo(() => projetarCaixa({
    hoje: dados.hoje, saldo: dados.saldo,
    recebiveis: dados.recebiveis, contas: dados.contas, custosFixos: dados.custosFixos,
  }), [dados]);

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <p className="text-2xl font-black text-lumos-text-primary tabular-nums">{dados.saldo ? brl(dados.saldo.valor) : '—'}</p>
        <Nota>{dados.saldo ? `Saldo do extrato até ${dataBR(dados.saldo.ate)}` : 'Importe um extrato em PDF para ter o saldo.'}</Nota>
      </div>
      {!isAdmin ? (
        <Aviso>A projeção precisa das parcelas a receber e das contas a pagar, que só o perfil admin lê.</Aviso>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {horizontes.map(h => (
              <div key={h.dias} className="rounded-lumos border border-lumos-border/60 p-3 space-y-1 text-xs tabular-nums">
                <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Em {h.dias} dias ({dataBR(h.ate)})</p>
                <p className={clsx('text-xl font-black', h.saldoProjetado != null && h.saldoProjetado < 0 ? 'text-danger-fg' : 'text-lumos-text-primary')}>
                  {h.saldoProjetado == null ? '—' : brl(h.saldoProjetado)}
                </p>
                <div className="flex justify-between"><span>A receber</span><span className="text-ok-fg">+ {brl(h.receber)}</span></div>
                {h.receberVencido > 0 && <div className="flex justify-between text-warn-fg"><span>dos quais já vencidos</span><span>{brl(h.receberVencido)}</span></div>}
                <div className="flex justify-between"><span>Contas a pagar</span><span className="text-danger-fg">− {brl(h.pagar)}</span></div>
                {h.pagarVencido > 0 && <div className="flex justify-between text-warn-fg"><span>das quais vencidas</span><span>{brl(h.pagarVencido)}</span></div>}
                <div className="flex justify-between"><span>Custos fixos ainda não lançados</span><span className="text-danger-fg">− {brl(h.custosFixos)}</span></div>
              </div>
            ))}
          </div>
          <Nota>
            Estimativa: supõe que tudo em aberto entra e sai até a data, inclusive o vencido. Recebimentos e pagamentos feitos
            depois do dia do saldo só aparecem quando o extrato novo for importado.
          </Nota>
        </>
      )}
    </>
  );
}

// ── Alertas ──────────────────────────────────────────────────────────────────
function Alertas({ dados, isAdmin }: Props & { dados: DadosDeCaixa }) {
  const alertas = useMemo(() => montarAlertas({
    hoje: dados.hoje,
    // Sem perfil admin as parcelas e contas vêm vazias pela RLS: não dá para concluir nada delas.
    recebiveis: isAdmin ? dados.recebiveis : [],
    projetos: dados.projetos,
    custosFixos: isAdmin ? dados.custosFixos : [],
    contas: dados.contas,
    movs: dados.movs,
    temCategoria: dados.temCategoria,
  }), [dados, isAdmin]);

  return (
    <>
      {alertas.length === 0 ? (
        <p className="text-xs text-lumos-text-secondary flex items-center justify-center gap-2 py-8">
          <CheckCircle2 className="w-4 h-4 text-ok-fg" /> Nada para conferir.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {alertas.map(a => (
            <div key={a.id} className="rounded-lumos border border-warn/30 bg-warn/5 p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-black text-lumos-text-primary">{a.titulo}</p>
                <StatusChip tone="warn">{a.quantidade}</StatusChip>
              </div>
              <Nota>{a.detalhe}</Nota>
              {a.itens.length > 0 && (
                <ul className="max-h-32 overflow-y-auto custom-scrollbar space-y-1 text-[11px] text-lumos-text-primary pr-1">
                  {a.itens.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              )}
              <Link to={a.link} className="inline-block text-[10px] font-black uppercase tracking-wider text-lumos-yellow hover:underline">
                Abrir
              </Link>
            </div>
          ))}
        </div>
      )}
      {!isAdmin && <Nota>Alertas de parcelas, contas e custos fixos exigem perfil admin.</Nota>}
    </>
  );
}

// ── Fechamento mensal ────────────────────────────────────────────────────────
const paraCampo = (v: number | null) => (v == null ? '' : v.toFixed(2).replace('.', ','));

function Fechamento({ dados, perfilId, onMudou }: Props & { dados: DadosDeCaixa }) {
  const meses = useMemo(
    () => montarFechamentos(dados.movs, dados.imports, dados.fechamentos).reverse(),
    [dados.movs, dados.imports, dados.fechamentos],
  );
  const [verTodos, setVerTodos] = useState(false);
  if (meses.length === 0) return <Aviso>Importe um extrato em Movimentações.</Aviso>;
  return (
    <>
      <div className="space-y-2">
        {(verTodos ? meses : meses.slice(0, 4)).map(m => (
          <MesDoFechamento key={`${m.mes}:${m.status}:${m.saldoInicial}:${m.saldoFinal}`} m={m} hoje={dados.hoje} perfilId={perfilId} onMudou={onMudou} />
        ))}
      </div>
      {meses.length > 4 && (
        <button onClick={() => setVerTodos(v => !v)} className="text-[10px] font-black uppercase tracking-wider text-lumos-yellow hover:underline">
          {verTodos ? 'Ver só os últimos' : `Ver todos os ${meses.length} meses`}
        </button>
      )}
      <Nota>
        Entradas e saídas não incluem transferências entre contas próprias; a conferência do saldo inclui tudo.
        Fechar registra os valores do momento e não trava a edição das movimentações.
      </Nota>
    </>
  );
}

function MesDoFechamento({ m, hoje, perfilId, onMudou }: {
  m: LinhaDeFechamento; hoje: string; perfilId: string | null; onMudou: () => void;
}) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [inicial, setInicial] = useState(() => paraCampo(m.saldoInicial));
  const [final, setFinal] = useState(() => paraCampo(m.saldoFinal));
  const [observacao, setObservacao] = useState(m.observacao ?? '');
  const [gravando, setGravando] = useState(false);
  const fechado = m.status === 'fechado';
  const emAndamento = m.mes.slice(0, 7) === hoje.slice(0, 7);

  const vInicial = lerValorBR(inicial), vFinal = lerValorBR(final);
  const diferenca = fechado ? m.diferenca
    : vInicial != null && vFinal != null ? Math.round((vInicial + m.variacaoDoSaldo - vFinal) * 100) / 100 : null;

  const gravar = async (status: 'aberto' | 'fechado') => {
    if (status === 'fechado') {
      if (vInicial == null || vFinal == null) { toast.error('Informe o saldo inicial e o saldo final.'); return; }
      const aviso = [
        diferenca != null && Math.abs(diferenca) > 0.009 ? `Há uma diferença de ${brl(diferenca)} entre o saldo calculado e o informado.` : '',
        emAndamento ? 'O mês ainda não terminou.' : '',
      ].filter(Boolean).join('\n');
      if (!await confirm({ title: `Fechar ${m.rotulo}`, message: `${aviso ? aviso + '\n\n' : ''}Registrar o fechamento do mês?`, confirmLabel: 'Fechar mês' })) return;
    } else if (!await confirm({ title: `Reabrir ${m.rotulo}`, message: 'O mês volta para aberto. Os saldos informados continuam guardados.', confirmLabel: 'Reabrir' })) return;

    setGravando(true);
    const { error } = await supabase.from('fechamentos_mensais').upsert(
      status === 'fechado'
        ? {
          mes: m.mes, status, saldo_inicial: vInicial, saldo_final: vFinal, entradas: m.entradas, saidas: m.saidas,
          observacao: observacao.trim() || null, fechado_em: new Date().toISOString(), fechado_por: perfilId,
        }
        : {
          mes: m.mes, status, saldo_inicial: m.saldoInicial, saldo_final: m.saldoFinal, entradas: m.entradas, saidas: m.saidas,
          observacao: m.observacao, fechado_em: null, fechado_por: null,
        },
      { onConflict: 'mes' },
    );
    setGravando(false);
    if (error) { toast.error(`Erro ao salvar o fechamento: ${error.message}`); return; }
    toast.success(status === 'fechado' ? `${m.rotulo} fechado ✓` : `${m.rotulo} reaberto`);
    onMudou();
  };

  return (
    <div className="rounded-lumos border border-lumos-border/60 p-3 space-y-2 text-xs">
      {dialog}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-black text-lumos-text-primary uppercase">{m.rotulo}</span>
        <StatusChip tone={fechado ? 'ok' : 'neutral'}>{fechado ? 'Fechado' : 'Aberto'}</StatusChip>
        <span className="tabular-nums text-ok-fg">Entradas {brl(m.entradas)}</span>
        <span className="tabular-nums text-danger-fg">Saídas {brl(m.saidas)}</span>
        <span className="tabular-nums font-black text-lumos-text-primary">Resultado {brl(m.resultado)}</span>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        {([['Saldo inicial', inicial, setInicial, m.saldoInicial], ['Saldo final', final, setFinal, m.saldoFinal]] as const).map(
          ([rotulo, valor, mudar, salvo]) => (
            <label key={rotulo} className="space-y-1">
              <span className="block text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary">{rotulo}</span>
              {fechado
                ? <span className="block h-8 leading-8 tabular-nums font-bold text-lumos-text-primary">{salvo == null ? '—' : brl(salvo)}</span>
                : <input value={valor} onChange={e => mudar(e.target.value)} inputMode="decimal" className="input-lumos h-8 w-32 text-xs tabular-nums" />}
            </label>
          ))}
        {!fechado && (
          <label className="space-y-1 flex-1 min-w-40">
            <span className="block text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary">Observação</span>
            <input value={observacao} onChange={e => setObservacao(e.target.value)} className="input-lumos h-8 w-full text-xs" />
          </label>
        )}
        <button onClick={() => gravar(fechado ? 'aberto' : 'fechado')} disabled={gravando}
          className={clsx('h-8 px-3 text-[11px] disabled:opacity-60 ml-auto', fechado ? 'btn-secondary' : 'btn-primary')}>
          {fechado ? 'Reabrir' : 'Fechar mês'}
        </button>
      </div>

      {fechado && m.observacao && <Nota>{m.observacao}</Nota>}
      {diferenca != null && Math.abs(diferenca) > 0.009 && (
        <p className="text-[10px] text-warn-fg">Saldo inicial + movimentações do mês difere do saldo final em {brl(diferenca)}.</p>
      )}
      {m.mudouDepois && <p className="text-[10px] text-warn-fg">As movimentações deste mês mudaram depois do fechamento. Reabra e feche de novo para atualizar.</p>}
    </div>
  );
}
