// O admin lê o cadastro do bot (para desativá-lo na Equipe). Então são as listas de pessoas do app que o
// tiram, com semBot. Este teste trava a regra para uma tela nova não esquecer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ehBot, semBot } from '../../src/lib/bot.ts';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const arquivos = readdirSync(SRC, { recursive: true })
  .filter(f => /\.tsx?$/.test(f))
  .map(f => ({ nome: f.replaceAll('\\', '/'), codigo: readFileSync(SRC + f, 'utf8') }));

// Tela sem rota no App.tsx: ninguém a abre (a tela "Usuários" é a Equipe).
const FORA_DE_USO = ['pages/Users.tsx'];

/** Cada consulta a app_users, do from() até o fim dela. */
function consultas(codigo) {
  return codigo.split(/\.from\(\s*['"]/).slice(1)
    .filter(trecho => /^app_users['"]/.test(trecho))
    .map(trecho => trecho.split(';')[0]);
}

// "Lista da equipe" = exclui freela. Quem filtra o papel por um valor positivo já não traz o bot.
const eListaDaEquipe = q => /\.neq\(\s*'role',\s*'freela'\s*\)/.test(q) && !/\.(eq|in)\(\s*'role'/.test(q);

test('semBot tira só o bot e aceita lista vazia', () => {
  const lista = [{ id: 1, role: 'time' }, { id: 2, role: 'revisor' }, { id: 3 }];
  assert.deepEqual(semBot(lista).map(p => p.id), [1, 3]);
  assert.deepEqual(semBot(null), []);
  assert.deepEqual(semBot(undefined), []);
  assert.equal(ehBot({ role: 'revisor' }), true);
  assert.equal(ehBot({ role: 'admin' }), false);
  assert.equal(ehBot(null), false);
});

test('toda lista da equipe traz a coluna role e passa pelo semBot', () => {
  let total = 0;
  for (const { nome, codigo } of arquivos) {
    if (FORA_DE_USO.includes(nome)) continue;
    const listas = consultas(codigo).filter(eListaDaEquipe);
    if (!listas.length) continue;
    total += listas.length;
    for (const q of listas) {
      const colunas = q.match(/\.select\(\s*'([^']*)'/)?.[1] ?? '';
      assert.ok(colunas === '*' || /\brole\b/.test(colunas), `${nome}: sem a coluna role o semBot não filtra nada (${colunas})`);
    }
    const usos = codigo.match(/\bsemBot(<[^>]*>)?\(/g)?.length ?? 0;
    assert.ok(usos >= listas.length, `${nome}: ${listas.length} lista(s) da equipe e ${usos} uso(s) de semBot`);
  }
  assert.ok(total >= 20, `o teste parou de achar as consultas (${total})`);
});

test('a Equipe tira o bot das pessoas e o mostra à parte', () => {
  const equipe = arquivos.find(a => a.nome === 'pages/Equipe.tsx').codigo;
  assert.match(equipe, /setUsersRows\(semBot\(rows\)/);
  assert.match(equipe, /setBots\(rows\.filter\(ehBot\)\)/);
});

test('ninguém filtra o papel do bot no banco (quebraria antes da migration do enum)', () => {
  for (const { nome, codigo } of arquivos) {
    assert.doesNotMatch(codigo, /\.(neq|eq)\(\s*'role',\s*'revisor'\s*\)/, nome);
  }
});
