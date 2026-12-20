import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Check, Copy, Download, Plug } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Panel } from '@/components/ui/Panel';
import { Tabs } from '@/components/ui/Tabs';
import {
  PLUGIN_ARQUIVO, PLUGIN_CAMINHO_DO_DOWNLOAD, PLUGIN_COMANDO_MACOS, PLUGIN_COMANDO_WINDOWS, PLUGIN_COMPATIBILIDADE,
  PLUGIN_PASTA_DO_PACOTE, PLUGIN_PASTA_INSTALADA_MACOS, PLUGIN_PASTA_INSTALADA_WINDOWS, PLUGIN_TAMANHO, PLUGIN_VERSAO,
  RESOLVE_ARQUIVO, RESOLVE_CAMINHO_DO_DOWNLOAD, RESOLVE_COMANDO_MACOS, RESOLVE_COMANDO_WINDOWS, RESOLVE_COMPATIBILIDADE,
  RESOLVE_PASTA_DO_PACOTE, RESOLVE_PASTA_INSTALADA_MACOS, RESOLVE_PASTA_INSTALADA_WINDOWS, RESOLVE_TAMANHO, RESOLVE_VERSAO,
} from '@/lib/pluginDownload';

type Sistema = 'macos' | 'windows';
type Editor = 'premiere' | 'davinci';

/** /plugin?editor=davinci abre a aba do Resolve; qualquer outro valor (ou nenhum) abre a do Premiere. */
const editorDaUrl = (valor: string | null): Editor => (valor === 'davinci' ? 'davinci' : 'premiere');

const ESTILO_BOTAO_DOWNLOAD =
  'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lumos py-2 text-center border border-lumos-yellow bg-lumos-yellow px-4 text-sm font-semibold text-[#161616] transition-colors duration-150 hover:brightness-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumos-yellow';

/** Sistema do navegador, só para abrir a aba certa (quem estiver no celular cai em macOS). */
function sistemaDoNavegador(): Sistema {
  if (typeof navigator === 'undefined') return 'macos';
  return /win/i.test(navigator.platform || navigator.userAgent || '') && !/darwin|mac/i.test(navigator.platform || '') ? 'windows' : 'macos';
}

/** Bloco monoespaçado com botão Copiar. */
function Comando({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 1800);
    } catch { /* sem permissão da área de transferência: a pessoa seleciona o texto */ }
  };
  return (
    <div className="flex items-start gap-2 rounded-lumos border border-lumos-border bg-lumos-bg px-3 py-2">
      <code className="min-w-0 flex-1 select-all break-all font-mono text-xs leading-relaxed text-lumos-text-primary">{texto}</code>
      <button
        type="button"
        onClick={copiar}
        aria-label={copiado ? 'Copiado' : `Copiar: ${texto}`}
        className="inline-flex flex-shrink-0 items-center gap-1 rounded-lumos px-2 py-1 text-[11px] font-semibold text-lumos-text-secondary transition-colors hover:bg-lumos-text-secondary/10 hover:text-lumos-text-primary focus-visible:outline-2 focus-visible:outline-lumos-yellow"
      >
        {copiado ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copiado ? 'Copiado' : 'Copiar'}
      </button>
    </div>
  );
}

const Passos = ({ children }: { children: React.ReactNode }) => (
  <ol className="space-y-4 text-sm leading-relaxed text-lumos-text-primary [counter-reset:passo]">{children}</ol>
);

function Passo({ children }: { children: React.ReactNode }) {
  return (
    <li className="relative pl-9 [counter-increment:passo] before:absolute before:left-0 before:top-0 before:flex before:h-6 before:w-6 before:items-center before:justify-center before:rounded-full before:bg-lumos-yellow/20 before:text-xs before:font-bold before:text-lumos-text-primary before:content-[counter(passo)]">
      <div className="space-y-2">{children}</div>
    </li>
  );
}

const Dica = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-lumos border border-lumos-border bg-lumos-bg px-3 py-2 text-xs leading-relaxed text-lumos-text-secondary">{children}</p>
);

const Nome = ({ children }: { children: React.ReactNode }) => <strong className="font-semibold text-lumos-text-primary">{children}</strong>;
const Cod = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-lumos-bg px-1 py-0.5 font-mono text-[12px] text-lumos-text-primary">{children}</code>
);

