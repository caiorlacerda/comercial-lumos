# Segredo da rotina automática (`x-drive-secret`) no Supabase Vault

> **Regra:** nunca cole o valor de um segredo em migration, SQL versionado, README, PR, commit ou log.
> O repositório é público. Migrations usam só `private.drive_webhook_secret()`, que lê do Vault.

## Por que mexer

O header `x-drive-secret` (mesmo valor do secret `DRIVE_WEBHOOK_SECRET` das edge functions) estava em **texto aberto no banco**,
em 3 lugares com o mesmo valor: o comando do cron `drive-watch-every-3min`, o corpo de `public.notificar_video_para_stream()`
(trigger `trg_enviar_pro_stream`) e o de `public.notify_drive_provision()` (triggers `drive_provision_on_project_insert` e
`drive_provision_on_project_update`). Quem lê `cron.job` ou `pg_proc` (ou um backup do banco) enxerga o valor.

O histórico do Git foi conferido: **nenhum commit tem o valor** (as migrations antigas usam o placeholder `<SEGREDO>`; o valor
real foi colado à mão no SQL Editor).

## Onde o segredo vive agora

| Onde | Nome | Quem usa |
|---|---|---|
| Supabase Vault (`vault.secrets`) | `drive_webhook_secret` | `private.drive_webhook_secret()` → cron 9 e as 2 funções de trigger |
| Edge Functions (secret do projeto) | `DRIVE_WEBHOOK_SECRET` | `drive-watch`, `drive-provision`, `stream-ingest`, `review-scan`, `review-stream`, `drive-rename`, `drive-delete` (conferem o header) |
| Cloud Run `lumos-transcode` (southamerica-east1) | `PULL_SECRET` | assina e valida a URL temporária que o Cloudflare Stream usa |

**Os três têm de ter o mesmo valor.** Se divergirem, o sintoma é 401 nas chamadas (cron do drive-watch, aviso ao Stream, criação de pasta do projeto).

A migration `supabase/migrations/2026121502_cron_segredo_no_vault.sql` não contém valor nenhum: ela só passa o banco a **ler** do Vault,
reescrevendo o cron e as funções a partir da definição atual do banco (troca só o literal). O teste `supabase/tests/test_segredo_no_vault.sql`
confere o resultado imprimindo apenas contagens.

## O que esperar na troca (leia antes)

- **URLs assinadas já emitidas vão dar 403 depois da troca. Isso é esperado.** O `stream-ingest` e o `review-stream` assinam
  (HMAC) as URLs temporárias com o `DRIVE_WEBHOOK_SECRET`, e o `transcode-worker` confere com o `PULL_SECRET`. Trocando o valor,
  toda URL emitida com o valor antigo deixa de valer, mesmo dentro do prazo:
  - `stream-ingest` (endereço que o Cloudflare Stream usa para buscar o vídeo): válida por 120 min;
  - `review-stream` (play do link de revisão): válida por 6 h; (download): válida por 10 min.

  Na prática: um link de revisão que alguém deixou aberto antes da janela pode parar de tocar ou baixar até a página ser
  recarregada (ao recarregar, a URL nova já sai com o valor novo). Um envio ao Stream que esteja sendo puxado exatamente na hora
  pode falhar; o vídeo cai no "Migrar acervo" (plano B) e é reprocessado. Não é defeito: faça a janela fora do horário de
  upload/revisão e não trate esses 403 como falha.
- Entre o passo (a) e o passo (b) as chamadas feitas pelo banco (cron do drive-watch e triggers) dão **401**: esperado, curto.
- Entre (b) e (c) o `stream-ingest` já assina com o valor novo e o worker ainda confere com o antigo: um `/pull` nesses segundos
  dá 403. Por isso (b) e (c) vão em sequência.

## Passo a passo da janela, pelo terminal (rotação + migration)

Janela de 1 a 2 minutos, fora do horário de upload. Nada aqui imprime o valor do segredo. Tenha à mão: `psql` com a URL do banco
(`$DB_URL`, como `postgres`), a `supabase` CLI logada e a `gcloud` logada no projeto do Cloud Run.
(Prefere o painel, sem terminal? Veja "Versão feita toda pelo painel", mais abaixo.)

### 0. Antes da janela (sem impacto)

