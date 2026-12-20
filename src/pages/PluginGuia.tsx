import { useState } from 'react';
import { Check, Copy, Download, Plug } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Panel } from '@/components/ui/Panel';
import { Tabs } from '@/components/ui/Tabs';
import {
  PLUGIN_ARQUIVO, PLUGIN_CAMINHO_DO_DOWNLOAD, PLUGIN_COMANDO_MACOS, PLUGIN_COMANDO_WINDOWS, PLUGIN_COMPATIBILIDADE,
  PLUGIN_PASTA_DO_PACOTE, PLUGIN_PASTA_INSTALADA_MACOS, PLUGIN_PASTA_INSTALADA_WINDOWS, PLUGIN_TAMANHO, PLUGIN_VERSAO,
} from '@/lib/pluginDownload';

type Sistema = 'macos' | 'windows';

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

export default function PluginGuia() {
  const [sistema, setSistema] = useState<Sistema>(sistemaDoNavegador);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader
        title="Plugin Lulu Revisão"
        subtitle="Veja os comentários da revisão do Lulu direto na timeline do Premiere Pro."
        icon={<Plug className="h-7 w-7 text-lumos-yellow" />}
      />

      {/* Download */}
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
            className="inline-flex h-12 flex-shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lumos border border-lumos-yellow bg-lumos-yellow px-6 text-sm font-semibold text-[#161616] transition-colors duration-150 hover:brightness-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumos-yellow"
          >
            <Download className="h-4 w-4" />
            Baixar plugin para Premiere Pro
          </a>
        </div>
      </Panel>

      {/* Instalar */}
      <Panel title="Como instalar">
        <Tabs
          items={[{ id: 'macos', label: 'macOS' }, { id: 'windows', label: 'Windows' }]}
          value={sistema}
          onChange={id => setSistema(id as Sistema)}
          className="mb-5"
        />
        {sistema === 'macos' ? (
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
        )}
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
              <Nome>Autorizar plugin no Premiere / DaVinci</Nome>. Depois volte para o Premiere.
            </p>
          </Passo>
          <Passo>
            <p>Escolha o projeto, o vídeo e a versão. O plugin sugere a versão com nome parecido com o da sequência aberta.</p>
          </Passo>
          <Passo>
            <p>Clique num comentário para levar o playhead ao quadro certo. Se o playhead não cair no quadro certo, ajuste o <Nome>Deslocamento</Nome>.</p>
          </Passo>
          <Passo>
            <p>
              Clique em <Nome>Sincronizar marcadores</Nome>: os comentários viram marcadores na timeline, sem duplicar quando sincronizar de novo.
            </p>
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
          demonstração usa projetos de exemplo e não mexe em nada real (no Premiere, os marcadores de exemplo ainda vão para a sequência aberta).
        </Dica>
      </Panel>

      {/* Problemas */}
      <Panel title="Solução de problemas comuns">
        <dl className="space-y-4 text-sm leading-relaxed">
          <div>
            <dt className="font-semibold text-lumos-text-primary">“Lulu Revisão” não aparece em Janela &gt; Extensões</dt>
            <dd className="mt-1 space-y-2 text-lumos-text-secondary">
              <p>
                Confira se o instalador terminou sem erro, feche o Premiere por completo (Cmd+Q / sair pela bandeja) e abra de novo.
                Rode o instalador outra vez se precisar.
              </p>
              <p>No macOS, no Terminal, estes dois comandos precisam responder 1:</p>
              <Comando texto="defaults read com.adobe.CSXS.11 PlayerDebugMode" />
              <Comando texto="defaults read com.adobe.CSXS.12 PlayerDebugMode" />
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">O macOS bloqueou o Instalar-macOS.command</dt>
            <dd className="mt-1 text-lumos-text-secondary">
              Clique com o botão direito &gt; Abrir, ou rode <Cod>{PLUGIN_COMANDO_MACOS}</Cod> no Terminal. Se o duplo clique abrir o
              arquivo num editor de texto, use também <Cod>{PLUGIN_COMANDO_MACOS}</Cod>.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">Windows: erro ao rodar o script</dt>
            <dd className="mt-1 text-lumos-text-secondary">
              Rode o PowerShell DENTRO da pasta descompactada. Se aparecer erro de execução de script, use o comando com{' '}
              <Cod>-ExecutionPolicy Bypass</Cod> exatamente como na aba Windows acima.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">“Não encontrei a extensão compilada ao lado deste script”</dt>
            <dd className="mt-1 text-lumos-text-secondary">
              O zip não foi descompactado inteiro ou o script foi rodado de outra pasta. Descompacte de novo e rode de dentro de{' '}
              <Cod>{PLUGIN_PASTA_DO_PACOTE}</Cod>.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">O código ou o link expirou</dt>
            <dd className="mt-1 text-lumos-text-secondary">
              Aparece “Este código expirou. Gere um novo código no plugin.” No painel, clique em <Nome>Entrar com Lulu</Nome> de novo para gerar outro código.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">Entrou com a conta errada</dt>
            <dd className="mt-1 text-lumos-text-secondary">Na tela /plugin/conectar, use “Não é você? Sair” e entre com a conta certa.</dd>
          </div>
          <div>
            <dt className="font-semibold text-lumos-text-primary">“Sessão expirada. Entre de novo.”</dt>
            <dd className="mt-1 text-lumos-text-secondary">Entre de novo pelo plugin.</dd>
          </div>
        </dl>
      </Panel>

      <p className="pb-2 text-xs leading-relaxed text-lumos-text-secondary">
        DaVinci Resolve Studio: o plugin para o Resolve chega na próxima fase. Enquanto isso, quem edita no Resolve pode usar o botão
        “Exportar marcadores” (EDL, CSV ou FCPXML) no player de revisão do Lulu.
      </p>
    </div>
  );
}
