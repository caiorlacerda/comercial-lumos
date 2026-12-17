// Rodar: node --test scripts/testes/fornecedorDados.test.mjs
// Cadastro de fornecedor: formatName, número no nome, CPF/CNPJ, telefone, e-mail, PIX,
// consultas externas (BrasilAPI/ViaCEP). Só dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatName, formatDoc, formatPhone } from '../../src/lib/format.ts';
import {
  soDigitos, validarCpf, validarCnpj, mascararDocumento, tipoDoDocumento, limparInvisiveis,
  limparNumeroDoNome, detectarNumeroNoNome, ajustarCaixaDoNome, nomeLimpoEFormatado,
  mascararTelefone, telefoneParaE164, telefoneValido, telefoneParaGravar,
  emailValido, normalizarEmail, sugerirDominio,
  validarChavePix, mascararChavePix, montarPaymentInfo, lerPaymentInfo, PAGAMENTO_VAZIO,
  avaliarNome, avaliarDocumento, avisoDoTelefone, normalizarParaGravar, linkDoWhatsApp,
  CADASTRO_VAZIO, tipoDaUrl, errosDoCadastro, primeiroCampoComErro, erroDoCpf, erroDaDataDeNascimento, colunasDoCadastro,
  faltaColunaNova, semColunasNovas, tipoDoFornecedor, cpfDoFornecedor, cnpjDaEmpresa, cpfPendente, pendenciasDoProfissional,
  documentosParaEdicao, mudancasDosDocumentos,
} from '../../src/lib/fornecedorDados.ts';
import { BANCOS, acharBanco, filtrarBancos } from '../../src/lib/bancos.ts';
import {
  consultarCnpj, consultarCep, mapearCnpj, mapearCep, nomeSugeridoDaReceita, montarCidade,
  limparCacheDeConsultas, patchDaReceita,
} from '../../src/lib/consultaExterna.ts';

const HIFEN_INVISIVEL = String.fromCharCode(0xad);

