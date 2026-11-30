// Rodar: node --test scripts/testes/bruto.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analisarLinkDeDrive, semTabelaDeBrutos, pastaGeralAutomatica, situacaoDoBruto, contarPendentes,
  ordenarDiariasDoBruto, ondeOLinkJaEstaEmUso, linkDaPastaDoDrive,
} from '../../src/lib/bruto.ts';

const ID = '1AbC_dEf-GhIjKlMnOpQrStUvWx';
const limpo = `https://drive.google.com/drive/folders/${ID}`;

test('aceita os formatos de link de pasta que o Drive entrega e devolve o endereço limpo', () => {
  for (const link of [
    limpo, `${limpo}?usp=sharing`, `${limpo}?usp=drive_link`, `https://drive.google.com/drive/u/1/folders/${ID}`,
    `https://drive.google.com/open?id=${ID}`, `https://drive.google.com/folderview?id=${ID}&usp=sharing`,
    `  drive.google.com/drive/folders/${ID}  `, `https://drive.google.com/drive/folders/${ID}/`,
  ]) assert.deepEqual(analisarLinkDeDrive(link), { ok: true, folderId: ID, url: limpo }, link);
});

test('recusa o que não é pasta do Drive, com o motivo', () => {
  const motivo = t => { const r = analisarLinkDeDrive(t); assert.equal(r.ok, false, t); return r.motivo; };
  assert.match(motivo(''), /Cole o link/);
  assert.match(motivo('bruto da praia'), /não é um link/);
  assert.match(motivo(`http://drive.google.com/drive/folders/${ID}`), /https/);
  assert.match(motivo(`https://drive.google.com/file/d/${ID}/view`), /arquivo/);
  assert.match(motivo(`https://drive.google.com/drive/u/0/file/${ID}`), /arquivo/);
  assert.match(motivo(`https://docs.google.com/spreadsheets/d/${ID}/edit`), /documento/);
  assert.match(motivo('https://www.dropbox.com/sh/abc'), /drive\.google\.com/);
  assert.match(motivo(`https://drive.google.com.evil.com/drive/folders/${ID}`), /drive\.google\.com/);
  assert.match(motivo(`https://evil.com/?u=https://drive.google.com/drive/folders/${ID}`), /drive\.google\.com/);
  assert.match(motivo('https://drive.google.com/drive/my-drive'), /Não achei a pasta/);
  assert.match(motivo('https://drive.google.com/drive/folders/curto'), /Não achei a pasta/);
  assert.match(motivo('javascript:alert(1)'), /https/);
});

test('pasta geral automática só no layout novo com a 01_Bruto registrada', () => {
  assert.equal(pastaGeralAutomatica({ drive_layout: 'v2', drive_pastas: { bruto: ID } }), limpo);
  assert.equal(pastaGeralAutomatica({ drive_layout: 'v1', drive_pastas: { bruto: ID } }), null);
  assert.equal(pastaGeralAutomatica({ drive_layout: 'v2', drive_pastas: {} }), null);
  assert.equal(pastaGeralAutomatica({ drive_layout: 'v2', drive_pastas: null }), null);
  assert.equal(pastaGeralAutomatica(null), null);
});

test('situação do bruto: avisa só o que já foi gravado há pouco', () => {
  const hoje = '2026-11-28';
  assert.equal(situacaoDoBruto('2026-11-20', true, hoje), 'registrado');
  assert.equal(situacaoDoBruto('2026-12-01', false, hoje), 'por_vir');
  assert.equal(situacaoDoBruto(hoje, false, hoje), 'por_vir');
  assert.equal(situacaoDoBruto(null, false, hoje), 'por_vir');
  assert.equal(situacaoDoBruto('2026-11-27', false, hoje), 'pendente');
  assert.equal(situacaoDoBruto('2026-10-14', false, hoje), 'pendente');  // 45 dias
  assert.equal(situacaoDoBruto('2026-10-13', false, hoje), 'antiga');    // 46 dias
});

const diarias = [
  { id: 'a', nome: 'Futura', data: '2026-12-10' }, { id: 'b', nome: 'Ontem sem link', data: '2026-11-27' },
  { id: 'c', nome: 'Semana passada com link', data: '2026-11-20' }, { id: 'd', nome: 'Sem data', data: null },
  { id: 'e', nome: 'Muito antiga', data: '2026-03-01' }, { id: 'f', nome: 'Outra pendente', data: '2026-11-10' },
];

test('conta as pendentes e ordena: pendentes primeiro, depois por data, sem data no fim', () => {
  const brutos = [{ diaria_id: 'c' }, { diaria_id: null }];
  assert.equal(contarPendentes(diarias, brutos, '2026-11-28'), 2);
  assert.deepEqual(ordenarDiariasDoBruto(diarias, brutos, '2026-11-28').map(d => d.id), ['b', 'f', 'a', 'c', 'e', 'd']);
});

test('avisa quando o mesmo link já está em outro lugar', () => {
  const brutos = [{ id: 'l1', diaria_id: 'a', nome: 'Diária 1', url: limpo, drive_folder_id: ID }];
  assert.equal(ondeOLinkJaEstaEmUso(ID, brutos, null), 'em “Diária 1”');
  assert.equal(ondeOLinkJaEstaEmUso(ID, brutos, null, 'l1'), null);
  assert.match(ondeOLinkJaEstaEmUso(ID, [], linkDaPastaDoDrive(ID)), /01_Bruto/);
  assert.equal(ondeOLinkJaEstaEmUso('outro_id_qualquer', brutos, limpo), null);
});

test('reconhece o banco sem a tabela e não confunde com outros erros', () => {
  assert.equal(semTabelaDeBrutos({ code: 'PGRST205', message: "Could not find the table 'public.project_brutos' in the schema cache" }), true);
  assert.equal(semTabelaDeBrutos({ code: '42P01', message: 'relation "public.project_brutos" does not exist' }), true);
  assert.equal(semTabelaDeBrutos({ code: '42501', message: 'permission denied for table project_brutos' }), false);
  assert.equal(semTabelaDeBrutos({ message: 'Failed to fetch' }), false);
});