/** Passo "Como instalar" para um sistema: uma lista de passos e, abaixo, a pasta onde o plugin fica. */
type InstalacaoProps = { sistema: Sistema };

function InstalarPremiere({ sistema }: InstalacaoProps) {
  return sistema === 'macos' ? (
    <div className="space-y-4">
      <Passos>
        <Passo><p>Descompacte o <Nome>{PLUGIN_ARQUIVO}</Nome>.</p></Passo>
        <Passo>
          <p>Dê duplo clique em <Nome>Instalar-macOS.command</Nome>.</p>
          <Dica>
            Dica (Gatekeeper): se o macOS disser que o arquivo é de um desenvolvedor não identificado, clique com o botão direito em
            Instalar-macOS.command, escolha “Abrir” e confirme. Outra opção: abra o Terminal na pasta descompactada e rode:
          </Dica>
          <Comando texto={PLUGIN_COMANDO_MACOS} />
        </Passo>
        <Passo><p>Feche o Premiere Pro por completo e abra de novo.</p></Passo>
        <Passo><p>Abra uma sequência e vá em <Nome>Janela &gt; Extensões &gt; Lulu Revisão</Nome>.</p></Passo>
      </Passos>
      <p className="text-xs text-lumos-text-secondary">A extensão fica instalada em <Cod>{PLUGIN_PASTA_INSTALADA_MACOS}</Cod></p>
    </div>
  ) : (
    <div className="space-y-4">
      <Passos>
        <Passo><p>Descompacte o <Nome>{PLUGIN_ARQUIVO}</Nome>.</p></Passo>
        <Passo>
          <p>Abra o PowerShell dentro da pasta descompactada e rode (não precisa ser administrador):</p>
          <Comando texto={PLUGIN_COMANDO_WINDOWS} />
        </Passo>
        <Passo><p>Feche o Premiere Pro por completo e abra de novo.</p></Passo>
        <Passo><p>Abra uma sequência e vá em <Nome>Janela &gt; Extensões &gt; Lulu Revisão</Nome>.</p></Passo>
      </Passos>
      <p className="text-xs text-lumos-text-secondary">A extensão fica instalada em <Cod>{PLUGIN_PASTA_INSTALADA_WINDOWS}</Cod></p>
    </div>
  );
}

function InstalarResolve({ sistema }: InstalacaoProps) {
  return sistema === 'macos' ? (
    <div className="space-y-4">
      <Passos>
        <Passo><p>Descompacte o <Nome>{RESOLVE_ARQUIVO}</Nome>.</p></Passo>
        <Passo>
          <p>Dê duplo clique em <Nome>Instalar-macOS.command</Nome>.</p>
          <Dica>
            Dica (Gatekeeper): se o macOS disser que o arquivo é de um desenvolvedor não identificado, clique com o botão direito em
            Instalar-macOS.command, escolha “Abrir” e confirme. Outra opção: abra o Terminal na pasta descompactada e rode:
          </Dica>
          <Comando texto={RESOLVE_COMANDO_MACOS} />
        </Passo>
        <Passo>
          <p>
            O instalador pode pedir a <Nome>senha do Mac</Nome>: a pasta de plugins do DaVinci Resolve é do sistema, e não do seu usuário.
          </p>
        </Passo>
        <Passo><p>Feche o DaVinci Resolve Studio por completo e abra de novo.</p></Passo>
        <Passo>
          <p>Abra uma timeline e vá em <Nome>Workspace &gt; Workflow Integrations &gt; Lulu Revisão</Nome>.</p>
        </Passo>
      </Passos>
      <p className="text-xs text-lumos-text-secondary">O plugin fica instalado em <Cod>{RESOLVE_PASTA_INSTALADA_MACOS}</Cod></p>
    </div>
  ) : (
    <div className="space-y-4">
      <Passos>
        <Passo><p>Descompacte o <Nome>{RESOLVE_ARQUIVO}</Nome>.</p></Passo>
        <Passo>
          <p>
            Abra o PowerShell <Nome>como administrador</Nome> (botão direito &gt; Executar como administrador), entre na pasta
            descompactada e rode:
          </p>
          <Comando texto={RESOLVE_COMANDO_WINDOWS} />
          <Dica>Num PowerShell comum, o script tenta pedir a permissão de administrador sozinho.</Dica>
        </Passo>
        <Passo><p>Feche o DaVinci Resolve Studio por completo e abra de novo.</p></Passo>
        <Passo>
          <p>Abra uma timeline e vá em <Nome>Workspace &gt; Workflow Integrations &gt; Lulu Revisão</Nome>.</p>
        </Passo>
      </Passos>
      <p className="text-xs text-lumos-text-secondary">O plugin fica instalado em <Cod>{RESOLVE_PASTA_INSTALADA_WINDOWS}</Cod></p>
    </div>
  );
}

