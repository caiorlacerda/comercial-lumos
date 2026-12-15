// Testa a regra "nunca subir/registrar em pasta na lixeira" (supabase/functions/*/pasta.mjs), sem rede.
// Rodar:  node scripts/testes-drive/pasta-revisao.test.mjs
import fs from 'node:fs';
import { ERRO_PASTA_INDETERMINADA, ERRO_PASTA_LIXEIRA, ERRO_SEM_PASTA, ESTADO_PASTA, FOLDER_MIME, camposParaGravar, classificarPasta, classificarStatus, motivoDoErro, resolverPastaRevisao } from '../../supabase/functions/drive-upload/pasta.mjs';
import { emConcorrencia } from '../../supabase/functions/drive-watch/concorrencia.mjs';

let falhas = 0;
const ok = (nome, cond) => { console.log((cond ? 'OK     ' : 'FALHA  ') + nome); if (!cond) falhas++; };

// Drive de mentira: `vivas` = ids de pasta viva; `indeterminadas` = ids cujo estado não dá para saber (erro passageiro);
// os demais são 'morta'. `filhos` = "paiId|nome" -> id (só pastas vivas).
const drive = (vivas, filhos = {}, indeterminadas = []) => ({
  estaViva: async id => (vivas.includes(id) ? ESTADO_PASTA.VIVA : indeterminadas.includes(id) ? ESTADO_PASTA.INDETERMINADA : ESTADO_PASTA.MORTA),
  achar: async (pai, nome) => filhos[`${pai}|${nome}`] ?? null,
});
const base = { drive_folder_id: 'RAIZ' };

// 1) Pasta viva: nada muda.
{
  const r = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: drive(['REV']) });
  ok('v1 pasta viva: usa o ID salvo', r.ok && r.folderId === 'REV');
  ok('v1 pasta viva: não pede para gravar nada', r.mudou === false && !r.gravar);
  const r2 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v2', drive_pastas: { revisao: 'REV2' }, drive_upload_folder_id: 'REV2' }, drive: drive(['REV2']) });
  ok('v2 pasta viva: usa drive_pastas.revisao', r2.ok && r2.folderId === 'REV2' && r2.mudou === false);
}

// 2) ID na lixeira, mas o caminho vivo existe: acha e atualiza o ID.
{
  const filhos = { 'RAIZ|06_ENTREGA': 'ENT_NOVA', 'ENT_NOVA|01_REVISAO': 'REV_NOVA' };
  const r = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV_LIXO' }, drive: drive(['REV_NOVA'], filhos) });
  ok('v1 ID na lixeira + caminho vivo: acha a pasta viva', r.ok && r.folderId === 'REV_NOVA' && r.mudou === true);
  ok('v1: manda gravar o novo drive_upload_folder_id', r.gravar?.drive_upload_folder_id === 'REV_NOVA' && r.trocouDe === 'REV_LIXO');

  const f2 = { 'RAIZ|03_Export': 'EXP', 'EXP|01_Revisao': 'REV2_NOVA' };
  const proj2 = { ...base, drive_layout: 'v2', drive_upload_folder_id: 'R_VELHA', drive_pastas: { revisao: 'R_VELHA', bruto: 'B' } };
  const r2 = await resolverPastaRevisao({ proj: proj2, drive: drive(['REV2_NOVA'], f2) });
  ok('v2 ID na lixeira + 03_Export/01_Revisao vivo: acha', r2.ok && r2.folderId === 'REV2_NOVA');
  ok('v2: atualiza drive_pastas.revisao sem perder as outras chaves', r2.gravar?.drive_pastas?.revisao === 'REV2_NOVA' && r2.gravar?.drive_pastas?.bruto === 'B' && r2.gravar?.drive_upload_folder_id === 'REV2_NOVA');

  // pastas com o nome ANTIGO em caixa alta (criadas antes de 16/11): também são achadas
  const f3 = { 'RAIZ|03_EXPORT': 'EXP_VELHA', 'EXP_VELHA|01_REVISAO': 'REV3_NOVA' };
  const r3 = await resolverPastaRevisao({ proj: proj2, drive: drive(['REV3_NOVA'], f3) });
  ok('v2 ID na lixeira + 03_EXPORT/01_REVISAO (nome antigo em caixa alta) vivo: acha', r3.ok && r3.folderId === 'REV3_NOVA' && r3.mudou === true);
  // o nome novo tem prioridade quando as duas existem
  const f4 = { 'RAIZ|03_Export': 'EXP_N', 'EXP_N|01_Revisao': 'REV_N', 'RAIZ|03_EXPORT': 'EXP_V', 'EXP_V|01_REVISAO': 'REV_V' };
  const r4 = await resolverPastaRevisao({ proj: proj2, drive: drive(['REV_N', 'REV_V'], f4) });
  ok('v2: nome novo tem prioridade sobre o antigo', r4.ok && r4.folderId === 'REV_N');
}

