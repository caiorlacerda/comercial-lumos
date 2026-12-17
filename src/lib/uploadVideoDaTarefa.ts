/**
 * Regras PURAS do envio de vídeo pela tarefa (sem tela, rede nem banco). Compartilhadas entre a tarefa
 * interna (TaskVideoReview) e o portal do freela. Sem imports: o teste carrega este arquivo direto no Node.
 */

const EXTENSAO_DE_VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;

export const EXTENSOES_ACEITAS = '.mp4, .mov, .m4v, .webm ou .mkv';

type ArquivoLike = { name: string; type?: string };

/** Vídeo de verdade: tipo `video/*` ou uma das extensões aceitas. */
export function ehArquivoDeVideo(file: ArquivoLike): boolean {
  return /^video\//i.test(file.type ?? '') || EXTENSAO_DE_VIDEO.test(file.name ?? '');
}

export function separarArquivos<T extends ArquivoLike>(files: ArrayLike<T> | null | undefined): { videos: T[]; ignorados: T[] } {
  const videos: T[] = [];
  const ignorados: T[] = [];
  for (const f of Array.from(files ?? [])) (ehArquivoDeVideo(f) ? videos : ignorados).push(f);
  return { videos, ignorados };
}

/** "Ignorei 2 arquivos que não são vídeo: a.pdf, b.png. Envie .mp4, ..." */
export function avisoDeIgnorados(ignorados: ArquivoLike[]): string | null {
  if (!ignorados.length) return null;
  const nomes = ignorados.map(f => f.name).join(', ');
  const n = ignorados.length;
  return `Ignorei ${n} arquivo${n > 1 ? 's' : ''} que não ${n > 1 ? 'são' : 'é'} vídeo: ${nomes}. Envie ${EXTENSOES_ACEITAS}.`;
}

/** Tira barras e caracteres de controle e limita a 200 caracteres (mantendo a extensão). */
export function nomeSeguro(nome: string): string {
  const limpo = String(nome ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]+/g, '_')
    .trim();
  if (limpo.length <= 200) return limpo;
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(limpo)?.[0] ?? '';
  return limpo.slice(0, 200 - ext.length) + ext;
}