const Item = ({ titulo, children }: { titulo: React.ReactNode; children: React.ReactNode }) => (
  <div>
    <dt className="font-semibold text-lumos-text-primary">{titulo}</dt>
    <dd className="mt-1 space-y-2 text-lumos-text-secondary">{children}</dd>
  </div>
);

function ProblemasPremiere() {
  return (
    <>
      <Item titulo={<>“Lulu Revisão” não aparece em Janela &gt; Extensões</>}>
        <p>
          Confira se o instalador terminou sem erro, feche o Premiere por completo (Cmd+Q / sair pela bandeja) e abra de novo.
          Rode o instalador outra vez se precisar.
        </p>
        <p>No macOS, no Terminal, estes dois comandos precisam responder 1:</p>
        <Comando texto="defaults read com.adobe.CSXS.11 PlayerDebugMode" />
        <Comando texto="defaults read com.adobe.CSXS.12 PlayerDebugMode" />
      </Item>
      <Item titulo="“Erro de comunicação com o Premiere” ou “Nenhuma sequência ativa” com uma sequência aberta">
        <p>
          Feche e abra o painel. Se continuar, instale a v0.3.1 ou mais nova: as versões anteriores (v0.3.0 e antes) não
          conseguiam falar com o Premiere por um defeito na parte instalada do plugin, que não se atualiza sozinha. O painel
          antigo mostra o aviso de instalador desatualizado no topo, com o botão <Nome>Abrir página do plugin</Nome>.
        </p>
      </Item>
      <Item titulo="O macOS bloqueou o Instalar-macOS.command">
        <p>
          Clique com o botão direito &gt; Abrir, ou rode <Cod>{PLUGIN_COMANDO_MACOS}</Cod> no Terminal. Se o duplo clique abrir o
          arquivo num editor de texto, use também <Cod>{PLUGIN_COMANDO_MACOS}</Cod>.
        </p>
      </Item>
      <Item titulo="Windows: erro ao rodar o script">
        <p>
          Rode o PowerShell DENTRO da pasta descompactada. Se aparecer erro de execução de script, use o comando com{' '}
          <Cod>-ExecutionPolicy Bypass</Cod> exatamente como na aba Windows acima.
        </p>
      </Item>
      <Item titulo="“Não encontrei a extensão compilada ao lado deste script”">
        <p>
          O zip não foi descompactado inteiro ou o script foi rodado de outra pasta. Descompacte de novo e rode de dentro de{' '}
          <Cod>{PLUGIN_PASTA_DO_PACOTE}</Cod>.
        </p>
      </Item>
    </>
  );
}

function ProblemasResolve() {
  return (
    <>
      <Item titulo={<>“Lulu Revisão” não aparece em Workspace &gt; Workflow Integrations</>}>
        <p>
          Confira três coisas: (1) é o <Nome>DaVinci Resolve Studio</Nome> (a versão gratuita não tem o menu Workflow Integrations);
          (2) o plugin está na pasta do <Nome>sistema</Nome> mostrada em “Como instalar”, e não numa pasta do seu usuário; (3) você fechou o
          Resolve por completo e abriu de novo depois de instalar.
        </p>
      </Item>
      <Item titulo="O instalador pediu senha de administrador">
        <p>
          É normal: a pasta de plugins do DaVinci Resolve é do sistema. No macOS, digite a senha do Mac. No Windows, aceite a janela de
          permissão ou abra o PowerShell como administrador e rode o comando de novo.
        </p>
      </Item>
      <Item titulo="“Não consegui conectar ao DaVinci Resolve”">
        <p>
          O painel abriu, mas não achou o módulo da Blackmagic. Rode o instalador de novo (ele copia o módulo que vem com o Resolve) e
          confira se você usa o Studio, instalado a partir do site da Blackmagic.
        </p>
      </Item>
      <Item titulo="O playhead não mexe ao clicar no comentário">
        <p>
          Abra a página <Nome>Edit</Nome> do DaVinci Resolve. Nas páginas Media e Fusion o Resolve não deixa o plugin mover o playhead.
        </p>
      </Item>
      <Item titulo="O macOS bloqueou o Instalar-macOS.command">
        <p>
          Clique com o botão direito &gt; Abrir, ou rode <Cod>{RESOLVE_COMANDO_MACOS}</Cod> no Terminal.
        </p>
      </Item>
      <Item titulo="Windows: erro ao rodar o script">
        <p>
          Rode o PowerShell como administrador DENTRO da pasta descompactada, com o comando exatamente como na aba Windows acima
          (<Cod>-ExecutionPolicy Bypass</Cod>).
        </p>
      </Item>
      <Item titulo="“Não encontrei o plugin compilado ao lado deste script”">
        <p>
          O zip não foi descompactado inteiro ou o script foi rodado de outra pasta. Descompacte de novo e rode de dentro de{' '}
          <Cod>{RESOLVE_PASTA_DO_PACOTE}</Cod>.
        </p>
      </Item>
    </>
  );
}

