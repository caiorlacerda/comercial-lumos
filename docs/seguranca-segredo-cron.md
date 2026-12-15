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

## Passo a passo da janela (rotação + migration)

Janela de 1 a 2 minutos, fora do horário de upload. Nada aqui imprime o valor do segredo. Tenha à mão: `psql` com a URL do banco
(`$DB_URL`, como `postgres`), a `supabase` CLI logada e a `gcloud` logada no projeto do Cloud Run.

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
3. **Cópia do estado antigo, só em arquivo local (têm o valor antigo! nunca no Git/chat):**
   ```bash
   umask 077
   psql "$DB_URL" -At -o ~/.lumos-secrets/backup_antigo.sql -c "
     select pg_get_functiondef('public.notificar_video_para_stream()'::regprocedure) || E';\n'
          || pg_get_functiondef('public.notify_drive_provision()'::regprocedure) || E';\n'
          || '-- cron: ' || (select command from cron.job where jobname = 'drive-watch-every-3min')"
   ```
4. **Criar o segredo no Vault** (a migration tem uma trava e não roda sem ele). O valor vem do arquivo, sem passar pelo histórico do shell:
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

- **a. Migration** (SQL Editor como postgres, ou `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/2026121502_cron_segredo_no_vault.sql`). Esperado nas mensagens: `cron N (drive-watch-every-3min) convertido` e `2 função(ões) convertida(s)`. Qualquer erro desfaz tudo (é uma transação) e o valor antigo continua valendo; se for assim, é só parar e avisar.
- **b. Edge Functions** (um único secret para todas):
  ```bash
  umask 077
  { printf 'DRIVE_WEBHOOK_SECRET='; cat ~/.lumos-secrets/drive_webhook_secret; } > ~/.lumos-secrets/.env_rotacao
  supabase secrets set --env-file ~/.lumos-secrets/.env_rotacao --project-ref byntpekyfhzwfihjhzuo
  rm -f ~/.lumos-secrets/.env_rotacao
  ```
- **c. Cloud Run `lumos-transcode`:**
  ```bash
  gcloud run services update lumos-transcode --region southamerica-east1 \
    --update-env-vars "PULL_SECRET=$(cat ~/.lumos-secrets/drive_webhook_secret)"
  gcloud run services describe lumos-transcode --region southamerica-east1 \
    --format='value(status.latestReadyRevisionName, status.traffic[0].percent)'    # a revisão nova subiu com 100%
  ```
  (O valor fica visível para quem tem acesso ao serviço no console do Cloud Run; mover para o Secret Manager é um passo futuro opcional.)

### 2. Verificar (só contagens e status)

```sql
-- próxima rodada do cron (espere até ~3 min): 200 e SEM timeout
select status_code, timed_out, count(*) from net._http_response
where created > now() - interval '15 minutes' group by 1, 2 order by 1, 2;

-- nenhum literal sobrou (as duas consultas devem voltar vazias)
select jobid from cron.job where jobname = 'drive-watch-every-3min' and command ~ '[A-Za-z0-9]{32,}';
select proname from pg_proc where pronamespace = 'public'::regnamespace
  and prosrc ~* 'x-drive-secret''?\s*[,:=]\s*''[A-Za-z0-9+/_=-]{16,}''';
```
Depois rode `supabase/tests/test_segredo_no_vault.sql` inteiro (termina com `TODOS OS TESTES PASSARAM` e desfaz tudo).

Teste funcional (com dados de teste que você apaga depois):
1. mover/criar um vídeo de teste na pasta de revisão → o drive-watch o registra e o aviso ao Stream sai (o `trg_enviar_pro_stream` não deu 401);
2. criar um projeto novo → a pasta é provisionada no Drive;
3. um vídeo novo gera o proxy (o `transcode-worker` aceita a URL assinada).

**Se algo der 401**, o env ou o `PULL_SECRET` está com valor diferente do Vault: refaça o passo b e/ou c (o Vault é a fonte).

### 3. Voltar atrás (se precisar)

O valor antigo está no `~/.lumos-secrets/backup_antigo.sql` (dentro do comando do cron). Recoloque-o no env (`DRIVE_WEBHOOK_SECRET`) e no `PULL_SECRET`, e reaplique os corpos antigos desse arquivo. Se tudo estiver certo, **apague o arquivo** (`rm -P ~/.lumos-secrets/backup_antigo.sql`). Guarde o `drive_webhook_secret` do arquivo local enquanto precisar rotacionar de novo.

## Rotações futuras

1. Gerar um valor novo (passo 0.1, em outro arquivo).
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
