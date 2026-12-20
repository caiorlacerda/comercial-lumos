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
  'inline-flex h-12 flex-shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lumos border border-lumos-yellow bg-lumos-yellow px-6 text-sm font-semibold text-[#161616] transition-colors duration-150 hover:brightness-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumos-yellow';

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

export default function PluginGuia() {
  const [sistema, setSistema] = useState<Sistema>(sistemaDoNavegador);
  const [busca, setBusca] = useSearchParams();
  const editor = editorDaUrl(busca.get('editor'));
  const doResolve = editor === 'davinci';

  const trocarEditor = (id: string) => {
    const proximo = new URLSearchParams(busca);
    if (id === 'davinci') proximo.set('editor', 'davinci');
    else proximo.delete('editor');
    setBusca(proximo, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader
        title="Plugin Lulu Revisão"
        subtitle="Veja os comentários da revisão do Lulu direto na timeline do Premiere Pro ou do DaVinci Resolve Studio."
        icon={<Plug className="h-7 w-7 text-lumos-yellow" />}
      />

      <Tabs
        items={[{ id: 'premiere', label: 'Premiere Pro' }, { id: 'davinci', label: 'DaVinci Resolve Studio' }]}
        value={editor}
        onChange={trocarEditor}
      />

      {/* Download */}
      {doResolve ? (
        <Panel className="border-lumos-yellow/40">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-base font-semibold text-lumos-text-primary">Plugin para DaVinci Resolve Studio</p>
              <p className="text-sm text-lumos-text-secondary">Versão v{RESOLVE_VERSAO} · {RESOLVE_TAMANHO}</p>
              <p className="text-sm text-lumos-text-secondary">{RESOLVE_COMPATIBILIDADE}</p>
              <p className="text-xs text-lumos-text-secondary">Não precisa instalar Node.js nem npm.</p>
            </div>
            {/* Âncora com download: é um arquivo, não uma rota do app. */}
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
      ) : (
        <Panel className="border-lumos-yellow/40">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-base font-semibold text-lumos-text-primary">Plugin para Adobe Premiere Pro</p>
              <p className="text-sm text-lumos-text-secondary">Versão v{PLUGIN_VERSAO} · {PLUGIN_TAMANHO}</p>
              <p className="text-sm text-lumos-text-secondary">{PLUGIN_COMPATIBILIDADE}</p>
              <p className="text-xs text-lumos-text-secondary">Não precisa instalar Node.js nem npm.</p>
            </div>
            {/* Âncora com download: é um arquivo, não uma rota do app. */}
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
      )}

      {doResolve && (
        <div role="note" className="flex items-start gap-3 rounded-lumos border border-lumos-yellow/50 bg-lumos-yellow/10 px-4 py-3 text-sm leading-relaxed text-lumos-text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-lumos-yellow" aria-hidden="true" />
          <p>
            <strong className="font-semibold">O plugin funciona só no DaVinci Resolve Studio (versão paga).</strong> Na versão gratuita do
            Resolve, use o botão <Nome>Exportar marcadores</Nome> (EDL, CSV ou FCPXML) no player de revisão do Lulu.
          </p>
        </div>
      )}

      {/* Instalar */}
      <Panel title="Como instalar">
        <Tabs
          items={[{ id: 'macos', label: 'macOS' }, { id: 'windows', label: 'Windows' }]}
          value={sistema}
          onChange={id => setSistema(id as Sistema)}
          className="mb-5"
        />
        {doResolve ? <InstalarResolve sistema={sistema} /> : <InstalarPremiere sistema={sistema} />}
      </Panel>

      {/* Usar */}
      <Panel title="Como conectar e usar">
        <Passos>
          <Passo>
            <p>
              No painel Lulu Revisão, clique em <Nome>Entrar com Lulu</Nome>. O plugin mostra um código <Cod>LULU-XXXX</Cod> e abre o
              navegador na tela /plugin/conectar do Lulu.
            </p>
          </Passo>
          <Passo>
            <p>
              Entre com sua conta do Lulu (equipe interna ou Acesso Freela), confira se o código é o mesmo e clique em{' '}
              <Nome>Autorizar plugin no Premiere / DaVinci</Nome>. Depois volte para o editor.
            </p>
          </Passo>
          <Passo>
            <p>
              Escolha o projeto, o vídeo e a versão. O plugin sugere a versão com nome parecido com o da{' '}
              {doResolve ? 'timeline aberta' : 'sequência aberta'}.
            </p>
          </Passo>
          <Passo>
            <p>Clique num comentário para levar o playhead ao quadro certo. Se o playhead não cair no quadro certo, ajuste o <Nome>Deslocamento</Nome>.</p>
          </Passo>
          <Passo>
            <p>
              Clique em <Nome>Sincronizar marcadores</Nome>: os comentários viram marcadores na timeline, sem duplicar quando sincronizar de novo.
            </p>
            {doResolve && (
              <Dica>
                O Resolve aceita um marcador por quadro. Dois comentários no mesmo quadro aparecem juntos em um só marcador (o nome mostra
                “[2 comentários]” e a nota traz os dois textos).
              </Dica>
            )}
          </Passo>
          <Passo>
            <p>Clique no marcador ou no comentário para ver o desenho feito na revisão sobre o quadro.</p>
          </Passo>
          <Passo>
            <p>
              Marque <Nome>Resolvido</Nome> no comentário para dar o ajuste como resolvido no Lulu; o marcador fica verde. O freela só
              resolve quando a permissão dele permite, e só vê comentários de cliente quando liberado.
            </p>
          </Passo>
        </Passos>
        <Dica>
          Quer testar antes? Na primeira tela do painel, marque “Modo demonstração (offline)” e entre como Equipe ou Acesso Freela. A
          demonstração usa projetos de exemplo e não mexe em nada real
          {doResolve ? ' (no Resolve, os marcadores de exemplo ainda vão para a timeline aberta).' : ' (no Premiere, os marcadores de exemplo ainda vão para a sequência aberta).'}
        </Dica>
      </Panel>

      {/* Problemas */}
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
            <p>Entre de novo pelo plugin.</p>
          </Item>
        </dl>
      </Panel>
    </div>
  );
}
