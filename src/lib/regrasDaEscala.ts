/**
 * Regras da escala da diária que não dependem de tela nem de banco (testadas em
 * scripts/testes/regrasDaEscala.test.mjs): comparação com a ficha técnica da ordem do
 * dia, conflito de agenda no mesmo dia e a mensagem pronta para WhatsApp.
 */
import { cpfDoFornecedor } from './fornecedorDados.ts';
import { formatDoc, formatName, formatPhone } from './format.ts';

export interface PessoaDaFicha { nome: string; funcao: string }

// ── confirmação de cada pessoa na diária ─────────────────────────────

/** A confirmação só interessa para o que ainda vai acontecer (hoje em diante, ou sem data). */
export const mostraConfirmacao = (data: string | null | undefined, hoje: string) => !data || data >= hoje;

export function resumoDeConfirmacao(equipe: { confirmado?: boolean }[]) {
  const total = equipe.length;
  const confirmados = equipe.filter(p => p.confirmado).length;
  return { total, confirmados, completa: total > 0 && confirmados === total, texto: `${confirmados}/${total} ${total === 1 ? 'confirmado' : 'confirmados'}` };
}

/** A data mudou e havia gente confirmada: o texto da pergunta (formulário da diária e cronograma). */
export const avisoDeConfirmadosNaDataAntiga = (quantos: number) =>
  `A data mudou e ${quantos === 1 ? '1 pessoa estava confirmada' : `${quantos} pessoas estavam confirmadas`} para a data antiga.`;

/** O banco ainda não tem a coluna (migration não aplicada)? Aí a tela segue sem a confirmação. */
export const semColunaDeConfirmacao = (erro: { message?: string | null; code?: string | null } | null | undefined) =>
  !!erro && /confirmado_em/.test(String(erro.message || ''))
  && (erro.code === '42703' || erro.code === 'PGRST204' || /does not exist|could not find|schema cache/i.test(String(erro.message || '')));

/**
 * O que se grava ao marcar ou desmarcar. SÓ esta coluna: o gatilho de cobrança de nota
 * (trg_nota_escala) dispara em UPDATE de freela_id ou funcao, então eles nunca entram aqui.
 */
