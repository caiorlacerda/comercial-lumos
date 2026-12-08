// Rodar: node --test scripts/testes/excluirOrdemDoDia.test.mjs
// Só os textos (a parte que fala com o banco não roda fora do navegador).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textosDaPergunta } from '../../src/lib/textosExclusaoDeOrdem.ts';

test('uma ordem: a pergunta e as opções pedidas', () => {
  const t = textosDaPergunta(1);
  assert.equal(t.pergunta, 'Essa diária tem uma Ordem do Dia. Excluir a ordem também?');
  assert.equal(t.ambas, 'Excluir as duas');
  assert.equal(t.soDiaria, 'Só a diária');
  assert.match(t.nota, /^Se escolher só a diária, a ordem continua no projeto, sem diária\.$/);
});

test('mais de uma ordem na mesma diária: plural', () => {
  const t = textosDaPergunta(2);
  assert.equal(t.pergunta, 'Essa diária tem 2 Ordens do Dia. Excluir as ordens também?');
  assert.equal(t.ambas, 'Excluir tudo');
  assert.match(t.nota, /as ordens continuam/);
});
