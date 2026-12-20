# Lulu Revisão para DaVinci Resolve Studio

Plugin **Workflow Integration** (Electron) do DaVinci Resolve **Studio** 18, 19 e 20+, macOS e Windows. Mostra no painel os comentários da revisão do Lulu e leva o playhead e os marcadores para a timeline.

O painel (interface, login `LULU-XXXX`, cliente da API, timecode, cores e modo demonstração) é o mesmo `LuluApp` do Premiere, vindo de `@lulu/core`. Este pacote só traz o adaptador do Resolve.

> A versão **gratuita** do Resolve não tem Workflow Integrations. Nela, use o botão "Exportar marcadores" (EDL, CSV ou FCPXML) no player de revisão do Lulu.

## Como é feito

```
host/
  manifest.xml   Id com.produtoralumos.lulu.resolve, nome "Lulu Revisão", FilePath main.js
  package.json   { main: "main.js" }
  main.js        processo principal (CommonJS, sem dependências npm)
  preload.js     window.luluResolve = { call, openExternal, isResolve }
src/
  main.tsx       usa ResolveBridge se window.luluResolve existir; senão o mock (modo navegador, simulated)
  resolveBridge.ts            NleBridge sobre a interface ResolveApi
  resolve/api.ts              ResolveApi + implementação sobre o IPC do preload
  resolve/timecode.ts         FPS ("29.97 DF") e timecode HH:MM:SS:FF / ;FF ⇄ quadros
  resolve/sequence.ts         timeline do Resolve → SequenceInfo do núcleo
  resolve/markers.ts          plano de marcadores (agrupamento, colisões)
  resolve/sync.ts             executa o plano no Resolve
test/                          Vitest, com um Resolve falso
```

`npm run build` (aqui ou em `plugin-nle/`) gera `dist/` pronto para o Resolve:

```
dist/manifest.xml  dist/package.json  dist/main.js  dist/preload.js
dist/client/index.html  dist/client/assets/panel.js  dist/client/assets/style.css
```

O `WorkflowIntegration.node` é da Blackmagic e **não** é versionado nem vai no zip. O `main.js` procura primeiro ao lado dele (o instalador copia o do computador do editor) e depois na pasta `Developer` do Resolve:

- macOS: `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Workflow Integrations/Examples/SamplePlugin/WorkflowIntegration.node`
- Windows: `%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node`

Sem o módulo, o painel abre mesmo assim e mostra: "Não consegui conectar ao DaVinci Resolve. Reinstale o plugin pelo instalador do pacote."

## Segurança do IPC

O painel roda com `contextIsolation`, `sandbox` e sem `nodeIntegration`. Ele só fala com o Resolve por `window.luluResolve.call(método, args)`, e o `main.js` aceita **apenas** estes métodos, validando tipo e quantidade dos argumentos:

`GetProductName`, `GetVersionString`, `GetCurrentPage`, `OpenPage`, `ProjectManager.GetCurrentProject`, `Project.GetCurrentTimeline`, `Project.GetSetting`, `Timeline.GetName`, `Timeline.GetUniqueId`, `Timeline.GetStartFrame`, `Timeline.GetEndFrame`, `Timeline.GetStartTimecode`, `Timeline.GetSetting`, `Timeline.GetCurrentTimecode`, `Timeline.SetCurrentTimecode`, `Timeline.GetMarkers`, `Timeline.AddMarker`, `Timeline.DeleteMarkerAtFrame`.

Qualquer outro método volta como erro. `ProjectManager.GetCurrentProject` e `Project.GetCurrentTimeline` devolvem só `true`/`false` (objetos do Resolve não atravessam o IPC; projeto e timeline atuais são buscados de novo a cada chamada). As operações rodam numa fila, uma por vez. `openExternal` só abre `https://app.produtoralumos.com.br/plugin/conectar` (com `?code=` opcional). Janelas novas e navegação para fora do painel são bloqueadas.

## Timecode

- FPS vem de `Timeline.GetSetting("timelineFrameRate")` (ou do projeto): `"24"`, `"23.976"`, `"29.97"`, `"29.97 DF"`, `"59.94 DF"`. Terminou em `DF` = drop frame.
- `zeroPoint` = `Timeline.GetStartTimecode()` em quadros absolutos (`01:00:00:00` a 24 fps = 86400). O playhead é relativo a esse início.
- Marcadores usam `frameId` **relativo ao início da timeline** (comentário em 0 ms = quadro 0, mesmo com TC inicial `01:00:00:00`).
- Mover o playhead escreve `HH:MM:SS:FF` (ou `;FF` em drop frame) com o TC inicial somado. Nas páginas Media e Fusion, ou se o Resolve recusar, o painel pede: "Abra a página Edit do DaVinci Resolve para mover o playhead." (a página não é trocada sozinha).

