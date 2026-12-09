import { useEffect, useState } from 'react';
import BlocoCartao from '@/components/home/BlocoCartao';
import { useConfirm } from '@/components/ui/useConfirm';
import { useToast } from '@/context/ToastContext';
import { recarregarPessoaisSeAntiga, usePendenciasPessoais } from '@/hooks/usePendenciasPessoais';
import AdicionarPendencia from '@/components/home/pendencias/AdicionarPendencia';
import ArquivoPendencias from '@/components/home/pendencias/ArquivoPendencias';
import BarraDeFiltros from '@/components/home/pendencias/BarraDeFiltros';
import CartaoPendencia from '@/components/home/pendencias/CartaoPendencia';
import EditarPendencia from '@/components/home/pendencias/EditarPendencia';
import {
  SEM_FILTRO, arquivo, contarAbertas, hojeEmSaoPaulo, listaPessoal, passaNosFiltros,
  type CamposEditaveis, type CamposPessoais, type Filtros, type PendenciaPessoal,
} from '@/lib/sociosTodos';

const NAO_SALVOU = 'Não consegui salvar. Tente de novo.';

/**
 * "Minhas pendências": a lista pessoal de quem não é sócio (os sócios têm o quadro Caio & Vini).
 * Não confundir com "Minhas tarefas pendentes", que são tarefas de projeto. 100% privada: só o dono enxerga.
 * `ativo` = a pessoa já foi checada e não é sócio (quem decide é PendenciasDaHome).
 */
export default function PendenciasPessoais() {
  const lista = usePendenciasPessoais(true);
  // Tabela ainda não existe (migration não aplicada) ou ainda sem resposta: nada é desenhado.
  if (lista.indisponivel || (lista.itens === null && !lista.falhou)) return null;
  return <Lista lista={lista} />;
}

function Lista({ lista }: { lista: ReturnType<typeof usePendenciasPessoais> }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTRO);
  const [adicionando, setAdicionando] = useState(false);
  const [editando, setEditando] = useState<PendenciaPessoal | null>(null);   // o item como estava ao abrir

  useEffect(() => { recarregarPessoaisSeAntiga(); }, []);

  const agora = new Date();
  const hoje = hojeEmSaoPaulo(agora);
  const itens = lista.itens || [];
  const visiveis = listaPessoal(itens, filtros, agora);
  const total = contarAbertas(itens);

  const avisarSeFalhar = async (gravacao: Promise<boolean>) => { if (!(await gravacao)) toast.error(NAO_SALVOU); };

  const adicionar = async (nova: CamposEditaveis) => {
    const campos: CamposPessoais = { titulo: nova.titulo, prioridade: nova.prioridade, tipo: nova.tipo, prazo: nova.prazo };
    const ok = await lista.adicionar(campos);
    if (!ok) toast.error(NAO_SALVOU);
    else if (!passaNosFiltros({ ...campos, concluido_em: null }, filtros, hoje)) toast.info('Adicionado. Os filtros atuais estão escondendo este item.');
    return ok;
  };

  const salvar = async (campos: CamposEditaveis) => {
    if (!editando) return;
    if (await lista.editar(editando, { titulo: campos.titulo, prioridade: campos.prioridade, tipo: campos.tipo, prazo: campos.prazo })) setEditando(null);
    else toast.error(NAO_SALVOU);
  };

  const excluir = async (p: PendenciaPessoal) => {
    const ok = await confirm({
      title: 'Excluir pendência',
      message: `Excluir "${p.titulo}"?\nNão dá para desfazer.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    if (await lista.excluir(p.id)) setEditando(null);
    else toast.error(NAO_SALVOU);
  };

  return (
    <section aria-label="Minhas pendências" className="text-lumos-text-primary">
      {dialog}
      {editando && (
        <EditarPendencia
          key={editando.id}
          item={editando}
          onSalvar={salvar}
          onExcluir={() => void excluir(editando)}
          onFechar={() => setEditando(null)}
        />
      )}
      <BlocoCartao
        titulo="Minhas pendências"
        direita={lista.itens && (
          <span className="text-[10px] uppercase tracking-[2px] text-lumos-text-secondary whitespace-nowrap">
            {total} {total === 1 ? 'aberta' : 'abertas'}
          </span>
        )}
      >
        <BarraDeFiltros filtros={filtros} onChange={setFiltros} />

        {lista.falhou && (
          <p className="text-xs text-lumos-text-secondary">
            Não deu para atualizar a lista.{' '}
            <button type="button" onClick={() => void lista.recarregar()} className="font-bold text-lumos-text-primary underline">Tentar de novo</button>
          </p>
        )}

        {lista.itens && (
          <>
            <div className="space-y-2">
              <AdicionarPendencia
                aberto={adicionando}
                onAbrir={() => setAdicionando(true)}
                onFechar={() => setAdicionando(false)}
                onAdicionar={adicionar}
              />
              {visiveis.length === 0
                ? <p className="py-4 text-center text-xs text-lumos-text-secondary">Nada por aqui.</p>
                : (
                  <ul className="space-y-1.5 md:max-h-[26rem] md:overflow-y-auto custom-scrollbar">
                    {visiveis.map(p => (
                      <CartaoPendencia
                        key={p.id}
                        p={p}
                        hoje={hoje}
                        arrastavel={false}
                        onAbrir={() => setEditando(p)}
                        onConcluir={() => void avisarSeFalhar(lista.concluir(p.id, !p.concluido_em))}
                        onExcluir={() => void excluir(p)}
                      />
                    ))}
                  </ul>
                )}
            </div>
            <ArquivoPendencias itens={arquivo(itens, agora)} />
          </>
        )}
      </BlocoCartao>
    </section>
  );
}