/** Normaliza para comparar nomes: sem extensão, minúsculo, sem acento, sem sufixo de versão `_V2`. */
export function nomeBase(nome: string): string {
  return nomeSeguro(nome)
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s._-]*v\d+\s*$/i, '')
    .replace(/[\s._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** A palavra inteira, mesmo colada em _ . - ou espaço (o \b do JS trata "_" como letra). */
const palavraSolta = (texto: string, palavra: string) => new RegExp(`(^|[^A-Za-z0-9])${palavra}($|[^A-Za-z0-9])`, 'i').test(texto);

/**
 * Avisos de nome (só avisa, nunca renomeia nem bloqueia). O padrão da casa é NN_Curso_H_V1.mp4 e a
 * versão nova mantém o nome e troca só o V.
 */
export function avisoDeNome(nome: string, tituloDaTarefa?: string | null): string | null {
  const semExt = nome.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  if (/\(\d+\)\s*$/.test(semExt) || palavraSolta(semExt, 'c[óo]pia')) {
    return 'O nome parece uma cópia. Se for outra versão, mantenha o nome original e troque só o V (V2, V3…).';
  }
  if (palavraSolta(semExt, 'final')) {
    return 'Evite "final" no nome. Para uma nova versão, mantenha o nome e troque só o V (V2, V3…).';
  }
  if (!/[_\s.-]v\d+$/i.test(semExt)) {
    const dica = tituloDaTarefa ? ` Para a tarefa "${tituloDaTarefa}", use o padrão NN_Curso_H_V1.mp4.` : ' Use o padrão NN_Curso_H_V1.mp4.';
    return `O nome não termina em V1, V2…${dica}`;
  }
  return null;
}

/** Texto curto e legível para cada tipo de falha de envio (nunca "http 502" cru). */
export function motivoDeFalha(erro: unknown): string {
  const e = erro as { status?: number; code?: string; message?: string } | null;
  const msg = String(e?.message ?? '');
  const code = String(e?.code ?? '');
  // Erro passageiro ao conferir a pasta no Drive (o servidor responde 503): não é culpa do arquivo nem da pessoa.
  if (code === 'pasta_revisao_indeterminada' || e?.status === 503) return 'o Drive não respondeu agora, tente de novo em alguns minutos';
  if (code === 'pasta_revisao_na_lixeira' || /lixeira/i.test(msg)) return 'a pasta do projeto está na lixeira do Drive';
  if (e?.status === 413 || /arquivo_grande_demais/.test(msg)) return `o arquivo passa do limite de ${ROTULO_DO_LIMITE_DO_FREELA} por arquivo`;
  if (e?.status === 403 || /sem_permissao/.test(msg)) return 'sem permissão para enviar nesta tarefa';
  if (e?.status === 401 || /nao_autenticado/.test(msg)) return 'sua sessão expirou, entre de novo';
  if (/tarefa_fechada/.test(msg)) return 'a tarefa está fechada';
  if (/arquivo_nao_e_video/.test(msg)) return 'não é um arquivo de vídeo';
  if (e?.status === 0 || /^rede$|Failed to fetch|NetworkError/i.test(msg)) return 'falha de rede';
  return 'não foi possível enviar';
}

export interface ResultadoDeEnvio { nome: string; ok: boolean; motivo?: string }

/** "2 enviados, 1 falhou: nome.mp4 (falha de rede)". */
export function resumoDoEnvio(resultados: ResultadoDeEnvio[]): string {
  const certos = resultados.filter(r => r.ok).length;
  const falhas = resultados.filter(r => !r.ok);
  const partes: string[] = [];
  if (certos) partes.push(`${certos} enviado${certos > 1 ? 's' : ''}`);
  if (falhas.length) {
    partes.push(`${falhas.length} ${falhas.length > 1 ? 'falharam' : 'falhou'}: ${falhas.map(f => `${f.nome} (${f.motivo ?? 'erro'})`).join(', ')}`);
  }
  return partes.join(', ');
}

/** 10 GB por arquivo no portal do freela (o servidor confere de novo; um teste garante que as duas constantes batem). */
export const LIMITE_DO_FREELA_BYTES = 10 * 1024 * 1024 * 1024;
export const ROTULO_DO_LIMITE_DO_FREELA = '10 GB';

const formatarGB = (bytes: number) => `${(bytes / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;

/** Mensagem da tela para um arquivo acima do limite. */
export const avisoDeArquivoGrande = (nome: string, bytes: number) =>
  `O arquivo "${nome}" tem ${formatarGB(bytes)} e passa do limite de ${ROTULO_DO_LIMITE_DO_FREELA} por arquivo. Exporte uma versão menor (por exemplo, com menos bitrate) ou fale com a equipe da Lumos.`;

export const AVISO_SAIR_ENVIANDO = 'Você tem um vídeo sendo enviado. Se sair agora, o envio será perdido.';
export const AVISO_SCAN_SEM_RESULTADO = 'O vídeo subiu e deve aparecer em até 3 minutos. Não envie de novo.';
export const AVISO_SEM_ACESSO_NA_TAREFA = 'Seu acesso a esta tarefa não está mais liberado. Fale com a equipe.';

/**
 * O gatilho autolink_video_to_task empilha como NOVA VERSÃO o arquivo cujo nome-base já existe no projeto.
 * Se esse vídeo está em OUTRA tarefa, o envio pode se juntar a ele em vez de ficar na tarefa certa: só avisa.
 */
export function videoComMesmoNomeEmOutraTarefa<V extends { file_name: string; task_id?: string | null }>(
  nome: string, videosDoProjeto: V[], taskId: string,
): V | null {
  const base = nomeBase(nome);
  if (!base) return null;
  return videosDoProjeto.find(v => v.task_id !== taskId && nomeBase(v.file_name) === base) ?? null;
}

/**
 * Envio SEM tarefa: se o nome-base já existe no projeto, o gatilho autolink empilha o arquivo como NOVA VERSÃO desse
 * vídeo (e na tarefa dele, se tiver). Devolve esse vídeo para a tela avisar; nunca bloqueia nem renomeia.
 */
export function videoComMesmoNomeNoProjeto<V extends { file_name: string }>(nome: string, videosDoProjeto: V[]): V | null {
  const base = nomeBase(nome);
  if (!base) return null;
  return videosDoProjeto.find(v => nomeBase(v.file_name) === base) ?? null;
}

export const AVISO_NOME_JA_EXISTE_NO_PROJETO =
  'Já existe um vídeo com este nome no projeto: ele vai entrar como nova versão dele (e na tarefa dele, se tiver). Confira o nome.';
