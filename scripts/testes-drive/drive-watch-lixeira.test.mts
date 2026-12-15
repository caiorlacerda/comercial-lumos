// Testa a varredura do drive-watch (index.ts de verdade, com Supabase e Drive falsos) para a pasta de revisão na lixeira:
// o aviso não se repete, erro passageiro do Google não vira "lixeira" nem troca de pasta, e a rodada roda em paralelo.
// Rodar:  node --experimental-strip-types scripts/testes-drive/drive-watch-lixeira.test.mts
import { register } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
register(pathToFileURL(path.join(aqui, 'hooks-scan.mjs')).href);
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const env: Record<string, string> = {
  SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', DRIVE_SHARED_DRIVE_ID: 'drive', DRIVE_WEBHOOK_SECRET: 'seg',
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 't@x.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
};
(globalThis as any).Deno = { env: { get: (k: string) => env[k] } };

const FOLDER = 'application/vnd.google-apps.folder';
// O drive-watch espera 1 s, 2 s, 3 s entre as tentativas de 429/5xx; no teste isso vira 1 ms (o resultado é o mesmo).
const setTimeoutDeVerdade = globalThis.setTimeout;
(globalThis as any).setTimeout = (fn: any, ms?: number, ...a: any[]) => setTimeoutDeVerdade(fn, ms && ms >= 1000 ? 1 : ms, ...a);
// Respostas do Drive por ID de pasta: um objeto vira 200; { status } vira esse erro; { rede: true } lança como queda de rede.
let pastas: Record<string, any> = {};
let filhos: Record<string, any[]> = {};
let chamadas: string[] = [];
let emAndamento = 0; let picoDeParalelismo = 0; let atrasoMs = 0;
(globalThis as any).fetch = async (url: string) => {
  const u = new URL(url); const resp = (o: any, st = 200) => new Response(JSON.stringify(o), { status: st });
  if (u.hostname === 'oauth2.googleapis.com') return resp({ access_token: 't' });
  const rota = u.pathname.replace('/drive/v3/', '');
  emAndamento++; picoDeParalelismo = Math.max(picoDeParalelismo, emAndamento);
  try {
    if (atrasoMs) await new Promise(r => setTimeout(r, atrasoMs));
    if (rota === 'files') { const pai = /'([^']+)' in parents/.exec(u.searchParams.get('q')!)![1]; chamadas.push('lista ' + pai); return resp({ files: filhos[pai] ?? [] }); }
    const id = decodeURIComponent(rota.replace('files/', ''));
    chamadas.push('pasta ' + id);
    const r = pastas[id];
    if (!r) return resp({ error: { message: 'File not found' } }, 404);
    if (r.rede) throw new TypeError('network down');
    if (r.status) return resp({ error: { message: 'erro ' + r.status } }, r.status);
    return resp(r);
  } finally { emAndamento--; }
};

const db: any = {}; (globalThis as any).__db = db;
await import(pathToFileURL(path.join(aqui, '../../supabase/functions/drive-watch/index.ts')).href);
const handler = (globalThis as any).__handler;
const chamar = async (corpo: any = {}) => {
  const r = await handler(new Request('http://x', { method: 'POST', headers: { 'x-drive-secret': 'seg' }, body: JSON.stringify(corpo) }));
  return { status: r.status, corpo: await r.json() };
};

let falhas = 0; const ok = (nome: string, c: any) => { console.log((c ? 'OK     ' : 'FALHA  ') + nome); if (!c) falhas++; };
const relogio = Date.now; let agora = Date.now();
Date.now = () => agora;
const HORA = 3600_000;

const projeto = (id: string, extra: any = {}) => ({ id, status: 'ativo', drive_folder_id: 'raiz-' + id, drive_upload_folder_id: 'rev-' + id, drive_layout: 'v1', drive_pastas: null, ...extra });
function cenario(projetos: any[]) {
  for (const k of Object.keys(db)) delete db[k];
  db.projects = projetos; db.video_versions = []; db.drive_sync_log = []; db.project_tasks = [];
  pastas = {}; filhos = {}; chamadas = []; picoDeParalelismo = 0; atrasoMs = 0;
}
const viva = (id: string) => ({ id, mimeType: FOLDER, trashed: false });
const linhasDoProjeto = (id: string) => db.drive_sync_log.filter((l: any) => l.entity_id === id);

