import { ChevronDown, ExternalLink } from 'lucide-react';
import { dataCurta, horaCurta, linkSeguro } from '@/lib/freela/regras';
import type { OrdemDoFreela } from '@/lib/freela/tipos';

/**
 * Ordem do dia só para leitura. É uma visão própria (a tela da equipe busca dados internos).
 * Mostra apenas as seções preenchidas.
 */
const lista = <T,>(x: T[] | null | undefined): T[] => (Array.isArray(x) ? x : []);
const mapa = (endereco: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}`;

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-lumos-text-secondary">{titulo}</h4>
      <div className="space-y-1 text-sm">{children}</div>
    </div>
  );
}

function Lugar({ rotulo, nome, endereco, obs }: { rotulo?: string; nome?: string; endereco?: string; obs?: string }) {
  return (
    <div>
      <p>{rotulo && <span className="text-lumos-text-secondary">{rotulo}: </span>}<b>{nome || endereco}</b></p>
      {endereco && (
        <a href={mapa(endereco)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-lumos-text-secondary underline">
          {endereco} <ExternalLink className="h-3 w-3" />
        </a>
      )}
      {obs && <p className="whitespace-pre-wrap text-lumos-text-secondary">{obs}</p>}
    </div>
  );
}

export default function PortalOrdemDoDia({ ordem }: { ordem: OrdemDoFreela }) {
  const locacoes = lista(ordem.locacoes).filter(l => l.incluida !== false && (l.nome || l.endereco));
  const chamadas = lista(ordem.call_times).filter(c => c.hora || c.grupo);
  const cronograma = lista(ordem.plano_acao).filter(a => a.descricao || a.inicio);
  const equipe = lista(ordem.equipe).filter(m => m.nome || m.funcao);
  const contatos = lista(ordem.contatos).filter(c => c.nome || c.telefone);
  const roteiros = lista(ordem.roteiros).filter(r => r.name || r.url);
  const regras = Object.entries({
    Vestimenta: ordem.regras?.vestimenta,
    'Redes sociais': ordem.regras?.redes,
    'Setup de câmera': ordem.regras?.setup_camera,
    'Outras observações': ordem.regras?.outras,
  }).filter(([, v]) => v);
  const itens = ([['Objetos', ordem.objetos], ['Figurino', ordem.figurino], ['Equipamentos', ordem.equipamentos]] as const)
    .map(([titulo, x]) => [titulo, lista(x).filter(i => i.nome)] as const)
    .filter(([, x]) => x.length > 0);
  const horario = [horaCurta(ordem.hora_inicio), horaCurta(ordem.hora_fim)].filter(Boolean).join(' às ');

  return (
    <details className="group rounded-lumos border border-lumos-border bg-lumos-surface/70 backdrop-blur-xl">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
        <span className="min-w-0">
          <span className="block break-words font-semibold">{ordem.titulo || ordem.codigo || 'Ordem do dia'}</span>
          <span className="block text-sm text-lumos-text-secondary">
            {[dataCurta(ordem.data_producao) || 'Data a definir', horario, ordem.codigo].filter(Boolean).join(' · ')}
          </span>
        </span>
        <ChevronDown className="h-5 w-5 flex-shrink-0 text-lumos-text-secondary transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-5 border-t border-lumos-border p-4 lg:grid-cols-2">
        {chamadas.length > 0 && (
          <Secao titulo="Horários de chegada">
            {chamadas.map((c, i) => <p key={i}><b className="tabular-nums">{horaCurta(c.hora)}</b> {c.grupo}</p>)}
          </Secao>
        )}
        {(ordem.ponto_encontro?.nome || ordem.ponto_encontro?.endereco || ordem.locacao?.nome || ordem.locacao?.endereco || locacoes.length > 0) && (
          <Secao titulo="Locais">
            {(ordem.ponto_encontro?.nome || ordem.ponto_encontro?.endereco) && (
              <Lugar rotulo="Ponto de encontro" nome={ordem.ponto_encontro.nome} endereco={ordem.ponto_encontro.endereco} />
            )}
            {locacoes.length > 0
              ? locacoes.map((l, i) => <Lugar key={i} nome={l.nome} endereco={l.endereco} obs={l.obs} />)
              : (ordem.locacao?.nome || ordem.locacao?.endereco) && (
                <Lugar nome={ordem.locacao.nome} endereco={ordem.locacao.endereco} obs={ordem.locacao.observacoes} />
              )}
          </Secao>
        )}
        {cronograma.length > 0 && (
          <div className="lg:col-span-2">
            <Secao titulo="Cronograma">
              {cronograma.map((a, i) => (
                <div key={i} className={`flex gap-3 rounded-lumos px-2 py-1 ${a.destaque ? 'bg-lumos-yellow/15' : ''}`}>
                  <span className="w-24 flex-shrink-0 tabular-nums text-lumos-text-secondary">
                    {[horaCurta(a.inicio), horaCurta(a.fim)].filter(Boolean).join('–')}
                  </span>
                  <span className="min-w-0 break-words">
                    {a.descricao}
                    {a.responsavel && <span className="text-lumos-text-secondary"> · {a.responsavel}</span>}
                  </span>
                </div>
              ))}
            </Secao>
          </div>
        )}
        {equipe.length > 0 && (
          <Secao titulo="Equipe">
            {equipe.map((m, i) => <p key={i}><span className="text-lumos-text-secondary">{m.funcao}</span> {m.nome}</p>)}
          </Secao>
        )}
        {contatos.length > 0 && (
          <Secao titulo="Contatos">
            {contatos.map((c, i) => (
              <p key={i}>
                <span className="text-lumos-text-secondary">{c.funcao}</span> {c.nome}{' '}
                {c.telefone && <a href={`tel:${c.telefone.replace(/[^\d+]/g, '')}`} className="underline">{c.telefone}</a>}
              </p>
            ))}
          </Secao>
        )}
        {roteiros.length > 0 && (
          <Secao titulo="Roteiros">
            {roteiros.map((r, i) => {
              const url = linkSeguro(r.url);
              return url
                ? <p key={i}><a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">{r.name || 'Roteiro'} <ExternalLink className="h-3 w-3" /></a></p>
                : <p key={i}>{r.name}</p>;
            })}
          </Secao>
        )}
        {itens.map(([titulo, x]) => (
          <Secao key={titulo} titulo={titulo}>
            {x.map((i, n) => (
              <p key={n}>{i.nome}{[i.personagem, i.desc].filter(Boolean).length > 0 && <span className="text-lumos-text-secondary"> · {[i.personagem, i.desc].filter(Boolean).join(' · ')}</span>}</p>
            ))}
          </Secao>
        ))}
        {regras.map(([titulo, texto]) => (
          <Secao key={titulo} titulo={titulo}><p className="whitespace-pre-wrap">{texto}</p></Secao>
        ))}
      </div>
    </details>
  );
}