1. **Gerar o valor novo, em arquivo local fora do Git, sem imprimir:**
   ```bash
   umask 077
   mkdir -p ~/.lumos-secrets
   openssl rand -hex 32 > ~/.lumos-secrets/drive_webhook_secret
   wc -c < ~/.lumos-secrets/drive_webhook_secret     # deve dizer 65 (64 caracteres + quebra de linha)
   ```
2. **Conferências de leitura** (só nomes e donos, nenhum valor):
   ```sql
   select jobid, jobname, schedule, username from cron.job order by jobid;        -- o drive-watch-every-3min aparece (id 9); anote o dono
   select p.oid::regprocedure as funcao, pg_get_userbyid(p.proowner) as dono
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'x-drive-secret';
   -- esperado: notificar_video_para_stream() e notify_drive_provision(), dono postgres
   select count(*) from vault.secrets where name = 'drive_webhook_secret';       -- esperado: 0 (ainda não existe)
   ```
   A migration roda como `postgres` e precisa ser dona das funções e do cron. Se o dono for outro, **pare** e avise.
3. **Backup do valor antigo + comandos de volta prontos (rollback), tudo em arquivo local, sem imprimir.** O valor antigo está em
   texto aberto no comando do cron e nos corpos das 2 funções; esta é a última hora em que dá para lê-lo, porque a migration o remove.
   ```bash
   umask 077
   # (a) extrai o valor antigo do cron para um arquivo. Nada vai para a tela.
   psql "$DB_URL" -At -o ~/.lumos-secrets/segredo_antigo -c "
     select substring(command from 'x-drive-secret''\s*,\s*''([^'']+)''')
     from cron.job where jobname = 'drive-watch-every-3min'"
   # (b) confere o arquivo sem mostrá-lo: 1 linha, só caracteres de segredo, mais de 16
   test "$(wc -l < ~/.lumos-secrets/segredo_antigo)" -eq 1 && grep -Eq '^[A-Za-z0-9+/_=-]{16,}$' ~/.lumos-secrets/segredo_antigo \
     && echo "segredo_antigo: formato ok ($(tr -d '\n' < ~/.lumos-secrets/segredo_antigo | wc -c) caracteres)" || echo "ERRO: arquivo vazio ou formato inesperado, PARE"
   ```
   Confirme também que o cron e as 2 funções têm **o mesmo** valor (só uma contagem sai na tela; esperado `1`; se der outro número, **pare**):
   ```sql
   select count(distinct v) as valores_distintos from (
     select substring(command from 'x-drive-secret''\s*,\s*''([^'']+)''') v from cron.job where jobname = 'drive-watch-every-3min'
     union all
     select substring(prosrc from 'x-drive-secret''\s*,\s*''([^'']+)''') from pg_proc
      where pronamespace = 'public'::regnamespace and prosrc ~* 'x-drive-secret'
   ) t where v is not null;
   ```
   Agora gere os **comandos de volta** (arquivos que reaplicam o estado de antes; contêm o valor antigo, por isso ficam só aqui):
   ```bash
   umask 077
   # (c) rollback do banco: cron.alter_job com o comando antigo + vault.update_secret com o valor antigo
   psql "$DB_URL" -At -o ~/.lumos-secrets/rollback_banco.sql <<'SQL'
   \set antigo `cat ~/.lumos-secrets/segredo_antigo`
   select format('select cron.alter_job(job_id := %s, command := %L);', jobid, command)
     from cron.job where jobname = 'drive-watch-every-3min';
   select format('select vault.update_secret((select id from vault.secrets where name = %L), %L);', 'drive_webhook_secret', :'antigo');
   SQL
   # (d) opcional (só se quiser voltar também os corpos antigos das 2 funções, com o valor dentro)
   psql "$DB_URL" -At -o ~/.lumos-secrets/rollback_funcoes.sql -c "
     select pg_get_functiondef('public.notificar_video_para_stream()'::regprocedure) || E';\n'
         || pg_get_functiondef('public.notify_drive_provision()'::regprocedure) || E';\n'"
   # (e) rollback dos secrets de fora do banco: arquivo .env para as Edge Functions (o Cloud Run usa o próprio arquivo segredo_antigo)
   { printf 'DRIVE_WEBHOOK_SECRET='; cat ~/.lumos-secrets/segredo_antigo; } > ~/.lumos-secrets/.env_rollback
   ls -l ~/.lumos-secrets/                       # confira: segredo_antigo, rollback_banco.sql, rollback_funcoes.sql, .env_rollback, só do seu usuário (-rw-------)
   grep -c 'alter_job\|update_secret' ~/.lumos-secrets/rollback_banco.sql     # esperado: 2
   ```
   Estes arquivos **têm o valor antigo**: nunca no Git, no chat, no PR ou em print. Apague no fim (passo 4).