// ── geradores de documento FICTÍCIO com dígito verificador correto ──
function cpfFicticio(base9) {
  const dv = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += Number(b[i]) * (b.length + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const a = dv(base9); const b = dv(base9 + a);
  return `${base9}${a}${b}`;
}
function cnpjFicticio(base12) {
  const dv = (b, p) => { let s = 0; for (let i = 0; i < p.length; i++) s += Number(b[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
  const a = dv(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const b = dv(base12 + a, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${a}${b}`;
}
const CPF_OK = cpfFicticio('529982247');      // 52998224725
const CPF_OK_2 = cpfFicticio('123456789');    // 12345678909
const CNPJ_OK = cnpjFicticio('112223330001'); // 11222333000181
const CNPJ_OK_2 = cnpjFicticio('337121230001');

// ───────────────────────── formatName ─────────────────────────

test('formatName: partícula em CAIXA ALTA fica minúscula (bug "Lopes DE Araujo")', () => {
  assert.equal(formatName('59.393.283 SOFIA RIBEIRO LOPES DE ARAUJO'), '59.393.283 Sofia Ribeiro Lopes de Araujo');
});

test('formatName: partículas e capitalização', () => {
  assert.equal(formatName('joão DA silva'), 'João da Silva');
  assert.equal(formatName('Ivan Cavalcante Dos Santos'), 'Ivan Cavalcante dos Santos');
  assert.equal(formatName('MARIA E JOSÉ DAS DORES'), 'Maria e José das Dores');
});

test('formatName: partícula na primeira posição não é rebaixada', () => {
  assert.equal(formatName('DE ARAUJO'), 'De Araujo');
  assert.equal(formatName('da silva'), 'Da Silva');
});

test('formatName: sufixos e siglas', () => {
  assert.equal(formatName('BIANCA GOMES ZAGO MARKETING LTDA'), 'Bianca Gomes Zago Marketing Ltda');
  assert.equal(formatName('ALFA PRODUCOES EIRELI'), 'Alfa Producoes Eireli');
  assert.equal(formatName('TP STAGE'), 'TP Stage');
  assert.equal(formatName('JBS Filmes'), 'JBS Filmes');
  assert.equal(formatName('MK DJ TV'), 'MK DJ TV');
  assert.equal(formatName('ANA SOUZA LIMA ME'), 'Ana Souza Lima ME');
  assert.equal(formatName('Bianca Gomes EPP'), 'Bianca Gomes EPP');
  assert.equal(formatName('Casa USP Filmes'), 'Casa USP Filmes');
});

test('formatName: nome todo em caixa alta com palavra curta vira Título', () => {
  assert.equal(formatName('ANA SOUZA LIMA'), 'Ana Souza Lima');
  assert.equal(formatName('JOSÉ DA SILVA'), 'José da Silva');
});

test('formatName: não apaga nem altera números e pontuação', () => {
  assert.equal(formatName('TP STAGE / 63.567.676 LETICIA LIMA'), 'TP Stage / 63.567.676 Leticia Lima');
  assert.equal(formatName('Cris Silva 39982285866'), 'Cris Silva 39982285866');
});

test('formatName: entradas vazias e idempotência', () => {
  assert.equal(formatName(null), '');
  assert.equal(formatName(undefined), '');
  assert.equal(formatName(''), '');
  assert.equal(formatName('   '), '');
  assert.equal(formatName('  ana    souza  '), 'Ana Souza');
  for (const x of ['59.393.283 SOFIA RIBEIRO LOPES DE ARAUJO', 'joão DA silva', 'TP STAGE', 'DE ARAUJO', 'BIANCA GOMES ZAGO MARKETING LTDA', 'Ana ME', 'MK DJ TV', 'Maria S.A.']) {
    assert.equal(formatName(formatName(x)), formatName(x), x);
  }
});

test('formatDoc/formatPhone continuam tratando os dois formatos do banco', () => {
  assert.equal(formatDoc('52998224725'), '529.982.247-25');
  assert.equal(formatDoc('529.982.247-25'), '529.982.247-25');
  assert.equal(formatDoc('11222333000181'), '11.222.333/0001-81');
  assert.equal(formatPhone('+5511999999999'), '(11) 99999-9999');
  assert.equal(formatPhone('11999999999'), '(11) 99999-9999');
});

// ───────────────────────── número no nome ─────────────────────────

test('limparNumeroDoNome: prefixo de CNPJ de MEI', () => {
  const r = limparNumeroDoNome('59.393.283 SOFIA RIBEIRO LOPES DE ARAUJO');
  assert.equal(r.limpo, 'SOFIA RIBEIRO LOPES DE ARAUJO');
  assert.equal(r.tipo, 'cnpj_prefixo');
  assert.equal(r.removido, '59.393.283');
  assert.equal(limparNumeroDoNome('59393283 Sofia Ribeiro').limpo, 'Sofia Ribeiro');
});

test('limparNumeroDoNome: CPF no fim, formatado e só dígitos', () => {
  const a = limparNumeroDoNome('Cris Silva 39982285866');
  assert.deepEqual([a.limpo, a.tipo, a.removido], ['Cris Silva', 'cpf_sufixo', '39982285866']);
  const b = limparNumeroDoNome('Cris Silva 399.822.858-66');
  assert.deepEqual([b.limpo, b.tipo, b.removido], ['Cris Silva', 'cpf_sufixo', '399.822.858-66']);
});

test('limparNumeroDoNome: nome só numérico não esvazia; nome normal não muda', () => {
  const a = limparNumeroDoNome('59.393.283');
  assert.deepEqual([a.limpo, a.tipo], ['59.393.283', null]);
  const b = limparNumeroDoNome('39982285866');
  assert.equal(b.limpo, '39982285866');
  const c = limparNumeroDoNome('Ana Souza Lima');
  assert.deepEqual([c.limpo, c.tipo, c.removido], ['Ana Souza Lima', null, '']);
  assert.equal(limparNumeroDoNome('Studio 21 Filmes').limpo, 'Studio 21 Filmes');
});

test('limparNumeroDoNome: só limpa depois de " / " quando o padrão é claro', () => {
  const r = limparNumeroDoNome('TP STAGE / 63.567.676 LETICIA LIMA');
  assert.equal(r.limpo, 'TP STAGE / LETICIA LIMA');
  assert.equal(r.tipo, 'cnpj_apos_barra');
});

test('detectarNumeroNoNome: avisa de número solto sem oferecer limpeza', () => {
  assert.equal(detectarNumeroNoNome('Ana Souza'), null);
  assert.equal(detectarNumeroNoNome('Studio 21'), null);
  const s = detectarNumeroNoNome('Ana 12345678901234 Souza');
  assert.equal(s.tipo, 'numero_solto');
  assert.equal(s.limpavel, false);
  assert.equal(s.limpo, 'Ana 12345678901234 Souza');
  assert.equal(detectarNumeroNoNome('Cris Silva 39982285866').limpavel, true);
});

// ───────────────────────── CPF / CNPJ ─────────────────────────

test('validarCpf: válidos, DV errado, repetidos, tamanho', () => {
  assert.equal(validarCpf(CPF_OK), true);
  assert.equal(validarCpf('529.982.247-25'), true);
  assert.equal(validarCpf(CPF_OK_2), true);
  assert.equal(validarCpf('529.982.247-24'), false);
  assert.equal(validarCpf('111.111.111-11'), false);
  assert.equal(validarCpf('00000000000'), false);
  assert.equal(validarCpf('1234567890'), false);
  assert.equal(validarCpf(''), false);
  assert.equal(validarCpf(null), false);
});

test('validarCnpj: válidos, DV errado, repetidos, tamanho', () => {
  assert.equal(validarCnpj(CNPJ_OK), true);
  assert.equal(validarCnpj('11.222.333/0001-81'), true);
  assert.equal(validarCnpj(CNPJ_OK_2), true);
  assert.equal(validarCnpj('11.222.333/0001-82'), false);
  assert.equal(validarCnpj('00000000000000'), false);
  assert.equal(validarCnpj('1122233300018'), false);
  assert.equal(validarCnpj(CPF_OK), false);
});

test('mascararDocumento: progressiva por modo', () => {
  assert.equal(mascararDocumento('5', 'cpf'), '5');
  assert.equal(mascararDocumento('5299', 'cpf'), '529.9');
  assert.equal(mascararDocumento('529982247', 'cpf'), '529.982.247');
  assert.equal(mascararDocumento('52998224725', 'cpf'), '529.982.247-25');
  assert.equal(mascararDocumento('529982247259999', 'cpf'), '529.982.247-25');
  assert.equal(mascararDocumento('112', 'cnpj'), '11.2');
  assert.equal(mascararDocumento('1122233300018', 'cnpj'), '11.222.333/0001-8');
  assert.equal(mascararDocumento('11222333000181', 'cnpj'), '11.222.333/0001-81');
  assert.equal(mascararDocumento('52998224725', 'auto'), '529.982.247-25');
  assert.equal(mascararDocumento('112223330001', 'auto'), '11.222.333/0001');
  assert.equal(mascararDocumento('abc', 'auto'), '');
  assert.equal(mascararDocumento(null), '');
});

test('documento: hífen invisível é removido e tipo vem pelos dígitos', () => {
  const sujo = `33.712.123/0001${HIFEN_INVISIVEL}-04`;
  assert.equal(soDigitos(sujo), '33712123000104');
  assert.equal(limparInvisiveis(sujo), '33.712.123/0001-04');
  assert.equal(mascararDocumento(sujo, 'cnpj'), '33.712.123/0001-04');
  assert.equal(tipoDoDocumento('529.982.247-25'), 'cpf');
  assert.equal(tipoDoDocumento('11222333000181'), 'cnpj');
  assert.equal(tipoDoDocumento('123'), null);
});

// ───────────────────────── telefone ─────────────────────────

test('telefoneParaE164: formatos reais do cadastro', () => {
  assert.equal(telefoneParaE164('11 91487-8711'), '+5511914878711');
  assert.equal(telefoneParaE164('11989497959'), '+5511989497959');
  assert.equal(telefoneParaE164('+55 11 98619-9001'), '+5511986199001');
  assert.equal(telefoneParaE164('(11)916853690'), '+5511916853690');
  assert.equal(telefoneParaE164('(11) 9 93921217'), '+5511993921217');
  assert.equal(telefoneParaE164('(17)99624-0906'), '+5517996240906');
  assert.equal(telefoneParaE164('+5511999999999'), '+5511999999999');
  assert.equal(telefoneParaE164(' +55 (11) 99999-9999 '), '+5511999999999');
  assert.equal(telefoneParaE164('(11) 3333-4444'), '+551133334444');
  assert.equal(telefoneParaE164('011 99999-9999'), '+5511999999999');
});

test('telefoneParaE164: 11 dígitos começando com 55 é DDD 55 (RS), não código do país', () => {
  assert.equal(telefoneParaE164('(55) 99999-1234'), '+5555999991234');
  assert.equal(telefoneParaE164('55999991234'), '+5555999991234');
  assert.equal(telefoneParaE164('+55 55 99999-1234'), '+5555999991234');
});

test('telefoneParaE164: o que não dá para inferir fica como veio (null)', () => {
  assert.equal(telefoneParaE164('99624-0906'), null);      // sem DDD
  assert.equal(telefoneParaE164('996240906'), null);       // 9 dígitos
  assert.equal(telefoneParaE164('+1 305 555 0100'), null); // internacional
  assert.equal(telefoneParaE164('+351 912 345 678'), null);
  assert.equal(telefoneParaE164('1 2345'), null);
  assert.equal(telefoneParaE164('0800 123 4567'), null);   // DDD 80 não existe
  assert.equal(telefoneParaE164(''), null);
  assert.equal(telefoneParaE164(null), null);
});

test('telefoneParaGravar: E.164 quando possível, senão o texto aparado', () => {
  assert.equal(telefoneParaGravar(' (11) 99999-9999 '), '+5511999999999');
  assert.equal(telefoneParaGravar(' 99624-0906 '), '99624-0906');
  assert.equal(telefoneParaGravar('   '), null);
});

test('telefoneValido: DDD existente, 10 ou 11 dígitos, celular começa com 9', () => {
  assert.equal(telefoneValido('(11) 99999-9999'), true);
  assert.equal(telefoneValido('(11) 3333-4444'), true);
  assert.equal(telefoneValido('+55 11 98619-9001'), true);
  assert.equal(telefoneValido('(55) 99999-1234'), true);
  assert.equal(telefoneValido('(10) 99999-9999'), false);  // DDD 10 não existe
  assert.equal(telefoneValido('(11) 89999-9999'), false);  // 11 dígitos sem 9
  assert.equal(telefoneValido('(11) 9999-999'), false);
  assert.equal(telefoneValido(''), false);
  assert.equal(avisoDoTelefone(''), null);
  assert.equal(avisoDoTelefone('(11) 99999-9999'), null);
  assert.match(avisoDoTelefone('(10) 99999-9999'), /DDD/);
});

test('mascararTelefone: progressiva e aceita colar +55 / 0xx', () => {
  assert.equal(mascararTelefone(''), '');
  assert.equal(mascararTelefone('1'), '(1');
  assert.equal(mascararTelefone('119'), '(11) 9');
  assert.equal(mascararTelefone('1199999'), '(11) 99999');
  assert.equal(mascararTelefone('119999999'), '(11) 99999-99');
  assert.equal(mascararTelefone('11999999999'), '(11) 99999-9999');
  assert.equal(mascararTelefone('1133334444'), '(11) 3333-4444');
  assert.equal(mascararTelefone('+55 (11) 99999-9999'), '(11) 99999-9999');
  assert.equal(mascararTelefone('5511999999999'), '(11) 99999-9999');
  assert.equal(mascararTelefone('011 99999-9999'), '(11) 99999-9999');
  assert.equal(mascararTelefone('(55) 99999-1234'), '(55) 99999-1234');
  assert.equal(mascararTelefone('119999999999999'), '(11) 99999-9999');
});

test('linkDoWhatsApp: E.164, formatos antigos e DDD 55 (não é o código do país)', () => {
  assert.equal(linkDoWhatsApp('+5511999999999'), 'https://wa.me/5511999999999');
  assert.equal(linkDoWhatsApp('(11) 99999-9999'), 'https://wa.me/5511999999999');
  assert.equal(linkDoWhatsApp('11 3333-4444'), 'https://wa.me/551133334444');
  assert.equal(linkDoWhatsApp('+5555999991234'), 'https://wa.me/5555999991234');   // E.164 de DDD 55 (13 dígitos)
  assert.equal(linkDoWhatsApp('(55) 99999-1234'), 'https://wa.me/5555999991234');  // DDD 55, 11 dígitos: acrescenta o país
  assert.equal(linkDoWhatsApp('55999991234'), 'https://wa.me/5555999991234');
  assert.equal(linkDoWhatsApp('+351 912 345 678'), 'https://wa.me/351912345678');   // internacional: como está
  assert.equal(linkDoWhatsApp('011 99999-9999'), 'https://wa.me/5511999999999');
  assert.equal(linkDoWhatsApp(''), null);
  assert.equal(linkDoWhatsApp(null), null);
});

// ───────────────────────── e-mail ─────────────────────────

test('emailValido / normalizarEmail', () => {
  assert.equal(emailValido('ana@gmail.com'), true);
  assert.equal(emailValido(' ana@meetfilms.com.br '), true);
  assert.equal(emailValido('ana@gmail'), false);
  assert.equal(emailValido('ana@@gmail.com'), false);
  assert.equal(emailValido('ana gmail.com'), false);
  assert.equal(emailValido(''), false);
  assert.equal(normalizarEmail('  Ana.Souza@GMAIL.com '), 'ana.souza@gmail.com');
  assert.equal(normalizarEmail('ana @gmail.com'), 'ana@gmail.com');
});

test('sugerirDominio: erros conhecidos e distância pequena', () => {
  assert.equal(sugerirDominio('ana@gmai.com'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@gmail.clm'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@gmial.com'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@gmail.con'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@gmail.com.br'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@hotmal.com'), 'ana@hotmail.com');
  assert.equal(sugerirDominio('ana@outlok.com'), 'ana@outlook.com');
  assert.equal(sugerirDominio('Ana@Gmai.com'), 'ana@gmail.com');
  assert.equal(sugerirDominio('ana@gmaill.com'), 'ana@gmail.com');   // distância 1
});

test('sugerirDominio: domínio bom ou próprio nunca recebe sugestão', () => {
  assert.equal(sugerirDominio('ana@gmail.com'), null);
  assert.equal(sugerirDominio('ana@hotmail.com'), null);
  assert.equal(sugerirDominio('ana@yahoo.com.br'), null);
  assert.equal(sugerirDominio('ana@meetfilms.com.br'), null);
  assert.equal(sugerirDominio('ana@tpstage.com'), null);
  assert.equal(sugerirDominio('ana@produtoralumos.com.br'), null);
  assert.equal(sugerirDominio('ana@hotmail.com.br'), null);
  assert.equal(sugerirDominio('ana@mac.com'), null);
  assert.equal(sugerirDominio('semarroba'), null);
  assert.equal(sugerirDominio(''), null);
});

// ───────────────────────── PIX e pagamento ─────────────────────────

test('validarChavePix: cada tipo (null = ok; texto = aviso)', () => {
  assert.equal(validarChavePix('cpf', CPF_OK), null);
  assert.match(validarChavePix('cpf', '529.982.247-24'), /CPF/);
  assert.equal(validarChavePix('cnpj', CNPJ_OK), null);
  assert.match(validarChavePix('cnpj', '11.222.333/0001-82'), /CNPJ/);
  assert.equal(validarChavePix('email', 'ana@gmail.com'), null);
  assert.match(validarChavePix('email', 'ana@gmail'), /e-mail/i);
  assert.equal(validarChavePix('celular', '(11) 99999-9999'), null);
  assert.match(validarChavePix('celular', '(10) 99999-9999'), /DDD/);
  assert.match(validarChavePix('celular', '(11) 3333-4444'), /celular/i);
  assert.equal(validarChavePix('aleatoria', '123e4567-e89b-12d3-a456-426614174000'), null);
  assert.match(validarChavePix('aleatoria', '123e4567'), /8-4-4-4-12/);
  assert.equal(validarChavePix('nenhuma', 'qualquer'), null);
  assert.equal(validarChavePix('cpf', ''), null);
  assert.equal(validarChavePix('', 'texto'), null);
});

test('mascararChavePix por tipo', () => {
  assert.equal(mascararChavePix('cpf', CPF_OK), '529.982.247-25');
  assert.equal(mascararChavePix('cnpj', CNPJ_OK), '11.222.333/0001-81');
  assert.equal(mascararChavePix('celular', '11999999999'), '(11) 99999-9999');
  assert.equal(mascararChavePix('email', ' Ana@Gmail.com '), 'ana@gmail.com');
  assert.equal(mascararChavePix('aleatoria', ' 123E4567-E89B-12D3-A456-426614174000 '), '123e4567-e89b-12d3-a456-426614174000');
});

const base = { ...PAGAMENTO_VAZIO, banco: 'Nubank', bancoCodigo: '260', agencia: '0001', conta: '12345-6' };

test('montarPaymentInfo: formato padronizado, uma informação por linha', () => {
  const t = montarPaymentInfo({ ...base, tipoChave: 'cpf', chave: CPF_OK_2, titular: 'outro', titularNome: 'Ana Souza Lima', titularDocumento: CPF_OK_2 });
  assert.equal(t, [
    'PIX (CPF): 123.456.789-09',
    'Banco: Nubank (260)',
    'Agência: 0001',
    'Conta: 12345-6',
    'Titular: Ana Souza Lima — CPF 123.456.789-09',
  ].join('\n'));
});

test('montarPaymentInfo: titular igual ao cadastro, sem PIX e linhas vazias omitidas', () => {
  assert.equal(
    montarPaymentInfo({ ...PAGAMENTO_VAZIO, tipoChave: 'celular', chave: '11999999999' }),
    'PIX (Celular): (11) 99999-9999\nTitular: o próprio (mesmo CPF/CNPJ do cadastro)',
  );
  assert.equal(
    montarPaymentInfo({ ...base, tipoChave: 'nenhuma', chave: 'ignorada' }),
    'Banco: Nubank (260)\nAgência: 0001\nConta: 12345-6\nTitular: o próprio (mesmo CPF/CNPJ do cadastro)',
  );
  assert.equal(montarPaymentInfo(PAGAMENTO_VAZIO), '');
  assert.equal(montarPaymentInfo({ ...PAGAMENTO_VAZIO, banco: 'Banco Fictício S.A.' }), 'Banco: Banco Fictício S.A.\nTitular: o próprio (mesmo CPF/CNPJ do cadastro)');
  assert.equal(montarPaymentInfo({ ...PAGAMENTO_VAZIO, agencia: ' 00 01 ab', conta: '1x-3' }), 'Agência: 0001\nConta: 1X-3\nTitular: o próprio (mesmo CPF/CNPJ do cadastro)');
});

test('montarPaymentInfo: titular de outra empresa usa CNPJ no rótulo', () => {
  const t = montarPaymentInfo({ ...PAGAMENTO_VAZIO, tipoChave: 'email', chave: 'Pagamentos@Alfa.com.br', titular: 'outro', titularNome: 'Alfa Produções Ltda', titularDocumento: CNPJ_OK });
  assert.equal(t, 'PIX (E-mail): pagamentos@alfa.com.br\nTitular: Alfa Produções Ltda — CNPJ 11.222.333/0001-81');
});

test('lerPaymentInfo: round-trip para cada tipo de chave e de titular', () => {
  const chaves = [
    ['cpf', CPF_OK], ['cnpj', CNPJ_OK], ['email', 'ana@gmail.com'], ['celular', '11999999999'],
    ['aleatoria', '123e4567-e89b-12d3-a456-426614174000'],
  ];
  for (const [tipoChave, chave] of chaves) {
    for (const titular of [
      { titular: 'eu', titularNome: '', titularDocumento: '' },
      { titular: 'outro', titularNome: 'Beta Filmes Ltda', titularDocumento: CNPJ_OK_2 },
      { titular: 'outro', titularNome: 'Carlos Souza', titularDocumento: CPF_OK },
      { titular: 'outro', titularNome: 'Só Nome', titularDocumento: '' },
      { titular: 'outro', titularNome: '', titularDocumento: CPF_OK },
    ]) {
      const dados = { ...base, tipoChave, chave, ...titular };
      const texto = montarPaymentInfo(dados);
      const lido = lerPaymentInfo(texto);
      assert.ok(lido, `não leu: ${texto}`);
      assert.equal(montarPaymentInfo(lido), texto, `round-trip falhou: ${texto}`);
      assert.equal(lido.tipoChave, tipoChave);
      assert.equal(lido.banco, 'Nubank');
      assert.equal(lido.bancoCodigo, '260');
      assert.equal(lido.agencia, '0001');
      assert.equal(lido.conta, '12345-6');
      assert.equal(lido.titular, titular.titular);
      assert.equal(lido.titularNome, titular.titularNome);
      assert.equal(soDigitos(lido.titularDocumento), soDigitos(titular.titularDocumento));
    }
  }
  const semPix = lerPaymentInfo(montarPaymentInfo(base));
  assert.equal(semPix.tipoChave, '');
  assert.equal(semPix.chave, '');
});

test('lerPaymentInfo: texto livre (cadastros antigos) devolve null e nunca é convertido', () => {
  assert.equal(lerPaymentInfo('Pode pagar'), null);
  assert.equal(lerPaymentInfo('Chave PIX Celular: (11) 99999-9999 (Banco Nubank)'), null);
  assert.equal(lerPaymentInfo('PIX (CPF): 123.456.789-09\nobserva qualquer coisa'), null);
  assert.equal(lerPaymentInfo('Banco: Nubank\nBanco: Itaú'), null);
  assert.equal(lerPaymentInfo(''), null);
  assert.equal(lerPaymentInfo(null), null);
  assert.equal(lerPaymentInfo('PIX (Outro): 123'), null);
});

test('bancos: lista, busca e normalização de nome', () => {
  assert.equal(BANCOS.length, 17);
  assert.equal(acharBanco('Itau').codigo, '341');
  assert.equal(acharBanco('itaú').nome, 'Itaú');
  assert.equal(acharBanco('260').nome, 'Nubank');
  assert.equal(acharBanco('Banco Fictício'), null);
  assert.ok(filtrarBancos('nu').some(b => b.nome === 'Nubank'));
  assert.equal(filtrarBancos('').length, 17);
  assert.equal(filtrarBancos('zzzz').length, 0);
});

// ───────────────────────── atuação e avisos ─────────────────────────

test('avaliarNome: número no nome oferece "Tirar do nome" e "Usar como CPF"', () => {
  const [a] = avaliarNome({ nome: '59.393.283 Sofia Ribeiro', atuacao: 'mei' });
  assert.equal(a.id, 'numero');
  assert.equal(a.corrigir.nome, 'Sofia Ribeiro');
  assert.equal(a.usarComoCpf, undefined);
  const [b] = avaliarNome({ nome: `Cris Silva ${CPF_OK}`, atuacao: 'pf', documento: '' });
  assert.equal(b.corrigir.nome, 'Cris Silva');
  assert.equal(b.usarComoCpf.documento, CPF_OK);
  const [c] = avaliarNome({ nome: `Cris Silva ${CPF_OK}`, atuacao: 'pf', documento: CPF_OK });
  assert.equal(c.usarComoCpf, undefined);
  const [d] = avaliarNome({ nome: 'Ana 12345678901234 Souza', atuacao: 'pf' });
  assert.equal(d.id, 'numero');
  assert.equal(d.corrigir, undefined);
});

test('avaliarNome: caixa, uma palavra e sufixo de empresa', () => {
  const caixa = avaliarNome({ nome: 'JOÃO DA SILVA', atuacao: 'pf' }).find(x => x.id === 'caixa');
  assert.equal(caixa.corrigir.nome, 'João da Silva');
  assert.ok(avaliarNome({ nome: 'joão da silva', atuacao: 'pf' }).some(x => x.id === 'caixa'));
  assert.equal(avaliarNome({ nome: 'João da Silva', atuacao: 'pf' }).length, 0);
  assert.equal(avaliarNome({ nome: 'TP', atuacao: 'empresa' }).length, 0);
  assert.ok(avaliarNome({ nome: 'Carlos', atuacao: 'pf' }).some(x => x.id === 'uma_palavra'));
  assert.ok(avaliarNome({ nome: 'Carlos', atuacao: 'mei' }).some(x => x.id === 'uma_palavra'));
  assert.ok(!avaliarNome({ nome: 'Alfa', atuacao: 'empresa' }).some(x => x.id === 'uma_palavra'));
  assert.ok(!avaliarNome({ nome: 'Carlos', atuacao: null }).some(x => x.id === 'uma_palavra'));
  const suf = avaliarNome({ nome: 'Carlos Souza Ltda', atuacao: 'pf' }).find(x => x.id === 'sufixo_empresa');
  assert.equal(suf.trocarAtuacao, 'empresa');
  assert.ok(!avaliarNome({ nome: 'Carlos Souza Ltda', atuacao: 'empresa' }).some(x => x.id === 'sufixo_empresa'));
  assert.deepEqual(avaliarNome({ nome: '', atuacao: 'pf' }), []);
});

test('avaliarDocumento: DV errado e documento que não combina com a opção', () => {
  assert.deepEqual(avaliarDocumento({ documento: '123', atuacao: 'pf' }), []);
  assert.deepEqual(avaliarDocumento({ documento: CPF_OK, atuacao: 'pf' }), []);
  assert.deepEqual(avaliarDocumento({ documento: CNPJ_OK, atuacao: 'mei' }), []);
  assert.equal(avaliarDocumento({ documento: '52998224724', atuacao: 'pf' })[0].id, 'dv');
  assert.equal(avaliarDocumento({ documento: '11222333000182', atuacao: 'empresa' })[0].id, 'dv');
  const cpfEmMei = avaliarDocumento({ documento: CPF_OK, atuacao: 'mei' });
  assert.equal(cpfEmMei[0].id, 'combina');
  assert.equal(cpfEmMei[0].trocarAtuacao, 'pf');
  const cnpjEmPf = avaliarDocumento({ documento: CNPJ_OK, atuacao: 'pf', nome: 'Ana Souza' });
  assert.equal(cnpjEmPf[0].trocarAtuacao, 'mei');
  assert.equal(avaliarDocumento({ documento: CNPJ_OK, atuacao: 'pf', nome: 'Alfa Ltda' })[0].trocarAtuacao, 'empresa');
  assert.deepEqual(avaliarDocumento({ documento: CPF_OK, atuacao: null }), []);
});

test('normalizarParaGravar: documento só dígitos, telefone E.164, e-mail minúsculo', () => {
  const r = normalizarParaGravar({ nome: '  Ana   Souza ', documento: '529.982.247-25', telefone: '(11) 99999-9999', email: ' Ana@Gmail.com ', cidade: ' São Paulo,  SP ' });
  assert.deepEqual(r, { nome: 'Ana Souza', cnpj: '52998224725', telefone: '+5511999999999', email: 'ana@gmail.com', cidade: 'São Paulo, SP' });
  const v = normalizarParaGravar({ nome: 'Ana', documento: '', telefone: '', email: '', cidade: '' });
  assert.deepEqual(v, { nome: 'Ana', cnpj: null, telefone: null, email: null, cidade: null });
});

// ───────────────────────── consultas externas ─────────────────────────

function fetchFalso(resposta) {
  const f = async (url, init) => { f.chamadas.push({ url, init }); return resposta(url, init); };
  f.chamadas = [];
  return f;
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json });

const RESPOSTA_MEI = {
  razao_social: '59393283 SOFIA RIBEIRO LOPES DE ARAUJO', nome_fantasia: '', opcao_pelo_mei: true,
  descricao_situacao_cadastral: 'ATIVA', municipio: 'SÃO PAULO', uf: 'SP', cep: '01310100',
  descricao_tipo_de_logradouro: 'AVENIDA', logradouro: 'PAULISTA', numero: '1000', bairro: 'BELA VISTA',
};
const RESPOSTA_EMPRESA = {
  razao_social: 'ALFA PRODUCOES AUDIOVISUAIS LTDA', nome_fantasia: 'ESTUDIO ALFA', opcao_pelo_mei: false,
  descricao_situacao_cadastral: 'BAIXADA', municipio: 'RIO DE JANEIRO', uf: 'rj', cep: '20000-000',
};

test('consultarCnpj: CPF e CNPJ de DV inválido NÃO chamam fetch', async () => {
  limparCacheDeConsultas();
  const f = fetchFalso(() => ok(RESPOSTA_MEI));
  assert.equal(await consultarCnpj(CPF_OK, { fetch: f }), null);
  assert.equal(await consultarCnpj('529.982.247-25', { fetch: f }), null);
  assert.equal(await consultarCnpj('11.222.333/0001-82', { fetch: f }), null);
  assert.equal(await consultarCnpj('1122233300018', { fetch: f }), null);
  assert.equal(await consultarCnpj('', { fetch: f }), null);
  assert.equal(await consultarCnpj(null, { fetch: f }), null);
  assert.equal(await consultarCnpj('00000000000000', { fetch: f }), null);
  assert.equal(f.chamadas.length, 0);
});

test('consultarCnpj: consulta só o CNPJ (URL com 14 dígitos) e usa o cache', async () => {
  limparCacheDeConsultas();
  const f = fetchFalso(() => ok(RESPOSTA_MEI));
  const a = await consultarCnpj('11.222.333/0001-81', { fetch: f });
  const b = await consultarCnpj(CNPJ_OK, { fetch: f });
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0].url, `https://brasilapi.com.br/api/cnpj/v1/${CNPJ_OK}`);
  assert.equal(a, b);
  assert.equal(a.razaoSocial, '59393283 SOFIA RIBEIRO LOPES DE ARAUJO');
});

test('consultarCnpj: falha de rede, 404, 429, JSON estranho e timeout viram null sem lançar', async () => {
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => { throw new Error('rede'); }) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => ({ ok: false, status: 404, json: async () => ({}) })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => ({ ok: false, status: 429, json: async () => ({}) })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => ({ ok: true, json: async () => { throw new SyntaxError('json'); } })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => ok('texto')) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: fetchFalso(() => ok({})) }), null);
  limparCacheDeConsultas();
  // timeout: o fetch nunca responde (e ignora o sinal de cancelamento)
  const inicio = Date.now();
  const lento = fetchFalso(() => new Promise(() => {}));
  assert.equal(await consultarCnpj(CNPJ_OK, { fetch: lento, timeoutMs: 30 }), null);
  assert.ok(Date.now() - inicio < 2000);
  limparCacheDeConsultas();
});

