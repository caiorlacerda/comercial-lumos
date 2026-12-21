# Limpeza automática do Cloudflare Stream

O Lulu manda todo vídeo novo para o Cloudflare Stream (`trg_enviar_pro_stream` → `stream-ingest`, ação `auto`) **sem expiração**, e a
conta cobra por **minuto armazenado**. Quando o armazenamento do plano chega a 100%, a Cloudflare bloqueia todo upload novo. Esta
rotina apaga só a **cópia de reprodução** no Stream; o arquivo continua no Drive e nenhum registro do Lulu é apagado.

## O que a rotina apaga (e só isso)

1. **Versões antigas de vídeos aprovados há mais de 7 dias.** Uma versão antiga (não é a atual do grupo) só sai se **todas** valerem:
   tem `stream_uid` e não está `limpo`; não é do portfólio; a versão **atual** do grupo está `APROVADO`; a antiga **não** está
   aprovada; a tarefa da atual existe, não foi apagada e está `concluido`; e a data de aprovação é **mais de 168 horas** atrás
   (exatamente 7 dias não basta). Data de aprovação = a **mais recente** entre `client_decided_at` (só se o cliente aprovou), o último
   aviso `video_aprovado_cliente`, a última conclusão da tarefa (`task_activity`) e `updated_at` da atual. Sem nenhuma data = não apaga.
2. **Órfãos do Stream**: o `uid` não está em `video_versions.stream_uid` **e** o `meta.version_id` não existe em `video_versions`, criados há
   mais de 24 h. Vídeo sem `meta.version_id` (não enviado pelo Lulu) só é listado como `desconhecido`.
3. **Exclusão/unificação de versão no Lulu** (`drive-watch`, ações `delete` e `dedupe`): a cópia dela no Stream também é apagada, se não
   for do portfólio e nenhuma outra versão usar o mesmo `stream_uid`. Falha do Stream nunca quebra a exclusão no Lulu (vai para
   `drive_sync_log`; o que sobrar é pego pela varredura diária).

## Regra #0 — o portfólio é intocável

Um `stream_uid` é protegido se a versão dele é a **promovida** (`portfolio_videos.video_version_id`) **ou** está no **grupo** de uma
promovida (`COALESCE(group_id, id)`), ou se for órfão cujo `meta.version_id` aponta para elas (ou cujo nome, sem versão/extensão, é o de um
arquivo do grupo). A checagem é refeita **imediatamente antes de cada DELETE**, relendo `portfolio_videos` e `video_versions`; se a
leitura falhar, nada é apagado na rodada. Na exclusão de versão o portfólio é lido **antes** de apagar a linha
(`portfolio_videos.video_version_id` tem `ON DELETE CASCADE`).

## O que acontece com a linha depois

`stream_status = 'limpo'`, `stream_hls = NULL`, `stream_uid` **mantido**. Os players e capas só usam o Stream com `stream_status = 'pronto'`,
então a revisão volta sozinha para o Drive (um pouco mais lenta, mas toca). `stream-ingest` não reenvia (`lote` só pega `stream_uid` nulo) e
`conferir` ignora `limpo`. Nenhum CHECK do banco restringe `stream_status`.

## Chamar a função

`stream-cleanup` (deploy **com** `--no-verify-jwt`; aceita `x-drive-secret` = `DRIVE_WEBHOOK_SECRET` ou um admin ativo logado):

```bash
curl -s -X POST "https://<projeto>.supabase.co/functions/v1/stream-cleanup" \
  -H "Content-Type: application/json" -H "x-drive-secret: $DRIVE_WEBHOOK_SECRET" \
  -d '{"dry_run": true}'
```

* `dry_run` só é falso quando vem `false` explícito. Ausente (ou qualquer outro valor) = **simulação**: calcula tudo, devolve o relatório e
  **não** chama DELETE nem grava no banco.
* `limite`: máximo de exclusões por rodada (padrão 150, teto 300). O que sobrar fica para o dia seguinte. Há também um orçamento de tempo
  (100 s) e recuo em 429.
* Resposta: `contagens` por categoria, `candidatos` (uid, nome, `version_id`, grupo, motivo, data e fonte da aprovação), `apagados`, `falhas`,
  `minutos_a_liberar`/`minutos_liberados`. Um resumo vai para `drive_sync_log` (`action = 'stream_cleanup'`).

Secrets: reaproveita `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_TOKEN` e `DRIVE_WEBHOOK_SECRET`. Nenhum novo.

## Implantação (cada passo só com o OK de quem administra o banco)

1. Deploy: `stream-cleanup` (nova, `--no-verify-jwt`) e `drive-watch` (atualizada, **mantendo a flag atual dela**).
2. Chamada manual com `{"dry_run": true}`: conferir a lista de candidatos, `poupado_portfolio` e se a contagem é da ordem esperada. É aqui que se
   confirma também que a listagem do Stream (`GET /stream?per_page=1000&asc=false`, paginada por `before`) devolve o que se espera
   (`videos_no_stream` no relatório).
3. SQL `supabase/migrations/2026122101_stream_limpeza_cron_simulacao.sql`: agenda o job `stream-cleanup-diario` (06:30 UTC = 03:30 em
   São Paulo) em **simulação**. Conferir o resumo em `drive_sync_log` por alguns dias.
4. SQL `supabase/migrations/2026122102_stream_limpeza_cron_real.sql`: troca o corpo do job para `{"dry_run": false}`.

Plano de volta: `SELECT cron.unschedule('stream-cleanup-diario');` (para voltar só à simulação, rode de novo o passo 3). Cópias já apagadas do
Stream não voltam, mas todos os arquivos estão no Drive.

## Limitações conhecidas

* Se a versão **atual** de um grupo for excluída no Lulu, a anterior vira a atual e pode já estar `limpo` (toca pelo Drive). O `lote` da
  `stream-ingest` não a reenvia sozinho (só pega `stream_uid` nulo).
* Um vídeo no Stream com `meta.version_id` que ainda existe no banco mas com outro `uid` (reenvio) não é tratado como órfão (fica).
* Testes: `node --test scripts/testes/streamLimpeza.test.mjs` (banco e Cloudflare falsos; nenhum acesso real).
