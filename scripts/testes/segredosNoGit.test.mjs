// Guarda de segredo no repositório (que é público) + conferência da migration do Vault.
// Rodar: node --test scripts/testes/segredosNoGit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

// Literal de 32+ caracteres logo depois do header, em SQL ('x-drive-secret', '...'), JS ('x-drive-secret': '...') ou .env (x=...).
const LITERAL_DEPOIS_DO_HEADER = /x-(?:drive|push|transcode)-secret['"`]?\s*[,:=]\s*['"`]?[A-Za-z0-9+/_=-]{32,}/;
// Segredos por nome de variável com valor hexadecimal de 32+ caracteres colado.
const LITERAL_POR_NOME = /(?:DRIVE_WEBHOOK_SECRET|PULL_SECRET|TRANSCODE_SECRET|PUSH_WEBHOOK_SECRET)['"`]?\s*[:=]\s*['"`]?[0-9a-fA-F]{32,}/;

const arquivosVersionados = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: RAIZ, maxBuffer: 64 * 1024 * 1024 }).toString().split('\0').filter(Boolean)
    .filter(f => !/\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|ttf|otf|mp4|mov|zip|gz|lock|tsbuildinfo)$/i.test(f) && !f.startsWith('node_modules/'));

test('o detector acha literal depois do header (e não acusa o placeholder nem a chamada ao Vault)', () => {
  const hex = 'a1b2c3d4'.repeat(8);   // 64 caracteres, valor FALSO
  const b64 = 'Zm9vYmFy'.repeat(6);   // 48 caracteres, valor FALSO
  for (const h of ['x-drive-secret', 'x-push-secret', 'x-transcode-secret']) {
    assert.match(`'${h}', '${hex}'`, LITERAL_DEPOIS_DO_HEADER, `${h} SQL`);
    assert.match(`'${h}','${hex}'`, LITERAL_DEPOIS_DO_HEADER, `${h} sem espaço`);
    assert.match(`"${h}": "${b64}"`, LITERAL_DEPOIS_DO_HEADER, `${h} JSON`);
    assert.match(`${h}=${hex}`, LITERAL_DEPOIS_DO_HEADER, `${h} .env`);
    assert.match(`headers.set('${h}',\n   '${hex}')`, LITERAL_DEPOIS_DO_HEADER, `${h} quebra de linha`);
  }
  assert.match(`DRIVE_WEBHOOK_SECRET=${hex}`, LITERAL_POR_NOME);
  assert.match(`PULL_SECRET: "${hex}"`, LITERAL_POR_NOME);
  // o que é legítimo
  assert.doesNotMatch(`'x-drive-secret', '<SEGREDO>'`, LITERAL_DEPOIS_DO_HEADER);
  assert.doesNotMatch(`'x-drive-secret', private.drive_webhook_secret()`, LITERAL_DEPOIS_DO_HEADER);
  assert.doesNotMatch(`req.headers.get('x-drive-secret') !== WEBHOOK_SECRET`, LITERAL_DEPOIS_DO_HEADER);
  assert.doesNotMatch(`'x-drive-secret': 'seg'`, LITERAL_DEPOIS_DO_HEADER);
  assert.doesNotMatch(`TRANSCODE_SECRET: "COLE_O_SEGREDO_DO_PASSO_1"`, LITERAL_POR_NOME);
});

test('nenhum arquivo versionado tem literal de segredo depois de x-drive-secret, x-push-secret ou x-transcode-secret', () => {
  const achados = [];
  for (const f of arquivosVersionados()) {
    let texto;
    try { texto = readFileSync(join(RAIZ, f), 'utf8'); } catch { continue; }
    if (texto.includes('\0')) continue;
    if (LITERAL_DEPOIS_DO_HEADER.test(texto) || LITERAL_POR_NOME.test(texto)) achados.push(f);
  }
  // Só os NOMES dos arquivos vão para a mensagem, nunca o trecho achado.
  assert.deepEqual(achados, [], `literal de segredo em: ${achados.join(', ')}`);
});

test('a migration do Vault: sem valor de segredo, com trava, função fechada e timeout de 30 s', () => {
  const m = ler('supabase/migrations/2026121502_cron_segredo_no_vault.sql');
  assert.doesNotMatch(m, LITERAL_DEPOIS_DO_HEADER);
  assert.doesNotMatch(m, /<SEGREDO>/);
  assert.match(m, /Crie antes o segredo drive_webhook_secret no Vault/);
  assert.match(m, /length\(decrypted_secret\)/);
  assert.match(m, /CREATE SCHEMA IF NOT EXISTS private/);
  assert.match(m, /REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated/);
  assert.match(m, /CREATE OR REPLACE FUNCTION private\.drive_webhook_secret\(\)[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = ''/);
  assert.match(m, /REVOKE ALL ON FUNCTION private\.drive_webhook_secret\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(m, /cron\.alter_job\(job_id := j\.jobid, command := novo\)/);
  assert.match(m, /timeout_milliseconds := 30000/);
  assert.match(m, /pg_get_functiondef/);
  assert.match(m, /Sobrou literal do x-drive-secret/);
  assert.ok(m.indexOf('BEGIN;') < m.indexOf('Crie antes o segredo') && m.trimEnd().endsWith('COMMIT;'), 'tudo numa transação');
  // a verificação final vem DEPOIS das conversões
  assert.ok(m.indexOf('Sobrou literal') > m.indexOf('cron.alter_job') && m.indexOf('Sobrou literal') > m.indexOf('EXECUTE novo'));
});

test('o teste SQL e a documentação existem e só falam em contagens e nomes', () => {
  const t = ler('supabase/tests/test_segredo_no_vault.sql');
  assert.match(t, /ROLLBACK;\s*$/);
  assert.match(t, /anon NÃO executa/);
  assert.match(t, /authenticated NÃO executa/);
  assert.doesNotMatch(t, LITERAL_DEPOIS_DO_HEADER);
  const d = ler('docs/seguranca-segredo-cron.md');
  for (const trecho of ['drive_webhook_secret', 'DRIVE_WEBHOOK_SECRET', 'PULL_SECRET', 'lumos-transcode', 'Voltar atrás', 'Fase 2', 'nunca cole o valor',
    // backup/rollback, aviso das URLs assinadas, filtro por horário e versão pelo painel
    'segredo_antigo', 'rollback_banco.sql', 'cron.alter_job', 'vault.update_secret', '.env_rollback', 'URLs assinadas', '120 min', '6 h', '10 min',
    'created >= :', 'Versão feita toda pelo painel', 'Edge Functions > Secrets', 'southamerica-east1', 'Serve this revision immediately', '100%']) {
    assert.ok(d.toLowerCase().includes(trecho.toLowerCase()), `a doc cita "${trecho}"`);
  }
  assert.ok(existsSync(join(RAIZ, 'docs/seguranca-segredo-cron.md')));
});

test('os avisos de "cole o segredo na migration" foram trocados pelo Vault', () => {
  for (const f of ['supabase/migrations/2026071100_drive_provision.sql', 'supabase/migrations/2026071200_video_review.sql', 'supabase/migrations/2026093341_stream_automatico.sql', 'docs/superpowers/CONTINUAR-EM-OUTRA-MAQUINA.md']) {
    assert.match(ler(f), /Vault/, `${f} aponta para o Vault`);
  }
  assert.match(ler('transcode-worker/README.md'), /PULL_SECRET[\s\S]*Vault|Vault[\s\S]*PULL_SECRET/);
});