/** Seções da wiki, na ordem do índice. O id é a âncora (#instalar). */
const SECOES = [
  { id: 'visao-geral', titulo: '1. Visão geral e downloads' },
  { id: 'instalar', titulo: '2. Instalar passo a passo' },
  { id: 'conectar', titulo: '3. Conectar sua conta' },
  { id: 'usar', titulo: '4. Guia de uso' },
  { id: 'atualizacoes', titulo: '5. Atualizações automáticas' },
  { id: 'problemas', titulo: '6. Problemas e perguntas frequentes' },
  { id: 'sem-plugin', titulo: '7. Alternativa sem plugin' },
] as const;

/** Cartão de download: o link é um <a download> (arquivo em public/downloads), nunca uma rota do app. */
function CartaoPremiere() {
  return (
    <Panel className="border-lumos-yellow/40">
      <div className="flex flex-col gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-base font-semibold text-lumos-text-primary">Plugin para Adobe Premiere Pro</p>
          <p className="text-sm text-lumos-text-secondary">Versão v{PLUGIN_VERSAO} · {PLUGIN_TAMANHO}</p>
          <p className="text-sm text-lumos-text-secondary">{PLUGIN_COMPATIBILIDADE}</p>
          <p className="text-xs text-lumos-text-secondary">Premiere Pro 24 ou mais novo. Não precisa instalar Node.js nem npm.</p>
        </div>
        <a
          href={PLUGIN_CAMINHO_DO_DOWNLOAD}
          download={PLUGIN_ARQUIVO}
          className={ESTILO_BOTAO_DOWNLOAD}
        >
          <Download className="h-4 w-4" />
          Baixar plugin para Premiere Pro
        </a>
      </div>
    </Panel>
  );
}

function CartaoResolve() {
  return (
    <Panel className="border-lumos-yellow/40">
      <div className="flex flex-col gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-base font-semibold text-lumos-text-primary">Plugin para DaVinci Resolve Studio</p>
          <p className="text-sm text-lumos-text-secondary">Versão v{RESOLVE_VERSAO} · {RESOLVE_TAMANHO}</p>
          <p className="text-sm text-lumos-text-secondary">{RESOLVE_COMPATIBILIDADE}</p>
          <p className="text-xs text-lumos-text-secondary">Resolve Studio (versão paga) 18 a 20+. Não precisa instalar Node.js nem npm.</p>
        </div>
        <a
          href={RESOLVE_CAMINHO_DO_DOWNLOAD}
          download={RESOLVE_ARQUIVO}
          className={ESTILO_BOTAO_DOWNLOAD}
        >
          <Download className="h-4 w-4" />
          Baixar plugin para DaVinci Resolve Studio
        </a>
      </div>
    </Panel>
  );
}

const Titulo = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <h2 id={id} className="scroll-mt-24 text-lg font-bold text-lumos-text-primary">{children}</h2>
);

const Sub = ({ children }: { children: React.ReactNode }) => (
  <h3 className="pt-2 text-sm font-semibold text-lumos-text-primary">{children}</h3>
);

