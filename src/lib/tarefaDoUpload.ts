/**
 * Envio pela tela de upload do projeto não manda tarefa. Depois que o scan registra os vídeos, a tela pergunta a
 * tarefa só dos que o vínculo automático (nome do arquivo, versão anterior) não resolveu.
 */

/** Folga para o relógio do aparelho estar adiantado em relação ao do servidor. */
export const FOLGA_DO_RELOGIO_MS = 10 * 60 * 1000;

export interface VideoSemTarefa {
  id: string;
  group_id: string | null;
  versao: number;
  file_name: string;
  task_id: string | null;
  created_at: string;
}

export interface EnvioFeito {
  /** Nomes dos arquivos que subiram. */
  nomes: string[];
  /** Ids que já existiam na tela antes do envio. */
  idsAntes: Set<string>;
  /** Início do envio (Date.now()). */
  desde: number;
}

/**
 * Do que está registrado sem tarefa, o que veio DESTE envio (nome enviado, id que não existia antes, criado depois
 * do início). Um item por vídeo (grupo), na versão mais nova.
 */
export function videosSemTarefaDoEnvio<T extends VideoSemTarefa>(linhas: T[], envio: EnvioFeito): T[] {
  const nomes = new Set(envio.nomes);
  const porGrupo = new Map<string, T>();
  for (const v of linhas) {
    if (v.task_id || !nomes.has(v.file_name) || envio.idsAntes.has(v.id)) continue;
    if (!(Date.parse(v.created_at) >= envio.desde - FOLGA_DO_RELOGIO_MS)) continue;
    const chave = v.group_id || v.id;
    const atual = porGrupo.get(chave);
    if (!atual || v.versao > atual.versao) porGrupo.set(chave, v);
  }
  return [...porGrupo.values()];
}

/** Um envio novo terminou com a pergunta anterior ainda aberta: junta sem repetir o mesmo vídeo. */
export function juntarPerguntas<T extends VideoSemTarefa>(abertos: T[], novos: T[]): T[] {
  const chaves = new Set(novos.map(v => v.group_id || v.id));
  return [...abertos.filter(v => !chaves.has(v.group_id || v.id)), ...novos];
}