test('mapearCnpj: MEI sem prefixo numérico; campos ausentes tolerados', () => {
  const m = mapearCnpj(RESPOSTA_MEI, CNPJ_OK);
  assert.equal(m.mei, true);
  assert.equal(m.cidade, 'São Paulo, SP');
  assert.equal(m.situacaoAtiva, true);
  assert.equal(m.cep, '01310100');
  assert.equal(m.endereco, 'AVENIDA PAULISTA, 1000 – BELA VISTA');
  assert.equal(nomeSugeridoDaReceita(m, 'mei'), 'Sofia Ribeiro Lopes de Araujo');
  assert.equal(nomeSugeridoDaReceita(m, null), 'Sofia Ribeiro Lopes de Araujo');

  const e = mapearCnpj(RESPOSTA_EMPRESA, CNPJ_OK_2);
  assert.equal(e.mei, false);
  assert.equal(e.situacaoAtiva, false);
  assert.equal(e.situacao, 'BAIXADA');
  assert.equal(e.cidade, 'Rio de Janeiro, RJ');
  assert.equal(nomeSugeridoDaReceita(e, 'empresa'), 'Estudio Alfa');
  assert.equal(nomeSugeridoDaReceita({ ...e, nomeFantasia: '' }, 'empresa'), 'Alfa Producoes Audiovisuais Ltda');

  const minimo = mapearCnpj({ razao_social: 'BETA FILMES LTDA' });
  assert.equal(minimo.cidade, null);
  assert.equal(minimo.cep, '');
  assert.equal(minimo.endereco, '');
  assert.equal(minimo.situacaoAtiva, true);
  assert.equal(nomeSugeridoDaReceita(minimo, null), 'Beta Filmes Ltda');
  assert.equal(mapearCnpj(null), null);
  assert.equal(mapearCnpj([]), null);
  assert.equal(mapearCnpj({ razao_social: null, nome_fantasia: null }), null);
  assert.equal(mapearCnpj({ razao_social: 123 }).razaoSocial, '123');
});