// 3) Lixeira sem substituta: erro claro, nenhum ID para subir.
{
  const r = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV_LIXO' }, drive: drive([]) });
  ok('v1 lixeira sem substituta: erro, sem pasta', !r.ok && r.codigo === ERRO_PASTA_LIXEIRA && !r.folderId);
  ok('erro tem mensagem para a pessoa ler', /lixeira/i.test(r.mensagem) && /Nada foi enviado/.test(r.mensagem));
  const r2 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v2', drive_pastas: { revisao: 'X' } }, drive: drive([]) });
  ok('v2 lixeira sem substituta: erro', !r2.ok && r2.codigo === ERRO_PASTA_LIXEIRA);
  // só o 06_ENTREGA vivo, sem 01_REVISAO dentro: também é erro (não inventa pasta)
  const r3 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV_LIXO' }, drive: drive([], { 'RAIZ|06_ENTREGA': 'ENT' }) });
  ok('v1: 06_ENTREGA viva mas sem 01_REVISAO viva: erro', !r3.ok && r3.codigo === ERRO_PASTA_LIXEIRA);
}

// 4) Sem ID salvo (o scan antigo fazia "continue" calado): v1 procura por nome; v2 nunca procura por nome.
{
  const filhos = { 'RAIZ|06_ENTREGA': 'ENT', 'ENT|01_REVISAO': 'REV' };
  const r = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1' }, drive: drive(['REV'], filhos) });
  ok('v1 sem ID salvo: acha pelo nome e manda gravar', r.ok && r.folderId === 'REV' && r.gravar?.drive_upload_folder_id === 'REV');
  const r2 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v2' }, drive: drive(['REV'], { 'RAIZ|03_Export': 'EXP', 'EXP|01_Revisao': 'REV' }) });
  ok('v2 sem ID salvo: não procura por nome (erro "sem pasta")', !r2.ok && r2.codigo === ERRO_SEM_PASTA);
  const r3 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1' }, drive: drive([]) });
  ok('v1 sem ID e sem pasta: erro "sem pasta" (não diz lixeira)', !r3.ok && r3.codigo === ERRO_SEM_PASTA);
}

// 5) Erro passageiro do Google (indeterminada): não conclui "lixeira", não procura substituta, não troca a pasta.
{
  const filhos = { 'RAIZ|06_ENTREGA': 'ENT_NOVA', 'ENT_NOVA|01_REVISAO': 'REV_NOVA' };
  let buscas = 0;
  const d = drive(['REV_NOVA'], filhos, ['REV']);
  const achar = d.achar; d.achar = async (...a) => { buscas++; return achar(...a); };
  const r = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: d });
  ok('indeterminada: não ok, código próprio, transitório', !r.ok && r.codigo === ERRO_PASTA_INDETERMINADA && r.transitorio === true);
  ok('indeterminada: não diz "lixeira" e não manda gravar nada', r.codigo !== ERRO_PASTA_LIXEIRA && !r.gravar && !r.folderId && !/lixeira/i.test(r.mensagem));
  ok('indeterminada: nem chega a procurar substituta (mesmo existindo uma viva)', buscas === 0);
  const r2 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v2', drive_pastas: { revisao: 'REV2' } }, drive: drive([], {}, ['REV2']) });
  ok('v2 indeterminada: também para', !r2.ok && r2.codigo === ERRO_PASTA_INDETERMINADA);
  // estaViva que LANÇA (rede caiu) = indeterminada
  const lanca = { estaViva: async () => { throw new TypeError('network down'); }, achar: async () => 'X' };
  const r3 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: lanca });
  ok('estaViva que lança: indeterminada (não troca a pasta)', !r3.ok && r3.codigo === ERRO_PASTA_INDETERMINADA && !r3.gravar);
  ok('estaViva que lança sem status: motivo "sem resposta (rede)"', r3.motivo === 'sem resposta (rede)');
  ok('estaViva que devolve indeterminada: sem motivo aqui (quem montou o estaViva sabe)', r.motivo === null);
  ok('motivoDoErro: status vira "HTTP n", sem status vira rede', motivoDoErro({ status: 403 }) === 'HTTP 403' && motivoDoErro(new Error('x')) === 'sem resposta (rede)' && motivoDoErro(undefined) === 'sem resposta (rede)');
  // valor fora do contrato (boolean, undefined) vale como indeterminada: o caminho seguro
  for (const v of [true, false, undefined, null, 'qualquer']) {
    const r4 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: { estaViva: async () => v, achar: async () => 'X' } });
    ok(`estaViva devolveu ${JSON.stringify(v)}: indeterminada`, !r4.ok && r4.codigo === ERRO_PASTA_INDETERMINADA);
  }
  // pasta morta, mas a BUSCA da substituta falha: também indeterminada (não é "sem substituta")
  const r5 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: { estaViva: async () => ESTADO_PASTA.MORTA, achar: async () => { throw new Error('Drive 500'); } } });
  ok('morta + busca da substituta falhou: indeterminada, sem concluir lixeira', !r5.ok && r5.codigo === ERRO_PASTA_INDETERMINADA);
  const r5b = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1', drive_upload_folder_id: 'REV' }, drive: { estaViva: async () => ESTADO_PASTA.MORTA, achar: async () => { throw Object.assign(new Error('Drive 503'), { status: 503 }); } } });
  ok('busca da substituta com 503: motivo "HTTP 503"', r5b.motivo === 'HTTP 503' && r5b.salvo === 'REV');
  // sem ID salvo e a busca por nome falha: idem
  const r6 = await resolverPastaRevisao({ proj: { ...base, drive_layout: 'v1' }, drive: { estaViva: async () => ESTADO_PASTA.MORTA, achar: async () => { throw new Error('Drive 500'); } } });
  ok('sem ID salvo + busca falhou: indeterminada (não "sem pasta")', !r6.ok && r6.codigo === ERRO_PASTA_INDETERMINADA);
}