export default function PluginGuia() {
  const [sistema, setSistema] = useState<Sistema>(sistemaDoNavegador);
  const [busca, setBusca] = useSearchParams();
  const editor = editorDaUrl(busca.get('editor'));
  const doResolve = editor === 'davinci';
  const nomeEditor = doResolve ? 'DaVinci Resolve Studio' : 'Premiere Pro';
  const nomeTimeline = doResolve ? 'timeline' : 'sequência';

  const trocarEditor = (id: string) => {
    const proximo = new URLSearchParams(busca);
    if (id === 'davinci') proximo.set('editor', 'davinci');
    else proximo.delete('editor');
    setBusca(proximo, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader
        title="Plugin Lulu Revisão"
        subtitle="Veja e responda os comentários da revisão do Lulu direto na timeline do Premiere Pro ou do DaVinci Resolve Studio."
        icon={<Plug className="h-7 w-7 text-lumos-yellow" />}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        {/* Índice: lateral no desktop, em linha no celular */}
        <nav aria-label="Índice do guia" className="lg:sticky lg:top-4 lg:self-start">
          <ul className="flex gap-2 overflow-x-auto pb-1 no-scrollbar lg:flex-col lg:gap-1 lg:overflow-visible">
            {SECOES.map(secao => (
              <li key={secao.id} className="flex-shrink-0">
                <a
                  href={`#${secao.id}`}
                  className="block whitespace-nowrap rounded-lumos border border-lumos-border px-3 py-1.5 text-xs font-medium text-lumos-text-secondary transition-colors hover:bg-lumos-text-secondary/10 hover:text-lumos-text-primary focus-visible:outline-2 focus-visible:outline-lumos-yellow lg:whitespace-normal lg:border-transparent"
                >
                  {secao.titulo}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-10">
          {/* 1 — Visão geral */}
          <section className="space-y-4" aria-labelledby="visao-geral">
            <Titulo id="visao-geral">1. Visão geral e downloads</Titulo>
            <p className="text-sm leading-relaxed text-lumos-text-secondary">
              O <Nome>Lulu Revisão</Nome> é um painel que roda dentro do editor. Ele mostra os comentários da revisão do Lulu, leva o
              playhead até cada um, cria marcadores na timeline, deixa você responder e marcar como resolvido, exporta os desenhos em
              PNG e envia uma nova versão do vídeo. A versão atual é a <Nome>v{PLUGIN_VERSAO}</Nome>.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <CartaoPremiere />
              <CartaoResolve />
            </div>
            <div role="note" className="flex items-start gap-3 rounded-lumos border border-lumos-yellow/50 bg-lumos-yellow/10 px-4 py-3 text-sm leading-relaxed text-lumos-text-primary">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-lumos-yellow" aria-hidden="true" />
              <p>
                <strong className="font-semibold">O plugin funciona só no DaVinci Resolve Studio (versão paga).</strong> A versão gratuita
                do Resolve não tem o menu Workflow Integrations, que é por onde o plugin abre. Na versão gratuita do Resolve, use o botão{' '}
                <Nome>Exportar marcadores</Nome> (EDL, CSV ou FCPXML) no player de revisão do Lulu: veja a seção 7.
              </p>
            </div>
            <Dica>
              Escolha abaixo o seu editor: as seções 2 a 4 e 6 mostram o passo a passo dele. Na seção 2, escolha também o seu sistema (macOS
              ou Windows).
            </Dica>
            <Tabs
              items={[{ id: 'premiere', label: 'Premiere Pro' }, { id: 'davinci', label: 'DaVinci Resolve Studio' }]}
              value={editor}
              onChange={trocarEditor}
            />
          </section>

          {/* 2 — Instalar */}
          <section className="space-y-4" aria-labelledby="instalar">
            <Titulo id="instalar">2. Instalar passo a passo ({nomeEditor})</Titulo>
            <Panel title="Como instalar">
              <Tabs
                items={[{ id: 'macos', label: 'macOS' }, { id: 'windows', label: 'Windows' }]}
                value={sistema}
                onChange={id => setSistema(id as Sistema)}
                className="mb-5"
              />
              {doResolve ? <InstalarResolve sistema={sistema} /> : <InstalarPremiere sistema={sistema} />}
            </Panel>
            {doResolve ? (
              <Dica>
                O instalador do Resolve também copia o módulo <Cod>WorkflowIntegration.node</Cod> que já vem com o seu DaVinci Resolve
                Studio. Por isso o Resolve precisa estar instalado no computador antes de rodar o instalador, e o módulo não vai dentro do zip.
              </Dica>
            ) : (
              <Dica>
                O instalador liga o <Cod>PlayerDebugMode</Cod> do Premiere para o painel aparecer. Isso é normal para extensões que não
                passam pela loja da Adobe.
              </Dica>
            )}
          </section>

          {/* 3 — Conectar */}
          <section className="space-y-4" aria-labelledby="conectar">
            <Titulo id="conectar">3. Conectar sua conta</Titulo>
            <Panel title="Entrar com o Lulu">
              <Passos>
                <Passo>
                  <p>
                    No painel Lulu Revisão, clique em <Nome>Entrar com Lulu</Nome>. O plugin mostra um código <Cod>LULU-XXXX</Cod> e abre o
                    navegador na tela /plugin/conectar do Lulu.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    Entre com sua conta do Lulu, confira se o código é o mesmo e clique em <Nome>Autorizar plugin no Premiere / DaVinci</Nome>.
                    Depois volte para o editor.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Equipe interna:</Nome> entre com o seu login de sempre. O plugin enxerga os projetos e os comentários que você
                    já vê no Lulu, inclusive os do cliente.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Acesso Freela:</Nome> entre com a conta de freela. O plugin mostra só os projetos, vídeos e comentários que a Lumos liberou
                    para você. Comentários de cliente só aparecem se a sua permissão incluir isso.
                  </p>
                </Passo>
              </Passos>
              <Dica>
                Quer testar antes? Na primeira tela do painel, marque “Modo demonstração (offline)” e entre como Equipe ou Acesso Freela. A
                demonstração usa projetos de exemplo e não mexe em nada real
                {doResolve ? ' (no Resolve, os marcadores de exemplo ainda vão para a timeline aberta).' : ' (no Premiere, os marcadores de exemplo ainda vão para a sequência aberta).'}
              </Dica>
            </Panel>
          </section>

          {/* 4 — Guia de uso */}
          <section className="space-y-4" aria-labelledby="usar">
            <Titulo id="usar">4. Guia de uso ({nomeEditor})</Titulo>
            <Panel title="Do projeto aos marcadores">
              <Passos>
                <Passo>
                  <p>
                    <Nome>Abra o projeto e a versão.</Nome> Abra uma {nomeTimeline}
                    {doResolve ? ' na página Edit' : ''}, escolha o projeto, o vídeo e a versão no painel. Dá para buscar por projeto, cliente ou
                    arquivo. O plugin sugere a versão com nome parecido com o da {nomeTimeline} aberta.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Sincronize os marcadores.</Nome> Clique em <Nome>Sincronizar marcadores</Nome>: os comentários viram marcadores na
                    timeline, sem duplicar quando sincronizar de novo. Os marcadores que você mesmo criou nunca são apagados nem trocados.
                  </p>
                  {doResolve && (
                    <Dica>
                      O Resolve aceita um marcador por quadro. Dois comentários no mesmo quadro aparecem juntos em um só marcador (o nome mostra
                      “[2 comentários]” e a nota traz os dois textos).
                    </Dica>
                  )}
                </Passo>
                <Passo>
                  <p>
                    <Nome>Navegue e filtre.</Nome> Clique num comentário para levar o playhead ao quadro certo. Se o playhead não cair no quadro
                    certo, ajuste o <Nome>Deslocamento</Nome>. Os filtros Todos, Pendentes, Cliente e Equipe ajudam a achar o que falta.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Veja o desenho.</Nome> Em comentários com desenho, clique em <Nome>Ver desenho</Nome> para ver a marcação feita na
                    revisão sobre o quadro.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Resolva.</Nome> Marque <Nome>Resolvido</Nome> no comentário para dar o ajuste como resolvido no Lulu; o marcador fica
                    verde. O freela só resolve quando a permissão dele permite.
                  </p>
                </Passo>
                <Passo>
                  <p>
                    <Nome>Responda.</Nome> Clique em <Nome>Responder</Nome>, escreva e envie. A resposta aparece embaixo do comentário no painel
                    e também na tela de revisão do Lulu. Se a internet cair, o texto continua no campo para você tentar de novo.
                  </p>
                </Passo>
              </Passos>
            </Panel>

            <Panel title="Ferramentas da versão">
              <p className="mb-3 text-sm text-lumos-text-secondary">
                No fim da lista de comentários há o bloco <Nome>Ferramentas da versão</Nome>, com as três ferramentas abaixo.
              </p>
              <div className="space-y-5 text-sm leading-relaxed text-lumos-text-primary">
                <div className="space-y-2">
                  <Sub>Exportar desenhos PNG</Sub>
                  <p>
                    Cada desenho da revisão vira um PNG com fundo transparente (1920×1080), pronto para colocar numa trilha acima do vídeo
                    como referência. Use <Nome>Exportar PNG</Nome> num comentário ou <Nome>Exportar desenhos PNG</Nome> para todos da
                    versão. Na primeira vez o painel pede a pasta de destino. Os arquivos se chamam, por exemplo,{' '}
                    <Cod>00-01-12-04_ana-lumos-corrigir-o-logo.png</Cod>: o começo é o tempo do comentário (horas, minutos, segundos e quadros). O
                    painel nunca sobrescreve um arquivo que já existe.
                  </p>
                  <Dica>O desenho cobre o quadro inteiro. Se a sua {nomeTimeline} não for 16:9, a camada precisa ser esticada ao quadro todo, como o player de revisão faz.</Dica>
                </div>
                <div className="space-y-2">
                  <Sub>Reconciliar marcadores entre versões</Sub>
                  <p>
                    Quando você troca da v1 para a v2 do mesmo vídeo, o painel avisa. Clique em <Nome>Conferir marcadores</Nome> para ver o
                    resumo: quantos marcadores da Lulu estão <Nome>resolvidos</Nome>, <Nome>mantidos</Nome> (abertos), <Nome>novos</Nome> e{' '}
                    <Nome>removidos</Nome> (que não existem na versão escolhida). Nada muda até você clicar em <Nome>Aplicar</Nome>. Só
                    marcadores criados pela Lulu são alterados ou apagados; os seus ficam como estão.
                  </p>
                </div>
                <div className="space-y-2">
                  <Sub>Enviar nova versão</Sub>
                  <p>
                    Escolha um arquivo MP4 ou MOV (até 10 GB), escreva uma nota se quiser e clique em <Nome>Enviar nova versão</Nome>. O vídeo
                    vai direto para o Drive da Lulu, com barra de progresso. Se a conexão cair, clique em tentar de novo: o que já subiu
                    não sobe outra vez. No fim aparece “Nova versão vNN registrada” ou “a nova versão aparece em até 3 minutos”, e o painel
                    pode abrir a versão nova para você reconciliar os marcadores. O nome do arquivo vira o da próxima versão
                    (por exemplo, <Cod>Filme_v03.mp4</Cod>).
                  </p>
                  <Dica>
                    Equipe pode enviar em qualquer vídeo. Freela só envia na tarefa que está atribuída a ele e enquanto ela estiver aberta.
                  </Dica>
                </div>
              </div>
            </Panel>
          </section>

          {/* 5 — Atualizações automáticas */}
          <section className="space-y-4" aria-labelledby="atualizacoes">
            <Titulo id="atualizacoes">5. Atualizações automáticas</Titulo>
            <Panel title="A interface se atualiza sozinha">
              <div className="space-y-3 text-sm leading-relaxed text-lumos-text-primary">
                <p>
                  A partir da <Nome>v0.3.0</Nome>, a interface do painel (telas, botões, comentários, respostas) se atualiza sozinha a cada
                  novidade publicada no Lulu. Para receber, basta <Nome>fechar e abrir o painel</Nome> (ou clicar em <Nome>Verificar atualização</Nome>{' '}
                  no rodapé). <Nome>Não precisa baixar nada</Nome> para atualizações da interface.
                </p>
                <ul className="list-disc space-y-1 pl-5 text-lumos-text-secondary">
                  <li>
                    <Nome>Só reinstale quando o painel avisar.</Nome> O instalador (a parte que conversa com o {nomeEditor}) muda raramente.
                    Quando for preciso, aparece um aviso no topo do painel com o botão <Nome>Abrir página do plugin</Nome>; baixe o pacote novo
                    aqui e rode o instalador de novo.
                  </li>
                  <li>
                    <Nome>Sem internet, o painel abre normalmente</Nome>, com a versão que veio no instalador. O rodapé mostra{' '}
                    <Nome>local (offline)</Nome>; com internet, mostra <Nome>atualizada online</Nome>.
                  </li>
                  <li>
                    O rodapé mostra duas versões: a da <Nome>UI</Nome> (a interface, que se atualiza sozinha) e a do <Nome>Instalador</Nome>{' '}
                    (o que você instalou).
                  </li>
                </ul>
                <Dica>
                  Quem está na v0.3.0 ou anterior precisa instalar a v0.3.1 <strong className="font-semibold">uma única vez, manualmente</strong>{' '}
                  (baixe na seção 1). Depois disso, as atualizações da interface chegam sozinhas.
                </Dica>
              </div>
            </Panel>
          </section>

          {/* 6 — Problemas */}
          <section className="space-y-4" aria-labelledby="problemas">
            <Titulo id="problemas">6. Problemas e perguntas frequentes ({nomeEditor})</Titulo>
            <Panel title="Solução de problemas comuns">
              <dl className="space-y-4 text-sm leading-relaxed">
                {doResolve ? <ProblemasResolve /> : <ProblemasPremiere />}
                <Item titulo="O código ou o link expirou">
                  <p>
                    Aparece “Este código expirou. Gere um novo código no plugin.” No painel, clique em <Nome>Entrar com Lulu</Nome> de novo para gerar outro código.
                  </p>
                </Item>
                <Item titulo="Entrou com a conta errada">
                  <p>Na tela /plugin/conectar, use “Não é você? Sair” e entre com a conta certa.</p>
                </Item>
                <Item titulo="“Sessão expirada. Entre de novo.”">
                  <p>A sessão do plugin dura 30 dias, ou menos se o acesso for revogado. Entre de novo pelo plugin.</p>
                </Item>
                <Item titulo="Os marcadores caem no quadro errado (FPS e drop-frame)">
                  <p>
                    Confira o fps da {nomeTimeline} e o da versão no topo do painel. Se forem diferentes, o playhead usa o tempo real, na grade
                    da {nomeTimeline}. Em 29,97 e 59,94 fps o painel segue o formato de tempo da {nomeTimeline} (com ou sem drop-frame). Se ainda
                    estiver deslocado, ajuste o <Nome>Deslocamento</Nome> em frames e teste <Nome>TC absoluto</Nome> em vez de <Nome>Início do vídeo</Nome>.
                  </p>
                </Item>
                <Item titulo="O envio da nova versão parou ou deu erro">
                  <p>
                    Confira a internet e clique em tentar de novo: o envio continua de onde parou. Só MP4 e MOV são aceitos. Se for
                    freela, a tarefa do vídeo precisa estar atribuída a você e aberta.
                  </p>
                </Item>
              </dl>
            </Panel>
          </section>

          {/* 7 — Alternativa sem plugin */}
          <section className="space-y-4" aria-labelledby="sem-plugin">
            <Titulo id="sem-plugin">7. Alternativa sem plugin</Titulo>
            <Panel title="Exportar marcadores (EDL, CSV ou FCPXML)">
              <div className="space-y-3 text-sm leading-relaxed text-lumos-text-primary">
                <p>
                  Não dá para usar o plugin (Resolve gratuito, outro editor ou computador sem permissão para instalar)? Abra o vídeo na tela de
                  revisão do Lulu e use o botão <Nome>Exportar marcadores</Nome>. Ele gera um arquivo com os comentários como marcadores:
                </p>
                <ul className="list-disc space-y-1 pl-5 text-lumos-text-secondary">
                  <li><Nome>EDL</Nome> (DaVinci Resolve): no Resolve, Media Pool &gt; Timelines &gt; Import &gt; Timeline Markers from EDL.</li>
                  <li><Nome>CSV</Nome> (Premiere / planilha): lista dos marcadores, útil para conferir ou para scripts de importação.</li>
                  <li><Nome>FCPXML</Nome> (Resolve, Premiere, Final Cut): importa como uma timeline nova com os marcadores.</li>
                </ul>
                <p>
                  Informe o timecode em que a sua timeline começa (no Resolve, timelines novas começam em 01:00:00:00). Esse caminho é só de
                  ida: não tem resposta, resolvido nem envio de versão.
                </p>
              </div>
            </Panel>
          </section>
        </div>
      </div>
    </div>
  );
}
