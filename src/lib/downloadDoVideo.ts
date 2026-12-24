/**
 * QUANDO O CLIENTE PODE BAIXAR O VÍDEO.
 *
 * O download só existe depois da aprovação, venha ela do cliente pelo link
 * (`client_decision = 'aprovado'`) ou marcada na mão pela equipe (`status = 'APROVADO'`,
 * que limpa `client_decision`).
 *
 * As etapas de revisão e de ajustes sempre fecham o download, mesmo com uma decisão
 * antiga ainda gravada: o gatilho do banco que move o vídeo junto com a tarefa muda o
 * `status` sem limpar `client_decision`.
 *
 * O servidor (supabase/functions/review-stream) confere a mesma regra: ao mudar aqui,
 * mude lá.
 */
const ETAPAS_SEM_DOWNLOAD = ['EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE'];

export function podeBaixarVideo(v: {
  allowDownload: boolean;
  status?: string | null;
  clientDecision?: string | null;
  vendoAntiga: boolean;
}): boolean {
  if (!v.allowDownload || v.vendoAntiga) return false;
  if (ETAPAS_SEM_DOWNLOAD.includes(v.status ?? '')) return false;
  return v.status === 'APROVADO' || v.clientDecision === 'aprovado';
}