4. **Criar o segredo novo no Vault** (a migration tem uma trava e não roda sem ele). O valor vem do arquivo, sem passar pelo histórico do shell:
   ```text
   psql "$DB_URL"
   \set novo `cat ~/.lumos-secrets/drive_webhook_secret`
   select vault.create_secret(:'novo', 'drive_webhook_secret', 'x-drive-secret: cron drive-watch + triggers. Mesmo valor do env DRIVE_WEBHOOK_SECRET e do PULL_SECRET do transcode-worker');
   \unset novo
   ```
   Conferir: `select count(*), min(length(decrypted_secret)) from vault.decrypted_secrets where name = 'drive_webhook_secret';` → `1 | 64`.
   Enquanto a migration não rodar, nada lê esse segredo: criar antes da janela não muda nada.

### 1. Na janela, em sequência rápida (a, b, c)

Entre (a) e (b) as chamadas dão 401: o cron tenta de novo em 3 min e os triggers são "dispare e esqueça", então o prejuízo é só alguma chamada perdida nesses segundos.
**Anote o horário de cada passo com o relógio do próprio banco** (não é segredo): é ele que o passo 2 usa para separar o 401 esperado de uma falha de verdade.

- **a. Migration.** Antes de rodar, registre o horário de início; depois rode a migration (como `postgres`):
  ```bash
  psql "$DB_URL" -At -o ~/.lumos-secrets/t_a -c "select clock_timestamp()"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/2026121502_cron_segredo_no_vault.sql
  ```
  (ou cole o arquivo no SQL Editor.) Esperado nas mensagens: `cron N (drive-watch-every-3min) convertido` e `2 função(ões) convertida(s)`. Qualquer erro desfaz tudo (é uma transação) e o valor antigo continua valendo; se for assim, é só parar e avisar.
- **b. Edge Functions** (um único secret para todas):
  ```bash
  umask 077
  { printf 'DRIVE_WEBHOOK_SECRET='; cat ~/.lumos-secrets/drive_webhook_secret; } > ~/.lumos-secrets/.env_rotacao
  supabase secrets set --env-file ~/.lumos-secrets/.env_rotacao --project-ref byntpekyfhzwfihjhzuo
  rm -f ~/.lumos-secrets/.env_rotacao
  psql "$DB_URL" -At -o ~/.lumos-secrets/t_b -c "select clock_timestamp()"     # fim do 401 esperado
  ```
- **c. Cloud Run `lumos-transcode`:**
  ```bash
  gcloud run services update lumos-transcode --region southamerica-east1 \
    --update-env-vars "PULL_SECRET=$(cat ~/.lumos-secrets/drive_webhook_secret)"
  gcloud run services describe lumos-transcode --region southamerica-east1 \
    --format='value(status.latestReadyRevisionName, status.traffic[0].percent)'    # a revisão nova subiu com 100%
  ```
  (O valor fica visível para quem tem acesso ao serviço no console do Cloud Run; mover para o Secret Manager é um passo futuro opcional.)

### 2. Verificar (só contagens e status; filtrado pelo horário do passo a)

O `net._http_response` guarda as respostas das chamadas que o banco faz (cron do drive-watch e triggers). Um **401 entre (a) e (b) é esperado** e não conta como falha; depois de (b) só pode haver 200. Espere uns 3 min depois do (b) para o cron rodar pelo menos uma vez:
```bash
psql "$DB_URL" -v a="$(cat ~/.lumos-secrets/t_a)" -v b="$(cat ~/.lumos-secrets/t_b)" <<'SQL'
select case when created < :'b' then '1_entre_a_e_b (401 esperado)' else '2_depois_de_b (so 200)' end as periodo,
       status_code, timed_out, count(*)
from net._http_response
where created >= :'a'                       -- só desde o passo a; nada anterior entra na conta
group by 1, 2, 3 order by 1, 2, 3;
SQL
```
Aprovado quando: o período `2_depois_de_b` tem **pelo menos uma** linha `200 | f` e **nenhuma** linha com outro status ou com `timed_out = t`. Linhas do período `1_entre_a_e_b` com 401 são normais (e podem nem existir).