// 6) Como o Drive vira estado: 404 / trashed / não é pasta = morta; 403, 429, 5xx, rede = indeterminada.
{
  ok('classificarPasta: pasta fora da lixeira = viva', classificarPasta({ id: 'a', mimeType: FOLDER_MIME, trashed: false }) === ESTADO_PASTA.VIVA);
  ok('classificarPasta: trashed:true = morta', classificarPasta({ id: 'a', mimeType: FOLDER_MIME, trashed: true }) === ESTADO_PASTA.MORTA);
  ok('classificarPasta: arquivo que não é pasta = morta', classificarPasta({ id: 'a', mimeType: 'video/mp4', trashed: false }) === ESTADO_PASTA.MORTA);
  ok('classificarPasta: resposta vazia/sem campos = indeterminada (não conclui nada)', [null, undefined, {}, 'x', { id: 'a' }, { mimeType: FOLDER_MIME }].every(v => classificarPasta(v) === ESTADO_PASTA.INDETERMINADA));
  ok('classificarStatus: 404 = morta', classificarStatus(404) === ESTADO_PASTA.MORTA);
  ok('classificarStatus: 403, 429, 500, 502, 503, 0 (rede) e sem status = indeterminada', [403, 429, 500, 502, 503, 0, undefined, null].every(c => classificarStatus(c) === ESTADO_PASTA.INDETERMINADA));
}

// 7) emConcorrencia: no máximo N ao mesmo tempo, todos rodam, um erro não derruba os outros.
{
  let agora = 0, pico = 0; const feitos = []; const erros = [];
  await emConcorrencia([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async n => {
    agora++; pico = Math.max(pico, agora);
    await new Promise(r => setTimeout(r, 5));
    agora--;
    if (n === 3) throw new Error('quebrou o 3');
    feitos.push(n);
  }, e => erros.push(e.message));
  ok('concorrência: nunca mais de 4 ao mesmo tempo, e chega a 4', pico === 4);
  ok('concorrência: os 9 sem erro rodam e o erro do 3 não derruba ninguém', feitos.length === 9 && !feitos.includes(3) && erros.join() === 'quebrou o 3');
  let vazio = 0; await emConcorrencia([], 4, async () => { vazio++; });
  ok('concorrência: lista vazia não faz nada', vazio === 0);
  let seq = 0; await emConcorrencia([1, 2, 3], 1, async () => { seq++; });
  ok('concorrência: limite 1 (ou inválido) roda um de cada vez, todos', seq === 3);
}

// 8) camposParaGravar e as duas cópias do módulo.
ok('camposParaGravar v1', JSON.stringify(camposParaGravar({ drive_layout: 'v1' }, 'Z')) === JSON.stringify({ drive_upload_folder_id: 'Z' }));
ok('as cópias de pasta.mjs (drive-upload e drive-watch) são idênticas',
  fs.readFileSync('supabase/functions/drive-upload/pasta.mjs', 'utf8') === fs.readFileSync('supabase/functions/drive-watch/pasta.mjs', 'utf8'));

console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
