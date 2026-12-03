import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import BlocoCartao from '@/components/home/BlocoCartao';
import Select from '@/components/ui/Select';
import DatePicker from '@/components/ui/DatePicker';
import { useConfirm } from '@/components/ui/useConfirm';
import { useToast } from '@/context/ToastContext';
import { recarregarSeAntiga, useSociosTodos } from '@/hooks/useSociosTodos';
import {
  NOME, ROTULO_TIPO, contarAbertas, hojeLocal, listar, podePegar, rotuloDoOutro, rotuloDoPrazo, urgencia,
  type Apelido, type FiltroPendencias, type Pendencia, type Responsavel, type TipoPendencia,
} from '@/lib/sociosTodos';

const RESPONSAVEIS = (['caio', 'vini', 'ambos'] as Responsavel[]).map(v => ({ value: v, label: NOME[v] }));
const TIPOS = (Object.keys(ROTULO_TIPO) as TipoPendencia[]).map(v => ({ value: v, label: ROTULO_TIPO[v] }));
const NAO_SALVOU = 'Não consegui salvar. Tente de novo.';

type Lista = ReturnType<typeof useSociosTodos>;

/** Cartão no topo da Home. Para quem não está na lista de acesso, não desenha nada. */
export default function PendenciasSocios() {
  const lista = useSociosTodos();
  if (lista.acesso !== 'sim' || !lista.eu) return null;
  return <Cartao lista={lista} eu={lista.eu} />;
}