export const camposDaConfirmacao = (confirmar: boolean, agora: Date = new Date()) =>
  ({ confirmado_em: confirmar ? agora.toISOString() : null });

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** A ficha técnica guarda só nome e função (sem id), então a pessoa é reconhecida pelo nome. */
export const chaveDoNome = (s?: string | null) => semAcento(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// ── mesma pessoa nos dois cadastros ──────────────────────────────────

/** Nomes que existem ao mesmo tempo como fornecedor e como time (sem ligar para acento ou caixa). */
export function nomesNosDoisCadastros(catalogo: { tipo: 'user' | 'freela'; nome: string }[]): Set<string> {
  const time = new Set(catalogo.filter(p => p.tipo === 'user').map(p => chaveDoNome(p.nome)));
  return new Set(catalogo.filter(p => p.tipo === 'freela').map(p => chaveDoNome(p.nome)).filter(n => n && time.has(n)));
}

// ── ordem do dia × escala ─────────────────────────────────────────────

export interface DiferencaDaFicha {
  /** Estão na escala e não estão na ficha. */
  entram: PessoaDaFicha[];
  /** Estão nas duas, mas a escala tem outra função. */
  funcoes: { nome: string; de: string; para: string }[];
  /** Estão só na ficha (saíram da escala OU foram postos à mão na ordem do dia). */
  soNaFicha: PessoaDaFicha[];
}

export function compararFichaComEscala(ficha: PessoaDaFicha[], escala: PessoaDaFicha[]): DiferencaDaFicha {
  const dif: DiferencaDaFicha = { entram: [], funcoes: [], soNaFicha: [] };
  const naEscala = new Set<string>();
  for (const e of escala) {
    const k = chaveDoNome(e.nome);
    if (!k) continue;
    const mesmos = ficha.filter(f => chaveDoNome(f.nome) === k);
    const repetidoNaEscala = naEscala.has(k);
    naEscala.add(k);
    if (repetidoNaEscala) continue;
    if (mesmos.length === 0) { dif.entram.push({ nome: e.nome, funcao: (e.funcao || '').trim() }); continue; }
    // Escala sem função não apaga a função que a ficha tem. Se alguma linha da ficha já tem a função, está igual.
    const para = (e.funcao || '').trim();
    if (para && !mesmos.some(f => chaveDoNome(f.funcao) === chaveDoNome(para))) {
      dif.funcoes.push({ nome: mesmos[0].nome, de: (mesmos[0].funcao || '').trim(), para });
    }
  }
  dif.soNaFicha = ficha.filter(f => !naEscala.has(chaveDoNome(f.nome)));
  return dif;
}

export const temDiferenca = (d: DiferencaDaFicha) => d.entram.length + d.funcoes.length + d.soNaFicha.length > 0;

/** Muda quando a diferença muda: serve para o "manter como está" valer só para a diferença de agora. */
export const assinaturaDaDiferenca = (d: DiferencaDaFicha) => JSON.stringify([
  d.entram.map(p => [chaveDoNome(p.nome), chaveDoNome(p.funcao)]).sort(),
  d.funcoes.map(p => [chaveDoNome(p.nome), chaveDoNome(p.para)]).sort(),
  d.soNaFicha.map(p => chaveDoNome(p.nome)).sort(),
]);

/** Aplica só o que foi escolhido. Mantém a ordem da ficha e quaisquer outros dados das linhas. */
export function aplicarEscalaNaFicha<T extends PessoaDaFicha>(
  ficha: T[], dif: DiferencaDaFicha, opcoes: { entram: boolean; funcoes: boolean; tirar: boolean },
): (T | PessoaDaFicha)[] {
  const fora = new Set(opcoes.tirar ? dif.soNaFicha.map(p => chaveDoNome(p.nome)) : []);
  const novaFuncao = new Map(opcoes.funcoes ? dif.funcoes.map(f => [chaveDoNome(f.nome), f.para] as const) : []);
  const saida: (T | PessoaDaFicha)[] = [];
  for (const linha of ficha) {
    const k = chaveDoNome(linha.nome);
    if (fora.has(k)) continue;
    const para = novaFuncao.get(k);
    if (para !== undefined) { saida.push({ ...linha, funcao: para }); novaFuncao.delete(k); }   // só a primeira linha da pessoa
    else saida.push(linha);
  }
  if (opcoes.entram) saida.push(...dif.entram);
  return saida;
}

// ── conflito no mesmo dia ─────────────────────────────────────────────

export interface DiariaDoDia { id: string; nome: string; project_id: string; projeto?: string | null }
export interface VinculoDaEscala { diaria_id: string; user_id: string | null; freela_id: string | null }

/** Para cada pessoa ('user:id' | 'freela:id'), onde mais ela está escalada entre as OUTRAS diárias do dia. */
export function conflitosPorPessoa(outras: DiariaDoDia[], vinculos: VinculoDaEscala[], projetoAtual: string): Map<string, string[]> {
  const porId = new Map(outras.map(d => [d.id, d]));
  const mapa = new Map<string, string[]>();
  for (const v of vinculos) {
    const d = porId.get(v.diaria_id);
    if (!d) continue;
    const chave = v.user_id ? `user:${v.user_id}` : `freela:${v.freela_id}`;
    // No mesmo projeto o nome do projeto não ajuda: diz qual diária.
    const onde = d.project_id === projetoAtual ? `${d.nome} (deste projeto)` : (d.projeto || d.nome);
    const lista = mapa.get(chave) || [];
    if (!lista.includes(onde)) lista.push(onde);
    mapa.set(chave, lista);
  }
  return mapa;
}

// ── mensagem para WhatsApp ────────────────────────────────────────────

export const linkDoMapa = (endereco: string) => `https://www.google.com/maps/search/${encodeURIComponent(endereco)}`;

export interface DadosDaMensagem {
  nome: string;
  projeto?: string | null;
  data?: string | null;          // AAAA-MM-DD
  horaInicio?: string | null;    // HH:MM[:SS]
  horaFim?: string | null;
  local?: string | null;
  /** Endereço do local cadastrado: o mapa usa ele quando existe. */
  endereco?: string | null;
  /** `confirmado` só vem quando a confirmação vale para esta diária; sem ele a mensagem não fala disso. */
  equipe: (PessoaDaFicha & { confirmado?: boolean })[];
}

export function montarMensagemDaDiaria(d: DadosDaMensagem): string {
  const data = d.data
    ? new Date(d.data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'a definir';
  const ini = (d.horaInicio || '').slice(0, 5);
  const fim = (d.horaFim || '').slice(0, 5);
  const horario = !ini ? 'a definir' : !fim ? `a partir das ${ini}` : `${ini} às ${fim}${fim < ini ? ' (dia seguinte)' : ''}`;
  const local = (d.local || '').trim();
  const endereco = (d.endereco || '').trim();

  const linhas = [`*${d.nome.trim()}*`];
  if (d.projeto) linhas.push(d.projeto);
  linhas.push('', `*Data:* ${data}`, `*Horário:* ${horario}`);
  linhas.push(`*Local:* ${local || 'a definir'}${local && endereco && chaveDoNome(endereco) !== chaveDoNome(local) ? `, ${endereco}` : ''}`);
  if (local) linhas.push(`*Mapa:* ${linkDoMapa(endereco || local)}`);
  linhas.push('');
  if (d.equipe.length === 0) linhas.push('*Equipe:* ainda não escalada');
  else {
    const comConfirmacao = d.equipe.some(p => p.confirmado !== undefined);
    linhas.push(comConfirmacao ? `*Equipe (${resumoDeConfirmacao(d.equipe).texto}):*` : '*Equipe:*');
    for (const p of d.equipe) {
      linhas.push(`• ${p.nome}${p.funcao?.trim() ? `: ${p.funcao.trim()}` : ''}${comConfirmacao ? (p.confirmado ? ' ✅' : ' _(a confirmar)_') : ''}`);
    }
  }
  return linhas.join('\n');
}

// ── dados de credenciamento do time (para mandar ao cliente) ──────────

/**
 * Select embutido da escala SALVA com os dados de credenciamento. Nunca PIX, endereço nem emergência.
 * Do fornecedor vêm `cnpj` (só serve quando ainda guarda um CPF antigo) e a data de nascimento, que
 * não entra no texto copiado.
 */
const selectDoTime = (colunasDoFornecedor: string) =>
  `id, funcao, user:app_users!user_id(id, full_name, email, phone, job_title, team_members(cpf, rg, whatsapp, email, role_title)), freela:fornecedores(${colunasDoFornecedor})`;
export const SELECT_DADOS_DO_TIME = selectDoTime('id, nome, cpf, rg, data_nascimento, cnpj, telefone, email');
/** Para o banco que ainda não tem as colunas novas (migration 2026121900 não aplicada). */
export const SELECT_DADOS_DO_TIME_ANTIGO = selectDoTime('id, nome, cnpj, telefone, email');

/** Uma pessoa já resolvida: só os campos que podem ir para o cliente. */
export interface PessoaDoTime {
  nome: string;
  funcao?: string | null;
  fornecedor?: boolean;
  cpf?: string | null;
  rg?: string | null;
  telefone?: string | null;
  email?: string | null;
}

export interface DadosDoTime {
  nome: string;
  projeto?: string | null;
  data?: string | null;          // AAAA-MM-DD
  horaInicio?: string | null;
  horaFim?: string | null;
  local?: string | null;
  endereco?: string | null;
  equipe: PessoaDoTime[];
}

const limpo = (v?: string | null) => (v ?? '').trim();

type LinhaDoTime = { cpf?: string | null; rg?: string | null; whatsapp?: string | null; email?: string | null; role_title?: string | null };

/** Função de cada pessoa no projeto (project_members), por 'user:id' | 'freela:id'. Linha sem função não entra. */
export function funcaoNoProjetoPorPessoa(linhas: { user_id?: string | null; freela_id?: string | null; funcao?: string | null }[]): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const l of linhas) {
    const f = limpo(l.funcao);
    const chave = l.user_id ? `user:${l.user_id}` : l.freela_id ? `freela:${l.freela_id}` : '';
    if (f && chave && !mapa.has(chave)) mapa.set(chave, f);
  }
  return mapa;
}