// 1) Pasta na lixeira sem substituta: 1 linha por dia, a resposta continua trazendo o problema.
cenario([projeto('p1')]);
pastas['rev-p1'] = { id: 'rev-p1', mimeType: FOLDER, trashed: true };
let r = await chamar({});
ok('lixeira: a resposta devolve o problema', r.status === 200 && r.corpo.problemas?.length === 1 && r.corpo.problemas[0].codigo === 'pasta_revisao_na_lixeira');
ok('lixeira: grava 1 linha, com o texto de sempre', linhasDoProjeto('p1').length === 1 && /rev-p1 está na lixeira e não há substituta/.test(linhasDoProjeto('p1')[0].detail));
ok('lixeira: a linha tem action própria e continua status error', linhasDoProjeto('p1')[0].action === 'pasta_revisao_lixeira' && linhasDoProjeto('p1')[0].status === 'error');
for (let i = 0; i < 5; i++) { agora += 3 * 60_000; r = await chamar({}); }
ok('lixeira: 5 rodadas seguidas (15 min) não gravam outra linha', linhasDoProjeto('p1').length === 1);
ok('lixeira: e a resposta segue devolvendo o problema nessas rodadas', r.corpo.problemas?.length === 1);
agora += 23 * HORA; await chamar({});
ok('lixeira: aos 23 h ainda não repete', linhasDoProjeto('p1').length === 1);
agora += 2 * HORA; await chamar({});
ok('lixeira: passadas 24 h grava de novo (1 por dia)', linhasDoProjeto('p1').length === 2);
await chamar({});
ok('lixeira: e volta a ficar quieta depois', linhasDoProjeto('p1').length === 2);

// 2) Outro projeto no mesmo estado tem a própria linha; outro texto (outra pasta) também é aviso novo.
cenario([projeto('a'), projeto('b')]);
pastas['rev-a'] = { id: 'rev-a', mimeType: FOLDER, trashed: true }; pastas['rev-b'] = { id: 'rev-b', mimeType: FOLDER, trashed: true };
await chamar({}); await chamar({});
ok('2 projetos na lixeira: 1 linha cada', linhasDoProjeto('a').length === 1 && linhasDoProjeto('b').length === 1);
db.projects[0].drive_upload_folder_id = 'rev-a2'; pastas['rev-a2'] = { id: 'rev-a2', mimeType: FOLDER, trashed: true };
await chamar({});
ok('mudou a pasta (texto diferente): grava o aviso novo', linhasDoProjeto('a').length === 2);

// 3) A linha antiga gravada como action "error" (de antes desta correção) também segura o aviso por 24 h.
cenario([projeto('p1')]); pastas['rev-p1'] = { id: 'rev-p1', mimeType: FOLDER, trashed: true };
db.drive_sync_log.push({ id: 'velha', entity_type: 'video', entity_id: 'p1', action: 'error', status: 'error', created_at: new Date(agora - HORA).toISOString(), detail: 'Pasta de revisão rev-p1 está na lixeira e não há substituta: uploads não serão registrados' });
await chamar({});
ok('linha antiga (action error) de há 1 h segura o aviso: nenhuma linha nova no deploy', linhasDoProjeto('p1').length === 1);