## Marcadores: regras

O Resolve guarda **um marcador por quadro** e não edita marcador: para mudar um, apaga e recria.

| Estado | Cor no Resolve |
| --- | --- |
| Resolvido | Green |
| Com desenho, em aberto | Red |
| Cliente em aberto | Yellow (o Resolve não tem laranja) |
| Freela em aberto | Cyan |
| Equipe em aberto | Blue |

- **Identificação:** o `customData` do marcador é `lulu:<id>[,<id>...]`. Marcador da Lulu é o que tem `customData` começando por `lulu:`. A nota mantém o texto do núcleo com `[lulu:<id>]`. Duração 1.
- **Idempotência:** o plano compara o conjunto de ids, o quadro, o nome, a nota e a cor. Igual = `unchanged`. Mudou = apaga e recria (`updated`). Novo = `created`. Sincronizar de novo não cria nem atualiza nada.
- **Mesmo quadro (vários comentários):** viram **um** marcador. O nome é `[N comentários] ` + rótulo do comentário de maior prioridade, a nota junta os textos (cada um com seu `[lulu:id]`) separados por `\n---\n`, a cor é a desse comentário (todos resolvidos = Green) e o `customData` tem todos os ids. Cada comentário além do primeiro conta como 1 colisão. Prioridade: OK < Desenho < Cliente < Equipe/Freela (empate = o primeiro por tempo e id).
- **Marcador do editor no quadro:** nunca é apagado nem sobrescrito. O marcador da Lulu vai para o **próximo quadro livre** (até 24 à frente), a nota ganha "(movido N quadro(s): o quadro original já tinha um marcador)" e conta 1 colisão. Sem quadro livre, nada é criado e conta colisão. Quando o quadro original liberar, a próxima sincronização devolve o marcador (conta como `updated`).
- **Reagrupamento:** só são apagados marcadores da Lulu que foram **substituídos** (um dos ids aparece num grupo novo). Marcador da Lulu de comentário que não veio na sincronização (por exemplo, filtrado por permissão) fica como está.
- **Resolver um comentário:** `updateMarker` guarda os últimos comentários sincronizados, troca o que mudou e roda o mesmo plano idempotente.

## Desenvolvimento

Dentro de `plugin-nle/`:

```bash
npm ci
npm test                 # núcleo + Resolve
npm run typecheck
npm run build            # Premiere + Resolve
npm run dev:resolve      # painel no navegador (http://localhost:5174), com o mock
npm run package:resolve-zip -- --saida /tmp/resolve-teste
```

O mock do navegador simula uma timeline `Comercial_Verao_v03` e não fala com o Resolve (o painel mostra o aviso de simulação). Dentro do Resolve, o modo demonstração não chama o servidor da Lulu, mas usa a ponte real: os marcadores de exemplo vão para a timeline aberta.

## Primeiro teste no Resolve Studio (roteiro manual)

Não há Resolve neste repositório nem no CI: o que roda aqui é o adaptador com um Resolve falso. Na primeira vez:

1. Instale o Resolve **Studio** e rode o instalador do zip (`Instalar-macOS.command` ou `instalar-windows.ps1`). Reabra o Resolve.
2. Abra um projeto com uma timeline, na página Edit. Em **Workspace > Workflow Integrations > Lulu Revisão** o painel abre.
3. Marque **Modo demonstração (offline)** e confira que a timeline, o FPS e o TC inicial aparecem certos; sincronize e veja os marcadores.
4. Entre com a conta da Lulu (`Entrar com Lulu`, código `LULU-XXXX` no navegador), escolha projeto, vídeo e versão.
5. **Sincronizar marcadores**. Conferir quadro e cores. Sincronizar **de novo**: não pode criar nem atualizar nada.
6. Clicar num comentário: o playhead vai ao quadro certo (testar em 24, 23.976 e 29.97 DF, e com TC inicial `01:00:00:00`).
7. Pôr um marcador seu num quadro de comentário e sincronizar: o da Lulu vai para o quadro seguinte, o seu fica intacto.
8. Marcar um comentário como **Resolvido**: o marcador fica verde, sem duplicar.