function Cartao({ lista, eu }: { lista: Lista; eu: Apelido }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [texto, setTexto] = useState('');
  const [responsavel, setResponsavel] = useState<Responsavel>(eu);
  const [tipo, setTipo] = useState<TipoPendencia>('fazer');
  const [prazo, setPrazo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<FiltroPendencias>('todos');

  useEffect(() => { recarregarSeAntiga(); }, []);

  const hoje = hojeLocal();
  const itens = lista.itens ? listar(lista.itens, filtro, eu) : null;
  const abertas = contarAbertas(lista.itens || []);
  const filtros: { id: FiltroPendencias; rotulo: string }[] = [
    { id: 'todos', rotulo: 'Todos' },
    { id: 'meus', rotulo: 'Meus' },
    { id: 'do_outro', rotulo: rotuloDoOutro(eu) },
    { id: 'pauta', rotulo: 'Pauta' },
  ];

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const nova = { titulo: texto.trim(), responsavel, tipo, prazo };
    if (!nova.titulo) return;
    // Limpa na hora, para dar para emendar o próximo; se o banco recusar, o texto volta.
    setTexto(''); setResponsavel(eu); setTipo('fazer'); setPrazo(null);
    if (await lista.adicionar(nova)) return;
    setTexto(atual => atual || nova.titulo);
    setResponsavel(nova.responsavel); setTipo(nova.tipo); setPrazo(nova.prazo);
    toast.error(NAO_SALVOU);
  };

  const avisarSeFalhar = async (gravacao: Promise<boolean>) => { if (!(await gravacao)) toast.error(NAO_SALVOU); };

  const excluir = async (p: Pendencia) => {
    const ok = await confirm({
      title: 'Excluir pendência',
      message: `Excluir "${p.titulo}"?\nNão dá para desfazer.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (ok) await avisarSeFalhar(lista.excluir(p.id));
  };

  return (
    <section aria-label="Pendências Caio & Vini" className="max-w-7xl mx-auto mb-5 text-lumos-text-primary">
      {dialog}
      <BlocoCartao
        titulo="Pendências Caio & Vini"
        direita={lista.itens && (
          <span className="text-[10px] uppercase tracking-[2px] text-lumos-text-secondary whitespace-nowrap">
            {abertas} {abertas === 1 ? 'aberta' : 'abertas'}
          </span>
        )}
      >
        <form onSubmit={enviar} className="flex flex-col gap-2 lg:flex-row">
          <input
            value={texto}
            onChange={e => setTexto(e.target.value)}
            aria-label="Nova pendência"
            placeholder="Nova pendência… Enter para adicionar"
            enterKeyHint="done"
            className="input-lumos h-10 w-full min-w-0 text-sm lg:flex-1"
          />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1.3fr_1.2fr_auto] lg:flex">
            <div className="min-w-0 lg:w-28">
              <Select ariaLabel="Responsável" value={responsavel} onChange={v => setResponsavel(v as Responsavel)} options={RESPONSAVEIS} className="input-lumos h-10 text-xs" />
            </div>
            <div className="min-w-0 lg:w-40">
              <Select ariaLabel="Tipo" value={tipo} onChange={v => setTipo(v as TipoPendencia)} options={TIPOS} className="input-lumos h-10 text-xs" />
            </div>
            <div className="min-w-0 lg:w-36">
              <DatePicker value={prazo} onChange={setPrazo} placeholder="Prazo" align="right" className="w-full h-10 text-xs" />
            </div>
            <button type="submit" disabled={!texto.trim()} aria-label="Adicionar" title="Adicionar" className="btn-primary flex h-10 items-center justify-center gap-1.5 !px-3 !py-0">
              <Plus className="w-4 h-4" /> <span className="text-xs sm:hidden">Adicionar</span>
            </button>
          </div>
        </form>

        <div role="group" aria-label="Filtrar pendências" className="flex flex-wrap gap-1.5">
          {filtros.map(f => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filtro === f.id}
              onClick={() => setFiltro(f.id)}
              className={clsx(
                'h-7 rounded-full border px-3 text-[11px] font-bold transition-colors',
                filtro === f.id
                  ? 'bg-lumos-yellow border-lumos-yellow text-black'
                  : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary',
              )}
            >
              {f.rotulo}
            </button>
          ))}
        </div>

        {lista.falhou && (
          <p className="text-xs text-lumos-text-secondary">
            Não deu para atualizar a lista.{' '}
            <button type="button" onClick={() => void lista.recarregar()} className="font-bold text-lumos-text-primary underline">Tentar de novo</button>
          </p>
        )}

        {itens && (itens.length === 0 ? (
          <p className="py-3 text-center text-xs text-lumos-text-secondary">Nada por aqui.</p>
        ) : (
          <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto custom-scrollbar">
            {itens.map(p => (
              <Linha
                key={p.id}
                p={p}
                eu={eu}
                hoje={hoje}
                pegoPor={p.pego_por ? lista.socios[p.pego_por] : undefined}
                onConcluir={() => avisarSeFalhar(lista.concluir(p.id, !p.concluido_em))}
                onPegar={() => avisarSeFalhar(lista.pegar(p.id))}
                onRenomear={titulo => avisarSeFalhar(lista.renomear(p.id, titulo))}
                onExcluir={() => excluir(p)}
              />
            ))}
          </ul>
        ))}
      </BlocoCartao>
    </section>
  );
}

function Linha({ p, eu, hoje, pegoPor, onConcluir, onPegar, onRenomear, onExcluir }: {
  p: Pendencia; eu: Apelido; hoje: string; pegoPor?: Apelido;
  onConcluir: () => void; onPegar: () => void; onRenomear: (titulo: string) => void; onExcluir: () => void;
}) {
  const [rascunho, setRascunho] = useState<string | null>(null);   // null = não está editando
  const desistiu = useRef(false);
  const feito = !!p.concluido_em;
  const urgente = urgencia(p, hoje);

  const fecharEdicao = () => {
    const novo = (rascunho || '').trim();
    setRascunho(null);
    if (!desistiu.current && novo && novo !== p.titulo) onRenomear(novo);
  };

  return (
    <li className={clsx(
      'flex items-start gap-1.5 rounded-lumos border px-1.5 py-1.5',
      urgente ? 'border-red-500/50 bg-red-500/10' : 'border-lumos-border/60',
    )}>
      <button
        type="button"
        role="checkbox"
        aria-checked={feito}
        aria-label={`${feito ? 'Desfazer a conclusão' : 'Concluir'}: ${p.titulo}`}
        title={feito ? 'Desfazer' : 'Concluir'}
        onClick={onConcluir}
        className="flex-shrink-0 p-1.5"
      >
        <span className={clsx(
          'flex h-5 w-5 items-center justify-center rounded border transition-colors',
          feito ? 'bg-lumos-yellow border-lumos-yellow text-black'
            : urgente ? 'border-red-500' : 'border-lumos-text-secondary/60 hover:border-lumos-yellow',
        )}>
          {feito && <Check className="w-3.5 h-3.5" />}
        </span>
      </button>

      <div className="min-w-0 flex-1 py-1">
        {rascunho !== null ? (
          <input
            autoFocus
            value={rascunho}
            onChange={e => setRascunho(e.target.value)}
            onBlur={fecharEdicao}
            onKeyDown={e => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return;
              e.preventDefault();
              desistiu.current = e.key === 'Escape';
              e.currentTarget.blur();
            }}
            aria-label="Editar pendência"
            className="input-lumos w-full !py-1 text-sm"
          />
        ) : (
          <button
            type="button"
            onClick={() => { desistiu.current = false; setRascunho(p.titulo); }}
            title="Clique para editar"
            className={clsx('block w-full break-words text-left text-sm', feito ? 'line-through text-lumos-text-secondary' : 'text-lumos-text-primary')}
          >
            {p.titulo}
          </button>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] uppercase tracking-wider text-lumos-text-secondary">
          <span className="font-bold">{NOME[p.responsavel]}</span>
          <span>{ROTULO_TIPO[p.tipo]}</span>
          {p.prazo && !feito && <span className={clsx(urgente && 'font-black text-red-500')}>{rotuloDoPrazo(p.prazo, hoje)}</span>}
          {pegoPor && <span>pego por {NOME[pegoPor]}</span>}
        </div>
      </div>

      {podePegar(p, eu) && (
        <button
          type="button"
          onClick={onPegar}
          className="mt-1 h-7 flex-shrink-0 whitespace-nowrap rounded-full border border-lumos-yellow/60 px-2.5 text-[11px] font-bold text-lumos-text-primary transition-colors hover:bg-lumos-yellow hover:text-black"
        >
          Pego eu
        </button>
      )}
      <button
        type="button"
        onClick={onExcluir}
        aria-label={`Excluir: ${p.titulo}`}
        title="Excluir"
        className="flex-shrink-0 p-2 text-lumos-text-secondary/70 transition-colors hover:text-red-500"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </li>
  );
}