/**
 * Linha da escala (SELECT_DADOS_DO_TIME) -> pessoa. Lê só os campos de credenciamento; o resto da linha é ignorado.
 * Função: a da diária; se vazia, a da pessoa no projeto; se vazia, o cargo (só gente da casa: team_members.role_title, depois
 * app_users.job_title). Fornecedor sem função na diária nem no projeto fica sem.
 */
export function pessoaDoTimeDaEscala(m: {
  funcao?: string | null;
  user?: { id?: string | null; full_name?: string | null; email?: string | null; phone?: string | null; job_title?: string | null;
           team_members?: LinhaDoTime[] | LinhaDoTime | null } | null;
  freela?: { id?: string | null; nome?: string | null; cpf?: string | null; rg?: string | null; cnpj?: string | null; telefone?: string | null; email?: string | null } | null;
}, funcoesNoProjeto?: Map<string, string>): PessoaDoTime {
  if (m.freela) {
    const funcao = limpo(m.funcao) || (m.freela.id ? funcoesNoProjeto?.get(`freela:${m.freela.id}`) : '') || '';
    return {
      nome: formatName(limpo(m.freela.nome)), funcao, fornecedor: true,
      cpf: cpfDoFornecedor(m.freela), rg: m.freela.rg ?? null,
      telefone: m.freela.telefone, email: m.freela.email,
    };
  }
  const u = m.user;
  const tm = Array.isArray(u?.team_members) ? u?.team_members[0] : u?.team_members;
  const funcao = limpo(m.funcao) || (u?.id ? funcoesNoProjeto?.get(`user:${u.id}`) : '') || limpo(tm?.role_title) || limpo(u?.job_title);
  return {
    nome: limpo(u?.full_name), funcao,
    cpf: tm?.cpf, rg: tm?.rg,
    telefone: limpo(tm?.whatsapp) || limpo(u?.phone),
    email: limpo(tm?.email) || limpo(u?.email),
  };
}

