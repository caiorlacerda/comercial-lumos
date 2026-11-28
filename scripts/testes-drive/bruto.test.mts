// Testa a edge function drive-bruto de verdade (o index.ts real), com Supabase e Drive falsos em memória.
// Rodar:  node --experimental-strip-types scripts/testes-drive/bruto.test.mts
import { register } from 'node:module';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const aqui = path.dirname(fileURLToPath(import.meta.url));
register(pathToFileURL(path.join(aqui, 'hooks-bruto.mjs')).href);

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const env: Record<string, string> = {
  SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', DRIVE_SHARED_DRIVE_ID: 'drive',
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 't@x.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
};
(globalThis as any).Deno = { env: { get: (k: string) => env[k] } };

const PASTA = 'application/vnd.google-apps.folder';
let drive: Map<string, any>; let escritas: any[] = []; let chamadasAoDrive = 0; let seq = 0;
const add = (id: string, name: string, pai: string | null, extra: any = {}) => { drive.set(id, { id, name, parents: pai ? [pai] : [], mimeType: PASTA, trashed: false, createdTime: String(1000 + seq++), appProperties: {}, ...extra }); return id; };
const filhos = (id: string) => [...drive.values()].filter(x => x.parents.includes(id) && !x.trashed);

(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const u = new URL(url); const resp = (o: any, st = 200) => new Response(JSON.stringify(o), { status: st });
  if (u.hostname === 'oauth2.googleapis.com') return resp({ access_token: 't' });
  chamadasAoDrive++;
  const rota = u.pathname.replace('/drive/v3/', ''); const m = init.method || 'GET';
  if (m === 'GET' && rota === 'files') {
    const q = u.searchParams.get('q')!;
    const pai = /^'([^']+)' in parents/.exec(q)![1];
    const marca = /appProperties has \{ key='([^']+)' and value='([^']+)' \}/.exec(q);
    const nome = /name='((?:\\.|[^'\\])*)'/.exec(q);
    return resp({ files: filhos(pai).filter(x => marca ? x.appProperties[marca[1]] === marca[2] : x.name === nome![1].replace(/\\(.)/g, '$1')) });
  }
  if (m === 'POST' && rota === 'files') { const b = JSON.parse(init.body); escritas.push({ metodo: m, ...b }); const id = add('nova' + seq, b.name, b.parents[0], { appProperties: b.appProperties }); return resp({ id }); }
  const um = /^files\/([^/]+)$/.exec(rota);
  if (um && m === 'GET') { const x = drive.get(decodeURIComponent(um[1])); return x ? resp({ id: x.id, mimeType: x.mimeType, trashed: x.trashed }) : resp({}, 404); }
  escritas.push({ metodo: m, rota });   // qualquer outra escrita é proibida
  return resp({}, 400);
};

const db: any = {}; (globalThis as any).__db = db;
await import(pathToFileURL(path.join(aqui, '../../supabase/functions/drive-bruto/index.ts')).href);
const { nomeDaPastaDoBruto } = await import(pathToFileURL(path.join(aqui, '../../supabase/functions/drive-bruto/nome.ts')).href);
const handler = (globalThis as any).__handler;

const D = '22222222-2222-4222-8222-222222222222';
function cenario(opts: any = {}) {
  drive = new Map(); escritas = []; chamadasAoDrive = 0; seq = 0;
  add('proj', '227_MINI-MISSAO', null); add('bruto', '01_Bruto', 'proj', { trashed: !!opts.brutoNaLixeira });
  for (const k of Object.keys(db)) delete db[k];
  db.__usuarios = { 'tok-time': 'a1', 'tok-basico': 'a2', 'tok-cliente': 'a9', 'tok-inativo': 'a3' };
  db.app_users = [{ id: 'u1', auth_user_id: 'a1', status: 'ativo', role: 'time' }, { id: 'u2', auth_user_id: 'a2', status: 'ativo', role: 'basico' }, { id: 'u3', auth_user_id: 'a3', status: 'inativo', role: 'admin' }];
  db.project_diarias = [{ id: D, project_id: 'p1', nome: 'Diária 2', data: '2026-12-01', local: 'Estúdio Central' }];
  db.projects = [{ id: 'p1', drive_layout: opts.layout ?? 'v2', drive_pastas: opts.layout === 'v1' ? null : { bruto: 'bruto' } }];
  db.project_brutos = opts.brutos ?? []; db.drive_sync_log = [];
  db.__semTabela = !!opts.semTabela;
}
const chamar = async (token = 'tok-time', corpo: any = { diaria_id: D }) => {
  const r = await handler(new Request('http://x', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(corpo) }));
  return { status: r.status, ...(await r.json()) };
};
let falhas = 0;
async function teste(nome: string, fn: () => Promise<void>) { try { await fn(); console.log('ok  ', nome); } catch (e: any) { falhas++; console.log('FALHOU', nome, '\n', e.message); } }

