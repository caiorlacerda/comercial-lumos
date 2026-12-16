// Rodar: node --test scripts/testes/avisoAutocadastro.test.mjs
// Aviso de autocadastro de fornecedor: o aviso nasce no banco (trigger), não mais no navegador.
// Confere a página pública e a migration lado a lado, para um não sair do ritmo do outro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NOTIFICATION_EVENTS } from '../../src/lib/notifications/events.ts';

const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const pagina = ler('src/pages/CadastroFornecedorPublico.tsx');
const migration = ler('supabase/migrations/2026121503_aviso_autocadastro_fornecedor.sql');
const app = ler('src/App.tsx');

test('a página pública não importa nem chama notify (roda como anon e o aviso nunca saía dali)', () => {
  assert.doesNotMatch(pagina, /notifications\/notify/);
  assert.doesNotMatch(pagina, /\bnotify\s*\(/);
  assert.doesNotMatch(pagina, /getAdminUserIds/);
  assert.doesNotMatch(pagina, /NOTIFICATION_EVENTS/);
});

test('a página continua gravando o fornecedor como autocadastro pendente (é o que dispara o trigger)', () => {
  assert.match(pagina, /origem:\s*'autocadastro'/);
  assert.match(pagina, /status_cadastro:\s*'pendente'/);
  assert.match(pagina, /\.from\('fornecedores'\)\s*\.insert\(/);
});

test('o evento do catálogo segue existindo e a migration grava exatamente essa chave', () => {
  const ev = NOTIFICATION_EVENTS.FORNECEDOR_AUTOCADASTRO;
  assert.equal(ev.key, 'fornecedor_autocadastro');
  assert.equal(ev.category, 'producao');
  assert.ok(migration.includes(`'${ev.key}', '${ev.category}'`), 'event_type e category da migration batem com o catálogo');
});

test('a migration segue o padrão do app: trigger AFTER INSERT só para autocadastro pendente, SECURITY DEFINER, sem derrubar o insert', () => {
  assert.match(migration, /CREATE TRIGGER trg_notificar_autocadastro_fornecedor\s+AFTER INSERT ON public\.fornecedores\s+FOR EACH ROW\s+WHEN \(NEW\.origem = 'autocadastro' AND NEW\.status_cadastro = 'pendente'\)/);
  assert.match(migration, /SECURITY DEFINER SET search_path TO 'public'/);
  assert.match(migration, /EXCEPTION WHEN OTHERS THEN\s+--[^\n]*\n\s+RAISE WARNING/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.notificar_autocadastro_fornecedor\(\) FROM PUBLIC, anon, authenticated;/);
  assert.match(migration, /status = 'ativo' AND role IN \('admin','producao'\)/);
  assert.match(migration, /DROP TRIGGER IF EXISTS trg_notificar_autocadastro_fornecedor/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.notificar_autocadastro_fornecedor\(\)/);
});

test('o link do aviso aponta para uma rota real do App.tsx', () => {
  const link = migration.match(/'(\/producao\/fornecedores)'/)?.[1];
  assert.equal(link, '/producao/fornecedores');
  assert.ok(app.includes(`path="${link}"`) || app.includes(`path='${link}'`), 'rota existe em App.tsx');
});