test('nomeSugeridoDaReceita: MEI escolhido como Empresa sugere o nome fantasia', () => {
  const m = mapearCnpj({ ...RESPOSTA_MEI, nome_fantasia: 'SOFIA FILMES' });
  assert.equal(nomeSugeridoDaReceita(m, 'empresa'), 'Sofia Filmes');
  assert.equal(nomeSugeridoDaReceita(m, 'mei'), 'Sofia Ribeiro Lopes de Araujo');
});

test('consultarCep: preenche cidade, ignora CEP inexistente e falhas', async () => {
  limparCacheDeConsultas();
  const f = fetchFalso(() => ok({ cep: '01310-100', logradouro: 'Avenida Paulista', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' }));
  const r = await consultarCep('01310-100', { fetch: f });
  assert.equal(r.cidade, 'São Paulo, SP');
  assert.equal(f.chamadas[0].url, 'https://viacep.com.br/ws/01310100/json/');
  await consultarCep('01310100', { fetch: f });
  assert.equal(f.chamadas.length, 1);

  limparCacheDeConsultas();
  assert.equal(await consultarCep('99999-999', { fetch: fetchFalso(() => ok({ erro: true })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCep('99999999', { fetch: fetchFalso(() => ok({ erro: 'true' })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCep('01310100', { fetch: fetchFalso(() => { throw new Error('rede'); }) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCep('01310100', { fetch: fetchFalso(() => ({ ok: false, status: 500, json: async () => ({}) })) }), null);
  limparCacheDeConsultas();
  assert.equal(await consultarCep('01310100', { fetch: fetchFalso(() => new Promise(() => {})), timeoutMs: 30 }), null);
  limparCacheDeConsultas();
  const f2 = fetchFalso(() => ok({}));
  assert.equal(await consultarCep('123', { fetch: f2 }), null);
  assert.equal(await consultarCep('', { fetch: f2 }), null);
  assert.equal(f2.chamadas.length, 0);
  assert.equal(mapearCep({ localidade: '', uf: 'SP' }), null);
  limparCacheDeConsultas();
});

test('montarCidade: "Município, UF"', () => {
  assert.equal(montarCidade('SÃO PAULO', 'sp'), 'São Paulo, SP');
  assert.equal(montarCidade('RIO DE JANEIRO', 'RJ'), 'Rio de Janeiro, RJ');
  assert.equal(montarCidade('Curitiba', ''), 'Curitiba');
  assert.equal(montarCidade('', 'SP'), null);
  assert.equal(montarCidade(null, null), null);
});

// ───────────────────────── ajustes pós-revisão do preview ─────────────────────────
test('nome da Receita passa pela mesma limpeza do detector: prefixo do MEI (com ou sem pontos) e CPF no fim', () => {
  const base = { cnpj: CNPJ_OK, nomeFantasia: '', mei: true, situacao: 'ATIVA', situacaoAtiva: true };
  assert.equal(nomeSugeridoDaReceita({ ...base, razaoSocial: '59.393.283 SOFIA RIBEIRO LOPES DE ARAUJO' }, 'mei'), 'Sofia Ribeiro Lopes de Araujo');
  assert.equal(nomeSugeridoDaReceita({ ...base, razaoSocial: '59393283 SOFIA RIBEIRO LOPES DE ARAUJO' }, null), 'Sofia Ribeiro Lopes de Araujo');
  assert.equal(nomeSugeridoDaReceita({ ...base, razaoSocial: '59.393.283 SOFIA RIBEIRO 52998224725' }, 'mei'), 'Sofia Ribeiro');
  assert.equal(nomeLimpoEFormatado('59.393.283 SOFIA OLIVEIRA'), 'Sofia Oliveira');
  // Prefixo pontuado também identifica MEI (sem opcao_pelo_mei) e vai para o nome sem o número.
  const m = mapearCnpj({ razao_social: '59.393.283 SOFIA OLIVEIRA', descricao_situacao_cadastral: 'ATIVA' }, CNPJ_OK);
  assert.equal(m.mei, true);
  assert.equal(nomeSugeridoDaReceita(m, null), 'Sofia Oliveira');
  // Empresa não perde número que faz parte do nome.
  assert.equal(nomeLimpoEFormatado('2 IRMAOS FILMES LTDA'), '2 Irmaos Filmes Ltda');
});

test('"Tirar do nome" já devolve o nome em Título quando estava todo em maiúsculas/minúsculas', () => {
  const a = avaliarNome({ nome: '59.393.283 SOFIA OLIVEIRA', atuacao: null, documento: '' });
  assert.equal(a.find(x => x.id === 'numero').corrigir.nome, 'Sofia Oliveira');
  const b = avaliarNome({ nome: 'cris silva 39982285866', atuacao: null, documento: '' });
  assert.equal(b.find(x => x.id === 'numero').corrigir.nome, 'Cris Silva');
  // Caixa mista fica como a pessoa digitou.
  const c = avaliarNome({ nome: '59.393.283 Sofia McDonald', atuacao: null, documento: '' });
  assert.equal(c.find(x => x.id === 'numero').corrigir.nome, 'Sofia McDonald');
  assert.equal(ajustarCaixaDoNome('SOFIA OLIVEIRA'), 'Sofia Oliveira');
  assert.equal(ajustarCaixaDoNome('Sofia McDonald'), 'Sofia McDonald');
});

test('lista de bancos: "Ita" acha o Itaú, com ou sem acento e pelo código', () => {
  assert.deepEqual(filtrarBancos('Ita').map(b => b.nome), ['Itaú']);
  assert.deepEqual(filtrarBancos('itau').map(b => b.nome), ['Itaú']);
  assert.deepEqual(filtrarBancos('341').map(b => b.nome), ['Itaú']);
});

test('sugerirDominio cobre os erros comuns da tela "Esqueci minha senha" e deixa domínio próprio em paz', () => {
  for (const [errado, certo] of [
    ['teste@gmial.com', 'teste@gmail.com'],
    ['teste@gamil.com', 'teste@gmail.com'],
    ['teste@gmail.con', 'teste@gmail.com'],
    ['teste@hotmail.con', 'teste@hotmail.com'],
    ['teste@outlook.con', 'teste@outlook.com'],
  ]) assert.equal(sugerirDominio(errado), certo, errado);
  assert.equal(sugerirDominio('teste@gmail.com'), null);
  assert.equal(sugerirDominio('ana@meetfilms.com.br'), null);
});

// ───────────────────────── Pessoa × Empresa ─────────────────────────

const HOJE = '2026-12-17';
const PESSOA = { ...CADASTRO_VAZIO, tipo: 'profissional', nome: 'Ana Souza Lima', cpf: '529.982.247-25', rg: '12.345.678-9', dataNascimento: '1990-03-05', email: 'ana@exemplo.com' };
const EMPRESA = { ...CADASTRO_VAZIO, tipo: 'empresa', nome: 'Estúdio Alfa', cnpj: '11.222.333/0001-81', razaoSocial: 'ALFA PRODUCOES LTDA', contatoNome: 'Bia Lima', email: 'contato@alfa.exemplo.com' };

test('link direto: ?tipo=pessoa|profissional|empresa pré-seleciona; o resto não escolhe nada', () => {
  assert.equal(tipoDaUrl('pessoa'), 'profissional');
  assert.equal(tipoDaUrl('Profissional'), 'profissional');
  assert.equal(tipoDaUrl('empresa'), 'empresa');
  for (const v of [null, undefined, '', 'mei', 'x']) assert.equal(tipoDaUrl(v), null);
});

test('Pessoa: cadastro completo não tem erro, e cada obrigatório vazio bloqueia no próprio campo', () => {
  assert.deepEqual(errosDoCadastro(PESSOA, HOJE), {});
  for (const campo of ['nome', 'cpf', 'rg', 'dataNascimento', 'email']) {
    const erros = errosDoCadastro({ ...PESSOA, [campo]: '  ' }, HOJE);
    assert.deepEqual(Object.keys(erros), [campo]);
    assert.ok(erros[campo].length > 5, campo);
  }
});

test('Pessoa: CPF é conferido pelos dígitos verificadores, e CNPJ no campo de CPF não passa', () => {
  assert.equal(erroDoCpf(CPF_OK), null);
  assert.match(erroDoCpf('529.982.247-26'), /inválido/i);
  assert.match(erroDoCpf('111.111.111-11'), /inválido/i);
  assert.match(erroDoCpf('5299822472'), /inválido/i);
  assert.match(erroDoCpf(CNPJ_OK), /CNPJ/);
});

test('Pessoa: data de nascimento precisa existir e não pode ser futura', () => {
  assert.equal(erroDaDataDeNascimento('1990-03-05', HOJE), null);
  assert.equal(erroDaDataDeNascimento(HOJE, HOJE), null);
  assert.match(erroDaDataDeNascimento('2026-12-18', HOJE), /futuro/);
  for (const v of ['1990-02-30', '0090-01-01', '05/03/1990', 'abc']) assert.match(erroDaDataDeNascimento(v, HOJE), /inválida/i, v);
});

test('Pessoa: CNPJ só é exigido (e conferido) para quem recebe por PJ; razão social é opcional', () => {
  assert.deepEqual(errosDoCadastro({ ...PESSOA, cnpj: '123' }, HOJE), {});
  assert.deepEqual(Object.keys(errosDoCadastro({ ...PESSOA, recebePorEmpresa: true }, HOJE)), ['cnpj']);
  assert.deepEqual(Object.keys(errosDoCadastro({ ...PESSOA, recebePorEmpresa: true, cnpj: '11222333000180' }, HOJE)), ['cnpj']);
  assert.deepEqual(errosDoCadastro({ ...PESSOA, recebePorEmpresa: true, cnpj: CNPJ_OK }, HOJE), {});
});

test('Empresa: CNPJ, razão social, nome, contato e e-mail bloqueiam; CPF, RG e nascimento não', () => {
  assert.deepEqual(errosDoCadastro(EMPRESA, HOJE), {});
  for (const campo of ['cnpj', 'razaoSocial', 'nome', 'contatoNome', 'email']) {
    assert.deepEqual(Object.keys(errosDoCadastro({ ...EMPRESA, [campo]: '' }, HOJE)), [campo]);
  }
  assert.deepEqual(Object.keys(errosDoCadastro({ ...EMPRESA, cnpj: CPF_OK }, HOJE)), ['cnpj']);
});

test('o foco vai para o primeiro campo com erro na ordem da tela', () => {
  assert.equal(primeiroCampoComErro(errosDoCadastro({ ...PESSOA, rg: '', nome: '' }, HOJE), 'profissional'), 'nome');
  assert.equal(primeiroCampoComErro(errosDoCadastro({ ...EMPRESA, nome: '', cnpj: '' }, HOJE), 'empresa'), 'cnpj');
  assert.equal(primeiroCampoComErro({}, 'empresa'), null);
});

test('colunas gravadas: pessoa sem PJ não leva CNPJ nem razão social; empresa não leva CPF, RG nem nascimento', () => {
  const sobras = { cnpj: CNPJ_OK, razaoSocial: 'Sobra Ltda', contatoNome: 'Sobra' };
  const pessoa = colunasDoCadastro({ ...PESSOA, ...sobras });
  assert.deepEqual(
    [pessoa.tipo, pessoa.cpf, pessoa.rg, pessoa.data_nascimento, pessoa.cnpj, pessoa.razao_social, pessoa.contato_nome],
    ['profissional', '52998224725', '12.345.678-9', '1990-03-05', null, null, null],
  );
  const pj = colunasDoCadastro({ ...PESSOA, ...sobras, recebePorEmpresa: true });
  assert.deepEqual([pj.cnpj, pj.razao_social, pj.nome], [CNPJ_OK, 'Sobra Ltda', 'Ana Souza Lima']);
  const emp = colunasDoCadastro({ ...EMPRESA, cpf: CPF_OK, rg: '1', dataNascimento: '1990-01-01' });
  assert.deepEqual(
    [emp.tipo, emp.cpf, emp.rg, emp.data_nascimento, emp.cnpj, emp.razao_social, emp.contato_nome],
    ['empresa', null, null, null, CNPJ_OK, 'ALFA PRODUCOES LTDA', 'Bia Lima'],
  );
});

test('Receita: na pessoa só preenche a razão social, nunca o nome nem a cidade', () => {
  const dados = { cnpj: CNPJ_OK, razaoSocial: '59.393.283 SOFIA RIBEIRO', nomeFantasia: 'SOFIA FILMES', mei: true, cidade: 'São Paulo, SP' };
  const atual = { tipo: 'profissional', nome: '', razaoSocial: '', cidade: '' };
  assert.deepEqual(patchDaReceita(atual, dados), { razaoSocial: '59.393.283 SOFIA RIBEIRO' });
  assert.deepEqual(patchDaReceita({ ...atual, nome: 'Ana Souza' }, dados, { trocar: true }), { razaoSocial: '59.393.283 SOFIA RIBEIRO' });
  // razão social digitada fica; a que veio de outro CNPJ é substituída
  assert.deepEqual(patchDaReceita({ ...atual, razaoSocial: 'Minha PJ' }, dados), {});
  assert.deepEqual(patchDaReceita({ ...atual, razaoSocial: 'Antiga Ltda' }, dados, { razaoAnterior: 'Antiga Ltda' }), { razaoSocial: '59.393.283 SOFIA RIBEIRO' });
});

test('Receita: na empresa preenche razão social, sugere o nome se vazio e a cidade', () => {
  const dados = { cnpj: CNPJ_OK, razaoSocial: 'ALFA PRODUCOES LTDA', nomeFantasia: 'ESTUDIO ALFA', mei: false, cidade: 'Rio de Janeiro, RJ' };
  assert.deepEqual(patchDaReceita({ tipo: 'empresa', nome: '', razaoSocial: '', cidade: '' }, dados),
    { razaoSocial: 'ALFA PRODUCOES LTDA', nome: 'Estudio Alfa', cidade: 'Rio de Janeiro, RJ' });
  assert.deepEqual(patchDaReceita({ tipo: 'empresa', nome: 'Alfa', razaoSocial: 'Alfa', cidade: 'Niterói, RJ' }, dados), {});
});

test('banco sem a migration: reconhece o erro de coluna nova e não confunde com outros erros', () => {
  assert.equal(faltaColunaNova({ code: 'PGRST204', message: "Could not find the 'cpf' column of 'fornecedores' in the schema cache" }), true);
  assert.equal(faltaColunaNova({ code: '42703', message: 'column fornecedores_1.rg does not exist' }), true);
  assert.equal(faltaColunaNova({ code: '42501', message: 'new row violates row-level security policy for table "fornecedores"' }), false);
  assert.equal(faltaColunaNova({ code: '23514', message: 'violates check constraint "fornecedores_tipo_check"' }), false);
  assert.equal(faltaColunaNova({ code: '42703', message: 'column fornecedores.outra does not exist' }), false);
  assert.equal(faltaColunaNova(null), false);
});

test('banco sem a migration: nada se perde (CPF volta para cnpj; o resto vai para as observações)', () => {
  const semPj = semColunasNovas(colunasDoCadastro(PESSOA));
  assert.equal(semPj.payload.cnpj, '52998224725');
  assert.equal(semPj.payload.notes, '[RG: 12.345.678-9]\n[Data de nascimento: 05/03/1990]');
  for (const k of ['cpf', 'rg', 'data_nascimento', 'razao_social', 'contato_nome']) assert.equal(k in semPj.payload, false, k);

  const comPj = semColunasNovas({ ...colunasDoCadastro({ ...PESSOA, recebePorEmpresa: true, cnpj: CNPJ_OK }), notes: 'obs' });
  assert.equal(comPj.payload.cnpj, CNPJ_OK);
  assert.match(comPj.payload.notes, /^obs\n\[CPF: 529\.982\.247-25\]/);

  // edição: a linha já tem a PJ em cnpj e observações; não repete linha
  const edicao = semColunasNovas({ cpf: '52998224725' }, { cnpj: CNPJ_OK, notes: 'x\n[CPF: 529.982.247-25]' });
  assert.deepEqual(edicao, { payload: {}, foiParaAsNotas: false });
});

test('CPF pendente: profissional sem 11 dígitos em cpf (ou no cnpj antigo); empresa nunca', () => {
  assert.equal(cpfPendente({ tipo: 'profissional', cpf: '52998224725' }), false);
  assert.equal(cpfPendente({ tipo: 'profissional', cpf: null, cnpj: '529.982.247-25' }), false);   // ainda sem migration
  assert.equal(cpfPendente({ tipo: 'profissional', cnpj: CNPJ_OK }), true);
  assert.equal(cpfPendente({ tipo: 'profissional' }), true);
  assert.equal(cpfPendente({ tipo: 'empresa', cnpj: CNPJ_OK }), false);
  assert.equal(cpfDoFornecedor({ cnpj: CNPJ_OK }), null);
  assert.equal(cnpjDaEmpresa({ cnpj: CPF_OK }), null);
  assert.equal(cnpjDaEmpresa({ cnpj: '11.222.333/0001-81' }), CNPJ_OK);
  // sem a coluna tipo, a heurística antiga continua valendo
  assert.equal(tipoDoFornecedor({ nome: 'Alfa Produções Ltda', cnpj: CNPJ_OK }), 'empresa');
  assert.equal(tipoDoFornecedor({ nome: 'Ana Souza', cnpj: CNPJ_OK }), 'profissional');
});

test('pendências do editor listam o que falta', () => {
  assert.deepEqual(pendenciasDoProfissional({ cnpj: CNPJ_OK }), ['CPF', 'RG', 'data de nascimento']);
  assert.deepEqual(pendenciasDoProfissional({ cpf: CPF_OK, rg: '1', data_nascimento: '1990-01-01' }), []);
});

test('editor: CPF antigo guardado em cnpj aparece no CPF e nunca se perde ao salvar', () => {
  const antigo = { cnpj: CPF_OK, cpf: null };
  assert.deepEqual(documentosParaEdicao(antigo), { cpf: CPF_OK, cnpj: '', cpfNoCnpj: true });
  // salvar sem mexer em documento não grava nada
  assert.deepEqual(mudancasDosDocumentos(antigo, { cpf: '529.982.247-25', cnpj: '' }), {});
  // informar a PJ grava os dois, senão o CPF seria sobrescrito
  assert.deepEqual(mudancasDosDocumentos(antigo, { cpf: CPF_OK, cnpj: CNPJ_OK }), { cpf: CPF_OK, cnpj: CNPJ_OK });
  // trocar o CPF move para a coluna certa
  assert.deepEqual(mudancasDosDocumentos(antigo, { cpf: CPF_OK_2, cnpj: '' }), { cpf: CPF_OK_2, cnpj: null });
  // cadastro só com a PJ: completar o CPF não toca no CNPJ
  assert.deepEqual(mudancasDosDocumentos({ cnpj: CNPJ_OK }, { cpf: CPF_OK, cnpj: CNPJ_OK }), { cpf: CPF_OK });
  assert.deepEqual(mudancasDosDocumentos(null, { cpf: '', cnpj: '' }), {});
});