Depois confira que não sobrou literal (as duas consultas devem voltar vazias):
```sql
select jobid from cron.job where jobname = 'drive-watch-every-3min' and command ~ '[A-Za-z0-9]{32,}';
select proname from pg_proc where pronamespace = 'public'::regnamespace
  and prosrc ~* 'x-drive-secret''?\s*[,:=]\s*''[A-Za-z0-9+/_=-]{16,}''';
```
Depois rode `supabase/tests/test_segredo_no_vault.sql` inteiro (termina com `TODOS OS TESTES PASSARAM` e desfaz tudo).

Teste funcional (com dados de teste que você apaga depois):
1. mover/criar um vídeo de teste na pasta de revisão → o drive-watch o registra e o aviso ao Stream sai (o `trg_enviar_pro_stream` não deu 401);
2. criar um projeto novo → a pasta é provisionada no Drive;
3. um vídeo novo gera o proxy (o `transcode-worker` aceita a URL assinada nova).

**Se algo der 401 depois do (b)**, o env ou o `PULL_SECRET` está com valor diferente do Vault: refaça o passo b e/ou c (o Vault é a fonte).

### 3. Voltar atrás (se precisar)

Use os arquivos do passo 0.3. Ordem: banco, Edge Functions, Cloud Run (de novo em sequência rápida). Tudo volta a funcionar com o valor antigo.
```bash
# banco: cron com o comando antigo + Vault com o valor antigo (as duas linhas do arquivo)
psql "$DB_URL" -v ON_ERROR_STOP=1 -f ~/.lumos-secrets/rollback_banco.sql
# opcional: corpos antigos das 2 funções (traz o valor antigo de volta para dentro delas)
# psql "$DB_URL" -v ON_ERROR_STOP=1 -f ~/.lumos-secrets/rollback_funcoes.sql

# Edge Functions: secret antigo
supabase secrets set --env-file ~/.lumos-secrets/.env_rollback --project-ref byntpekyfhzwfihjhzuo

# Cloud Run: PULL_SECRET antigo; confira que a revisão nova recebe 100%
gcloud run services update lumos-transcode --region southamerica-east1 \
  --update-env-vars "PULL_SECRET=$(cat ~/.lumos-secrets/segredo_antigo)"
gcloud run services describe lumos-transcode --region southamerica-east1 \
  --format='value(status.latestReadyRevisionName, status.traffic[0].percent)'
```
Sem reaplicar o `rollback_funcoes.sql`, as 2 funções continuam lendo do Vault (que volta ao valor antigo), então funcionam do mesmo jeito. Depois de voltar, as URLs assinadas emitidas com o valor **novo** também dão 403 (mesma regra, ao contrário). Refaça a verificação do passo 2 (com um novo `t_a`/`t_b`).

### 4. Limpeza (depois de tudo aprovado)

```bash
rm -P ~/.lumos-secrets/segredo_antigo ~/.lumos-secrets/rollback_banco.sql ~/.lumos-secrets/rollback_funcoes.sql ~/.lumos-secrets/.env_rollback ~/.lumos-secrets/t_a ~/.lumos-secrets/t_b
```
Guarde o `drive_webhook_secret` (o novo) enquanto precisar rotacionar de novo.

## Versão feita toda pelo painel (sem terminal)

Mesma sequência, só com o navegador: **Supabase Dashboard** (SQL Editor, Vault, Edge Functions > Secrets) e **Google Cloud Console**
(Cloud Run). O valor **nunca precisa aparecer em texto na tela**: o valor novo nasce dentro do banco, e o backup do antigo também
fica no Vault (criptografado). Só na hora de colar nos 2 lugares de fora do banco você usa o botão de copiar do Vault.
Regras de higiene: sem print, sem compartilhar a tela, sem colar em chat/ticket; depois de colar, copie qualquer texto inocente
para limpar a área de transferência.

### P0. Antes da janela (sem impacto), no SQL Editor do Supabase

