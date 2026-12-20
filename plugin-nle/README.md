# Lulu Revisão

> Este plugin vive dentro do repositório comercial-lumos, na pasta `plugin-nle/`. Rode `npm install`, `npm test` e `npm run build` dentro de `plugin-nle/`.

Painel de revisão da Lulu para **Adobe Premiere Pro 24, 25 e 26** (extensão CEP, `packages/premiere-cep`) e para **DaVinci Resolve Studio 18, 19 e 20+** (Workflow Integration em Electron, `packages/davinci-resolve`), em macOS e Windows. O núcleo em `packages/core` concentra a interface, o timecode, os marcadores e o cliente da API, e os dois editores usam o mesmo painel. O plugin do Resolve está descrito em [`packages/davinci-resolve/README.md`](packages/davinci-resolve/README.md).

O painel não é um site. Ele abre dentro do Premiere, em **Janela → Extensões → Lulu Revisão**.

## O que o painel faz

- Entra com a conta da Lulu (equipe ou freela) por um código `LULU-XXXX`.
- Lista projeto, vídeo e versão, e sugere a versão cujo arquivo parece o nome da sequência ativa.
- Mostra FPS, TC inicial (`zeroPoint`) e um deslocamento manual, em frames ou segundos, gravado por sequência e versão.
- Leva o playhead ao quadro do comentário.
- Cria e atualiza marcadores sem duplicar. Cada marcador carrega `[lulu:<id>]` no campo de comentários.
- Marca o comentário como resolvido na Lulu e troca a cor do marcador.
- Abre o desenho do comentário (`arrow`, `rect`, `draw`) sobre o quadro. `image` sem pontos é ignorado. Se `thumbnail_base_url` for `null`, o desenho aparece mesmo sem a miniatura.

Cores no Premiere:

| Estado | Marcador | Índice |
| --- | --- | --- |
| Resolvido | `[OK] Autor` | 0 verde |
| Com desenho, em aberto | `[Desenho] Autor` | 1 vermelho |
| Cliente em aberto | `[Cliente] Autor` | 3 laranja |
| Equipe em aberto | `[Equipe] Autor` | 6 azul |
| Freela em aberto | `[Freela] Autor` | 7 ciano |

Resolvido ganha do desenho. Desenho ganha do tipo de autor. Se o freela não pode ver comentário de cliente, esses comentários não entram na lista nem nos marcadores.

## Requisitos

- Node.js 18 ou mais novo (o CI usa 22)
- npm
- Premiere Pro 24, 25 ou 26 para o teste dentro do programa

Não precisa instalar o Premiere para desenvolver a interface: `npm run dev` sobe o painel no navegador com uma sequência simulada.

## Modo demonstração

Na tela de entrada, marque **Modo demonstração (offline)** e escolha **Equipe** ou **Acesso Freela**. O painel usa projetos de exemplo e não chama o servidor. No navegador, a sequência simulada se chama `Comercial_Verao_v03` e sugere a versão de mesmo nome. No Premiere, os marcadores de exemplo vão para a sequência que estiver aberta.

O acesso freela esconde comentários de cliente e não resolve.

## Desenvolvimento

```bash
npm install
npm test
npm run dev
```

O dev server fica em `http://localhost:5173`. `npm test` roda o Vitest e confere que `host/index.jsx` continua em ExtendScript ES3 (sem `const`, `let`, arrow function, template string ou vírgula sobrando).

`npm run typecheck` é o `tsc --noEmit` estrito.

## Build

```bash
npm run build
```

O painel pronto para carregar fica em `packages/premiere-cep/dist`:

- `CSXS/manifest.xml` — Premiere 24.0 até 99.9, CSXS 11
- `index.html` e `assets/panel.js`
- `host/index.jsx`
- `CSInterface.js`
- `.debug`

O manifest mira o host `PPRO` com versão `[24.0,99.9]`, então cobre Premiere Pro 24, 25 e 26.

## Instalar no Premiere (macOS)

Dentro de `plugin-nle/`, depois do build (o script também gera o build se `dist` não existir):

```bash
bash packages/premiere-cep/scripts/install-dev-macos.sh
```

O script liga `PlayerDebugMode=1` em `com.adobe.CSXS.11` e `com.adobe.CSXS.12` e cria um symlink em:

`~/Library/Application Support/Adobe/CEP/extensions/com.lumos.lulu.review`

Feche e abra o Premiere. O painel está em **Janela → Extensões → Lulu Revisão**.

Se o Premiere não enxergar o symlink:

```bash
LULU_COPY=1 bash packages/premiere-cep/scripts/install-dev-macos.sh
```

## Instalar no Premiere (Windows)

No PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File packages\premiere-cep\scripts\install-dev-windows.ps1
```

O script grava `PlayerDebugMode` = `1` em `HKCU\Software\Adobe\CSXS.11` e `CSXS.12`. A extensão vai para:

`%APPDATA%\Adobe\CEP\extensions\com.lumos.lulu.review`

Ele tenta um symlink. Sem permissão para symlink, copia a pasta. Feche e abra o Premiere e use **Janela → Extensões → Lulu Revisão**.

Extensão sem assinatura só abre com o PlayerDebugMode. Isso é o caminho de teste do Caio. Para distribuir, use o ZXP assinado.

## Pacote para o editor (zip)

O pacote que o editor baixa na página `/plugin` do app Lulu (já compilado, com instaladores de macOS e Windows e LEIA-ME; não precisa de Node nem npm):

```bash
npm run package:editor-zip
```

O arquivo sai em `../public/downloads/Lulu-Premiere-CEP-v<versão>.zip` (a versão vem do `package.json`) e o script imprime o caminho e o sha256. Os modelos dos instaladores e do LEIA-ME ficam em `scripts/editor-zip/`. O script recusa sobrescrever um zip que já exista: para testar, use `-- --saida <pasta>`; para trocar o arquivo de propósito, `-- --sobrescrever`. Ao publicar uma versão nova, atualize também `src/lib/pluginDownload.ts` no app.

### Pacote do DaVinci Resolve Studio

```bash
npm run package:resolve-zip
```

Mesma ideia (mesmas opções `--saida`, `--sobrescrever` e `--sem-build`), gera `../public/downloads/Lulu-DaVinci-Resolve-v<versão>.zip` (a versão vem de `packages/davinci-resolve/package.json`). Os modelos ficam em `scripts/resolve-zip/`. O zip leva `com.produtoralumos.lulu.resolve/` (plugin compilado) e os instaladores, **sem** o `WorkflowIntegration.node` da Blackmagic: o instalador copia o que vem com o Resolve do próprio computador. Os dois pacotes usam o mesmo escritor de zip determinístico (`scripts/lib/zip.mjs`). Ao publicar uma versão nova, atualize também `src/lib/pluginDownload.ts` no app.

## Empacotar ZXP

```bash
npm run package:zxp
```

O arquivo sem assinatura sai em `packages/premiere-cep/release/lulu-revisao-unsigned.zxp`. O `mimetype` (`application/vnd.adobe.air-package+zip`) é o primeiro item do zip e vai sem compressão.

Assinatura, com o [ZXPSignCmd](https://developer.adobe.com/) e um certificado:

```bash
ZXPSignCmd -sign packages/premiere-cep/release/lulu-revisao-unsigned.zxp lulu-revisao.zxp certificado.p12 senha
```

A instalação assinada pode ser feita pelo ZXP Installer, pelo ExManCmd ou pelo Unified Plugin Installer Agent. Sem assinatura, prefira os scripts de desenvolvimento acima.

Depuração remota do painel: porta **8861** no arquivo `.debug`, com o Premiere aberto em modo debug.

## Tempo e sincronia

`timecode_ms` é tempo real, em milissegundos.

- **Início do vídeo** (padrão): 0 é o primeiro quadro do arquivo e cai no começo da timeline. O TC que o editor lê soma o `zeroPoint` da sequência. Uma sequência que começa em `01:00:00:00` mostra o comentário 0 como `01:00:00:00`.
- **TC absoluto**: o comentário já inclui o TC inicial. O painel desconta o `zeroPoint`.
- O deslocamento, em frames ou segundos, entra nos dois modos e fica em `localStorage`, na chave `lulu.v1.calibration.<sequência>.<versão>`.
- O playhead não vai para antes do quadro 0. Se o cálculo cair antes, o comentário vai para o início e a sincronia avisa.
- 29.97 e 59.94 usam drop-frame (`;`) salvo quando o Premiere informa non-drop. Os outros FPS usam `:`.
- O relógio do Premiere é `254016000000` ticks por segundo. O quadro é `ticksPerFrame` vindo do `timebase` da sequência, com valores exatos para 23.976, 24, 25, 29.97, 30, 50, 59.94, 60 e 120.

O Premiere só guarda um marcador por instante. Dois comentários no mesmo quadro contam como conflito, sem apagar o marcador que já estava lá. Marcador sem a tag `[lulu:]` não é reescrito.

## API

A URL padrão é `https://byntpekyfhzwfihjhzuo.supabase.co/functions/v1`. Dá para trocar em **Servidor da API** na tela de entrada. A chave anon do Supabase é opcional e só é enviada se estiver preenchida.

- `POST /plugin-auth-start`
- `POST /plugin-auth-poll`
- `GET /plugin-projects?q=`
- `GET /plugin-video-comments?version_id=`
- `POST /plugin-comment-resolve` com `{ comment_id, resolved }` (a função também aceita `PATCH`; o painel usa `POST`)

A miniatura do quadro é:

`${thumbnail_base_url}/thumbnails/thumbnail.jpg?time=${segundos}s&height=270`

`thumbnail_base_url` é `null` enquanto o stream não está pronto, ou o prefixo `https://customer-nqy7rp9g0x77y65g.cloudflarestream.com/<stream_uid>`.

O token fica só no `localStorage` do painel.

## Arquitetura

```text
packages/core             React + TypeScript compartilhado (~80%)
packages/premiere-cep     CEP: manifest, ExtendScript, ponte CSInterface, mock do navegador
packages/davinci-resolve  Fase 2: adaptador Electron do Resolve, ainda só o contrato
```

`NleBridge` é o contrato do editor: `getActiveSequence`, `seekToMs`, `syncMarkers` e, opcionalmente, `onSequenceChange`. O host ExtendScript expõe `getActiveSequenceInfo`, `seekToTicks`, `syncLuluMarkers` e `updateSingleMarker`.

## Testes

```bash
npm test
npm run build
```

Os testes cobrem ticks e timecode (incluindo 23.976, 24, 25, 29.97, 30 e 120, com zero em `00:00:00:00` e `01:00:00:00` e deslocamento negativo e positivo), cor e tag dos marcadores, filtro de freela, cliente HTTP e os desenhos.