// 4) Erro passageiro do Google NÃO é lixeira, NÃO procura substituta e NÃO troca a pasta.
for (const [rotulo, resposta, motivoEsperado] of [['403', { status: 403 }, 'HTTP 403'], ['429', { status: 429 }, 'HTTP 429'], ['500', { status: 500 }, 'HTTP 500'], ['503', { status: 503 }, 'HTTP 503'], ['queda de rede', { rede: true }, 'sem resposta (rede)']] as const) {
  cenario([projeto('p1')]);
  pastas['rev-p1'] = resposta;
  filhos['raiz-p1'] = [{ id: 'ent-nova', name: '06_ENTREGA', mimeType: FOLDER }];
  filhos['ent-nova'] = [{ id: 'rev-nova', name: '01_REVISAO', mimeType: FOLDER }];
  pastas['rev-nova'] = viva('rev-nova');
  r = await chamar({});
  ok(`${rotulo}: resposta 200 e projeto pulado, sem problema de lixeira`, r.status === 200 && r.corpo.problemas.length === 0 && r.corpo.pulados?.includes('p1'));
  const linhas = linhasDoProjeto('p1');
  ok(`${rotulo}: grava 1 aviso próprio (pasta_revisao_indeterminada) com o motivo`, linhas.length === 1 && linhas[0].action === 'pasta_revisao_indeterminada' && linhas[0].status === 'error' && linhas[0].detail.includes(`(${motivoEsperado})`) && linhas[0].detail.includes('rev-p1'));
  ok(`${rotulo}: e não é aviso de lixeira`, !linhas.some((l: any) => /lixeira/i.test(l.detail) || l.action === 'pasta_revisao_lixeira'));
  ok(`${rotulo}: não trocou a pasta do projeto`, db.projects[0].drive_upload_folder_id === 'rev-p1');
  ok(`${rotulo}: nem procurou substituta`, !chamadas.some(c => c.startsWith('lista ')));
}
// o botão "Verificar agora" avisa em vez de dizer "tudo em dia"
cenario([projeto('p1')]); pastas['rev-p1'] = { status: 500 };
r = await chamar({ action: 'scan', project_id: 'p1' });
ok('scan manual com erro passageiro: devolve um aviso para a pessoa', r.corpo.problemas?.length === 1 && r.corpo.problemas[0].codigo === 'pasta_revisao_indeterminada' && /tente de novo/i.test(r.corpo.problemas[0].mensagem));

// 4b) O aviso de erro passageiro: no máximo 1 por projeto a cada 24 h, mesmo mudando o motivo; sem repetir a cada rodada.
cenario([projeto('p1'), projeto('p2')]);
pastas['rev-p1'] = { status: 403 }; pastas['rev-p2'] = { status: 500 };
const avisosDe = (id: string) => linhasDoProjeto(id).filter((l: any) => l.action === 'pasta_revisao_indeterminada');
await chamar({});
ok('indeterminada: 1 aviso por projeto, cada um com o seu motivo', avisosDe('p1').length === 1 && avisosDe('p2').length === 1 && avisosDe('p1')[0].detail.includes('HTTP 403') && avisosDe('p2')[0].detail.includes('HTTP 500'));
for (let i = 0; i < 6; i++) { agora += 3 * 60_000; await chamar({}); }
ok('indeterminada: 6 rodadas seguidas (18 min) não repetem o aviso', avisosDe('p1').length === 1 && avisosDe('p2').length === 1);
pastas['rev-p1'] = { rede: true }; agora += HORA; await chamar({});
ok('indeterminada: mudou o motivo (403 → rede) dentro de 24 h: continua 1 aviso por projeto', avisosDe('p1').length === 1);
agora += 24 * HORA; await chamar({});
ok('indeterminada: passadas 24 h grava de novo, já com o motivo novo', avisosDe('p1').length === 2 && avisosDe('p1')[1].detail.includes('sem resposta (rede)') && avisosDe('p2').length === 2);
ok('indeterminada: nunca gravou nada de lixeira nem trocou pasta', !db.drive_sync_log.some((l: any) => l.action === 'pasta_revisao_lixeira' || l.action === 'pasta_revisao_trocada') && db.projects.every((p: any) => p.drive_upload_folder_id === 'rev-' + p.id));
// lixeira e indeterminada são avisos independentes (um não segura o outro)
pastas['rev-p1'] = { id: 'rev-p1', mimeType: FOLDER, trashed: true }; await chamar({});
ok('depois de um aviso de indeterminada, a lixeira real ainda é avisada', linhasDoProjeto('p1').some((l: any) => l.action === 'pasta_revisao_lixeira'));