/** Compara textos sem acento, caixa nem pontuação (para saber se um já contém o outro). */
const soLetrasENumeros = (s: string) => chaveDoNome(s).replace(/[^a-z0-9]+/g, ' ').trim();

/** Local sem repetir: se um texto já contém o outro, usa só o maior; senão "nome – endereço". */
export function localSemRepetir(local?: string | null, endereco?: string | null): string {
  const l = limpo(local), e = limpo(endereco);
  if (!l || !e) return l || e;
  const kl = soLetrasENumeros(l), ke = soLetrasENumeros(e);
  if (!ke || kl.includes(ke)) return l;
  if (!kl || ke.includes(kl)) return e;
  return `${l} – ${e}`;
}

export type CampoDoTime = 'funcao' | 'cpf' | 'rg' | 'telefone' | 'email';

/** O que cada opção do menu "Copiar dados do time" leva por pessoa, na ordem em que aparece. O nome vai sempre primeiro. */
export const PRESETS_DE_DADOS_DO_TIME = [
  { id: 'completo', label: 'Completo', campos: ['funcao', 'cpf', 'rg', 'telefone', 'email'] },
  { id: 'nome_cpf', label: 'Nome + CPF', campos: ['cpf'] },
  { id: 'nome_email_cpf', label: 'Nome + E-mail + CPF', campos: ['email', 'cpf'] },
  { id: 'nome_email_cpf_rg', label: 'Nome + E-mail + CPF + RG', campos: ['email', 'cpf', 'rg'] },
  { id: 'nome_cpf_rg', label: 'Nome + CPF + RG', campos: ['cpf', 'rg'] },
] as const satisfies readonly { id: string; label: string; campos: readonly CampoDoTime[] }[];

export type PresetDeDadosDoTime = typeof PRESETS_DE_DADOS_DO_TIME[number]['id'];

/** Texto puro para colar no WhatsApp ou e-mail do cliente. Campo vazio é omitido. `preset` escolhe os campos por pessoa (padrão: completo). */
export function montarDadosDoTime(d: DadosDoTime, preset: PresetDeDadosDoTime = 'completo'): string {
  const campos: readonly CampoDoTime[] = (PRESETS_DE_DADOS_DO_TIME.find(x => x.id === preset) ?? PRESETS_DE_DADOS_DO_TIME[0]).campos;
  const data = d.data
    ? new Date(d.data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'a definir';
  const ini = limpo(d.horaInicio).slice(0, 5);
  const fim = limpo(d.horaFim).slice(0, 5);
  const horario = !ini ? 'a definir' : !fim ? `a partir das ${ini}` : `${ini} às ${fim}${fim < ini ? ' (dia seguinte)' : ''}`;
  const local = localSemRepetir(d.local, d.endereco);
  const nome = limpo(d.nome) || 'Diária';
  const projeto = limpo(d.projeto);
  // Diária com o mesmo nome do projeto: o título mostra uma vez só.
  const titulo = projeto && chaveDoNome(projeto) !== chaveDoNome(nome) ? `${nome} · ${projeto}` : nome;

  const linhas = [
    `*Equipe – ${titulo}*`,
    `Data: ${data}`,
    `Horário: ${horario}`,
    `Local: ${local || 'a definir'}`,
    '',
  ];
  d.equipe.forEach((p, i) => {
    const partes = [`${limpo(p.nome) || 'Sem nome'}${p.fornecedor ? ' (fornecedor)' : ''}`];
    const campo = (rotulo: string, valor?: string | null) => { if (limpo(valor)) partes.push(`${rotulo}${limpo(valor)}`); };
    for (const c of campos) {
      if (c === 'funcao') campo('', p.funcao);
      else if (c === 'cpf') campo('CPF ', p.fornecedor ? formatDoc(p.cpf) : p.cpf);   // fornecedor: só o CPF da pessoa, nunca um CNPJ
      else if (c === 'rg') campo('RG ', p.rg);
      else if (c === 'telefone') campo('Tel. ', formatPhone(p.telefone));
      else campo('', p.email);
    }
    linhas.push(`${i + 1}. ${partes.join(' – ')}`);
  });
  return linhas.join('\n').trimEnd();
}