1. **Conferências de leitura:** as mesmas consultas do passo 0.2 acima (o cron e as 2 funções existem e o dono é `postgres`; ainda não há `drive_webhook_secret` no Vault).
2. **Backup do valor antigo e do comando antigo do cron, dentro do Vault** (nada é exibido; cada comando devolve só um UUID):
   ```sql
   select vault.create_secret(
     substring(command from 'x-drive-secret''\s*,\s*''([^'']+)'''),
     'drive_webhook_secret_antigo',
     'BACKUP TEMPORARIO do valor antigo (rollback da janela). Apagar depois.')
   from cron.job where jobname = 'drive-watch-every-3min';

   select vault.create_secret(command, 'cron_drive_watch_comando_antigo',
     'BACKUP TEMPORARIO do comando antigo do cron (contem o valor antigo). Apagar depois.')
   from cron.job where jobname = 'drive-watch-every-3min';
   ```
   Conferir (só tamanhos e um verdadeiro/falso; o `true` é o que importa):
   ```sql
   select name, length(decrypted_secret) as tamanho from vault.decrypted_secrets
    where name in ('drive_webhook_secret_antigo', 'cron_drive_watch_comando_antigo') order by name;
   select (select decrypted_secret from vault.decrypted_secrets where name = 'drive_webhook_secret_antigo')
        = substring(command from 'x-drive-secret''\s*,\s*''([^'']+)''') as backup_confere
   from cron.job where jobname = 'drive-watch-every-3min';          -- esperado: true
   select count(distinct v) as valores_distintos from (
     select substring(command from 'x-drive-secret''\s*,\s*''([^'']+)''') v from cron.job where jobname = 'drive-watch-every-3min'
     union all
     select substring(prosrc from 'x-drive-secret''\s*,\s*''([^'']+)''') from pg_proc
      where pronamespace = 'public'::regnamespace and prosrc ~* 'x-drive-secret'
   ) t where v is not null;                                          -- esperado: 1
   ```
3. **Criar o valor novo, gerado pelo próprio banco (64 caracteres hexadecimais, sem aparecer):**
   ```sql
   select vault.create_secret(
     replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
     'drive_webhook_secret',
     'x-drive-secret: cron drive-watch + triggers. Mesmo valor do env DRIVE_WEBHOOK_SECRET e do PULL_SECRET do transcode-worker');
   select count(*), min(length(decrypted_secret)) from vault.decrypted_secrets where name = 'drive_webhook_secret';   -- 1 | 64
   ```

### P1. Na janela (a, b, c)

- **a. Migration.** No SQL Editor, rode primeiro `select clock_timestamp();` e **anote o horário que aparecer (é o `t_a`)**. Depois abra uma aba nova do SQL Editor, cole o conteúdo de `supabase/migrations/2026121502_cron_segredo_no_vault.sql` (arquivo do PR) e clique em **Run**. Esperado em "Messages": `cron N (drive-watch-every-3min) convertido` e `2 função(ões) convertida(s)`. Se der erro, tudo é desfeito: pare e avise.
- **b. Edge Functions.** Em **Supabase Dashboard > Integrations > Vault** (em alguns painéis: Database > Vault), abra o segredo `drive_webhook_secret`, clique no olho para revelar e no ícone de **copiar**. Depois vá em **Edge Functions > Secrets**, edite (ou adicione) `DRIVE_WEBHOOK_SECRET`, cole o valor e **Save**. Em seguida, no SQL Editor, rode `select clock_timestamp();` e **anote o horário (é o `t_b`)**.
- **c. Cloud Run.** No **Google Cloud Console > Cloud Run > `lumos-transcode`** (região **southamerica-east1**): **Edit & deploy new revision** > aba **Variables & secrets** > em **Environment variables**, edite `PULL_SECRET` (cole o mesmo valor copiado do Vault) > deixe marcado **Serve this revision immediately** > **Deploy**. Confirme: na aba **Revisions** a revisão nova aparece com **100%** do tráfego e status verde (se houver tráfego fixado em revisão antiga, use **Manage traffic** e mande 100% para a mais recente).

Copie qualquer texto inocente para limpar a área de transferência.

### P2. Verificar (SQL Editor), filtrado pelo horário do passo a