// 5) 404 e trashed continuam sendo "morta": procura substituta e troca a pasta (comportamento de antes).
cenario([projeto('p1')]); pastas['rev-p1'] = { status: 404 };
filhos['raiz-p1'] = [{ id: 'ent', name: '06_ENTREGA', mimeType: FOLDER }]; filhos['ent'] = [{ id: 'rev-nova', name: '01_REVISAO', mimeType: FOLDER }];
pastas['rev-nova'] = viva('rev-nova');
await chamar({});
ok('404 + substituta viva: troca a pasta e registra a troca', db.projects[0].drive_upload_folder_id === 'rev-nova' && linhasDoProjeto('p1').some((l: any) => l.action === 'pasta_revisao_trocada'));
cenario([projeto('p1')]); pastas['rev-p1'] = { id: 'rev-p1', mimeType: FOLDER, trashed: true };
filhos['raiz-p1'] = [{ id: 'ent', name: '06_ENTREGA', mimeType: FOLDER }]; filhos['ent'] = [{ id: 'rev-nova', name: '01_REVISAO', mimeType: FOLDER }];
await chamar({});
ok('trashed:true + substituta viva: troca a pasta', db.projects[0].drive_upload_folder_id === 'rev-nova');
// busca da substituta falhando (500 ao listar) = indeterminado, não "sem substituta"
cenario([projeto('p1')]); pastas['rev-p1'] = { status: 404 };
const fetchDoDrive = (globalThis as any).fetch;
(globalThis as any).fetch = ((orig) => async (url: string, init: any) => (String(url).includes('/drive/v3/files?') ? new Response('{}', { status: 500 }) : orig(url, init)))((globalThis as any).fetch);
r = await chamar({});
ok('falha ao listar a substituta: não conclui lixeira, não troca a pasta', r.corpo.problemas.length === 0 && !db.drive_sync_log.some((l: any) => l.action === 'pasta_revisao_lixeira') && db.projects[0].drive_upload_folder_id === 'rev-p1');
ok('falha ao listar a substituta: aviso de indeterminada com "HTTP 500"', db.drive_sync_log.length === 1 && db.drive_sync_log[0].action === 'pasta_revisao_indeterminada' && db.drive_sync_log[0].detail.includes('(HTTP 500)'));
(globalThis as any).fetch = fetchDoDrive;

// 6) Em paralelo: muitos projetos, nunca mais de 4 chamadas ao mesmo tempo, todos conferidos, e tempos na resposta.
{
  cenario(Array.from({ length: 12 }, (_, i) => projeto('q' + i)));
  for (let i = 0; i < 12; i++) { pastas['rev-q' + i] = viva('rev-q' + i); filhos['rev-q' + i] = []; }
  atrasoMs = 15;
  r = await chamar({});
  ok('12 projetos: todos conferidos', chamadas.filter(c => c.startsWith('pasta ')).length === 12 && chamadas.filter(c => c.startsWith('lista ')).length === 12);
  ok('paralelismo: passa de 1 e nunca de 4', picoDeParalelismo > 1 && picoDeParalelismo <= 4);
  ok('a resposta traz os tempos da rodada (onde o tempo vai)', r.corpo.tempos_ms && ['scan', 'finalize', 'backfill', 'total', 'chamadas_drive', 'soma_das_chamadas'].every(k => typeof r.corpo.tempos_ms[k] === 'number') && r.corpo.tempos_ms.chamadas_drive >= 24);
}

// 7) Um projeto que quebra não derruba os outros.
cenario([projeto('x'), projeto('y')]);
pastas['rev-x'] = viva('rev-x'); pastas['rev-y'] = { id: 'rev-y', mimeType: FOLDER, trashed: true };
filhos['rev-x'] = [];
r = await chamar({});
ok('um projeto na lixeira e outro vivo: cada um segue o seu caminho', r.corpo.problemas.length === 1 && r.corpo.problemas[0].project_id === 'y');

Date.now = relogio;
console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