await teste('sem login, cliente do portal, papel sem produção e usuário inativo são recusados sem tocar no Drive', async () => {
  for (const [token, status] of [['', 401], ['tok-cliente', 403], ['tok-basico', 403], ['tok-inativo', 403]] as const) {
    cenario(); const r = await chamar(token); assert.equal(r.status, status, token); assert.equal(chamadasAoDrive, 0);
  }
});
await teste('diaria_id inválido ou inexistente', async () => {
  cenario(); assert.equal((await chamar('tok-time', { diaria_id: "x' or 1=1" })).status, 400);
  assert.equal((await chamar('tok-time', { diaria_id: '33333333-3333-4333-8333-333333333333' })).status, 404); assert.equal(chamadasAoDrive, 0);
});
await teste('sem a tabela (migration pendente) NÃO cria pasta órfã', async () => {
  cenario({ semTabela: true }); const r = await chamar();
  assert.equal(r.codigo, 'sem_tabela'); assert.equal(chamadasAoDrive, 0); assert.equal(escritas.length, 0);
});
await teste('cria a pasta dentro da 01_Bruto, com o nome combinado e a marca da diária, e registra o link', async () => {
  cenario(); const r = await chamar();
  assert.equal(r.status, 200); assert.equal(r.criada, true);
  assert.deepEqual(escritas, [{ metodo: 'POST', name: '2026-12-01 - Estúdio Central - Diária 2', mimeType: PASTA, parents: ['bruto'], appProperties: { lumos_diaria: D } }]);
  assert.equal(db.project_brutos.length, 1);
  const linha = db.project_brutos[0];
  assert.equal(linha.url, `https://drive.google.com/drive/folders/${r.folder_id}`); assert.equal(linha.origem, 'pasta_criada'); assert.equal(linha.diaria_id, D); assert.equal(linha.created_by, 'u1');
});
await teste('clicar duas vezes não duplica', async () => {
  cenario(); const a = await chamar(); const b = await chamar();
  assert.equal(b.criada, false); assert.equal(b.folder_id, a.folder_id); assert.equal(escritas.length, 1); assert.equal(db.project_brutos.length, 1);
});
await teste('reconhece a pasta pela marca mesmo renomeada, e pelo nome quando foi criada à mão', async () => {
  cenario(); add('x1', 'Nome que a Ariella trocou', 'bruto', { appProperties: { lumos_diaria: D } });
  let r = await chamar(); assert.equal(r.folder_id, 'x1'); assert.equal(r.criada, false); assert.equal(escritas.length, 0);
  cenario(); add('x2', '2026-12-01 - Estúdio Central - Diária 2', 'bruto');
  r = await chamar(); assert.equal(r.folder_id, 'x2'); assert.equal(escritas.length, 0);
});
await teste('projeto do layout antigo e 01_Bruto na lixeira: recusa sem criar nada', async () => {
  cenario({ layout: 'v1' }); assert.equal((await chamar()).codigo, 'layout_antigo');
  cenario({ brutoNaLixeira: true }); assert.equal((await chamar()).codigo, 'bruto_sumiu');
  assert.equal(escritas.length, 0); assert.equal(db.project_brutos.length, 0);
});
await teste('não passa por cima de um link colado à mão', async () => {
  cenario({ brutos: [{ id: 'b1', diaria_id: D, origem: 'link', url: 'https://drive.google.com/drive/folders/manual123456', drive_folder_id: 'manual123456' }] });
  const r = await chamar(); assert.equal(r.codigo, 'ja_tem_link'); assert.equal(escritas.length, 0); assert.equal(db.project_brutos[0].drive_folder_id, 'manual123456');
});
await teste('pasta registrada que foi para a lixeira: cria outra e atualiza o mesmo registro', async () => {
  cenario({ brutos: [{ id: 'b1', diaria_id: D, origem: 'pasta_criada', url: 'u', drive_folder_id: 'morta' }] });
  add('morta', 'antiga', 'bruto', { trashed: true });
  const r = await chamar(); assert.equal(r.criada, true); assert.equal(db.project_brutos.length, 1); assert.equal(db.project_brutos[0].drive_folder_id, r.folder_id);
});
await teste('a função só cria pastas: nenhuma outra escrita no Drive em nenhum cenário acima', async () => {
  cenario(); await chamar(); await chamar();
  assert.ok(escritas.every(e => e.metodo === 'POST' && e.mimeType === PASTA));
});
await teste('nome da pasta: data primeiro, sem repetir o local, sem barra e sem caixa alta', async () => {
  assert.equal(nomeDaPastaDoBruto({ data: '2026-12-01', nome: 'Diária 1, Estúdio Central', local: 'Estudio central' }), '2026-12-01 - Diária 1, Estúdio Central');
  assert.equal(nomeDaPastaDoBruto({ data: null, nome: 'Externa', local: '' }), 'Sem data - Externa');
  assert.equal(nomeDaPastaDoBruto({ data: '2026-12-01', nome: 'Gravação 1/2', local: 'PRAIA DA RESERVA' }), '2026-12-01 - Praia da reserva - Gravação 1-2');
  assert.equal(nomeDaPastaDoBruto({ data: '2026-12-01', nome: 'Abertura', local: 'MASP' }), '2026-12-01 - MASP - Abertura');
  assert.equal(nomeDaPastaDoBruto({ data: '01/12/2026', nome: '  ..  ', local: null }), 'Sem data');
  assert.ok(nomeDaPastaDoBruto({ data: '2026-12-01', nome: 'n'.repeat(400), local: 'l'.repeat(400) }).length <= 150);
});
if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nTodos os testes da drive-bruto passaram.');