Troque `T_A` e `T_B` pelos horários que você anotou (são horários, não segredos), mantendo as aspas. Espere uns 3 min depois do (b) para o cron rodar pelo menos uma vez:
```sql
select case when created < 'T_B'::timestamptz then '1_entre_a_e_b (401 esperado)' else '2_depois_de_b (so 200)' end as periodo,
       status_code, timed_out, count(*)
from net._http_response
where created >= 'T_A'::timestamptz
group by 1, 2, 3 order by 1, 2, 3;
```
Aprovado quando o período `2_depois_de_b` tem pelo menos uma linha `200 | f` e nenhuma outra. 401 em `1_entre_a_e_b` é esperado. Depois, as consultas "não sobrou literal" do passo 2 acima e o teste `supabase/tests/test_segredo_no_vault.sql` colado inteiro no SQL Editor (termina em `TODOS OS TESTES PASSARAM` e desfaz tudo). Mesmo teste funcional (vídeo de teste, projeto novo, proxy).

### P3. Voltar atrás, pelo painel (se precisar)

1. **Banco** (SQL Editor): devolve o valor antigo ao Vault e o comando antigo ao cron, tudo a partir dos backups do P0.2:
   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'drive_webhook_secret'),
     (select decrypted_secret from vault.decrypted_secrets where name = 'drive_webhook_secret_antigo'));
   select cron.alter_job(
     job_id := (select jobid from cron.job where jobname = 'drive-watch-every-3min'),
     command := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_drive_watch_comando_antigo'));
   ```
2. **Edge Functions e Cloud Run:** em **Vault**, abra `drive_webhook_secret_antigo` (revelar, copiar) e cole em **Edge Functions > Secrets > `DRIVE_WEBHOOK_SECRET`** e em **Cloud Run `lumos-transcode` > nova revisão > `PULL_SECRET`** (100% do tráfego), como no P1.b e P1.c.
3. Refaça a verificação do P2 com horários novos.

### P4. Limpeza (depois de tudo aprovado)

Apaga **2 linhas** do Vault (os backups temporários; o segredo `drive_webhook_secret` fica). Confira o `count` antes de apagar:
```sql
select count(*) from vault.secrets where name in ('drive_webhook_secret_antigo', 'cron_drive_watch_comando_antigo');   -- esperado: 2
delete from vault.secrets where name in ('drive_webhook_secret_antigo', 'cron_drive_watch_comando_antigo');
```

## Rotações futuras

1. Gerar um valor novo (passo 0.1, em outro arquivo) e fazer antes o backup do valor atual (passo 0.3, a partir do Vault: `select decrypted_secret from vault.decrypted_secrets ...` gravado em arquivo com `psql -At -o`).
2. Atualizar o segredo no Vault: `select vault.update_secret((select id from vault.secrets where name = 'drive_webhook_secret'), :'novo');` (com `\set novo \`cat arquivo\``).
3. `supabase secrets set DRIVE_WEBHOOK_SECRET` (passo 1.b) e `PULL_SECRET` (passo 1.c) com o mesmo valor, em sequência.
4. Verificar (passo 2). Não precisa mexer em migration nem em função: elas leem do Vault.

## Cuidados

- **Não rode de novo** as migrations antigas que trazem o placeholder `<SEGREDO>` (`2026071100`, `2026071200`, `2026093341`): elas recriam o cron e as funções com o placeholder e desfazem esta conversão. Se isso acontecer, rode `2026121502` de novo (ela é idempotente).
- Os triggers capturam qualquer erro (`EXCEPTION WHEN OTHERS`): se o Vault ou a função falharem, o sintoma é só um aviso no log do Postgres e a chamada não sai. Por isso a migration valida o segredo (existe e tem 32+ caracteres) antes de converter.
- Um teste de repositório (`scripts/testes/segredosNoGit.test.mjs`) falha se algum arquivo versionado tiver um literal de 32+ caracteres logo depois de `x-drive-secret`, `x-push-secret` ou `x-transcode-secret`.

## Fase 2 (só quando pedirem): mesmo defeito, valores diferentes

- `x-push-secret` em `notify_push_on_notification()` (edge `send-push`).
- `x-transcode-secret` em `call_transcode_worker()` e `retry_pending_transcode()` (esta extrai o valor do próprio código com regex em `pg_proc.prosrc`); o env `TRANSCODE_SECRET` do Cloud Run troca junto.
- Um header secreto também para a rota do `nota-cron`.

## Risco baixo registrado

O cron `lumos-nota-cron` usa a anon key (que é pública), e a rota do `nota-cron` sem `id` não exige nada além do JWT anon. Qualquer pessoa com a anon key poderia disparar a rotina inteira. Hoje só dispara o que já ia disparar no horário, por isso o risco é baixo; não foi alterado.
