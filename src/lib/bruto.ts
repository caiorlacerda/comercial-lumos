/**
 * Regras do bruto das gravações que não dependem de tela nem de banco
 * (testadas em scripts/testes/bruto.test.mjs). O nome da pasta de cada diária fica em
 * supabase/functions/drive-bruto/nome.ts, o mesmo usado pela edge function.
 */

export const linkDaPastaDoDrive = (id: string) => `https://drive.google.com/drive/folders/${id}`;

export type LinkAnalisado = { ok: true; folderId: string; url: string } | { ok: false; motivo: string };

const ID_DO_DRIVE = /^[A-Za-z0-9_-]{10,}$/;

/** Só pasta do Google Drive. Devolve o endereço limpo (sem ?usp=..., /u/1/ etc.). */
export function analisarLinkDeDrive(texto: string): LinkAnalisado {
  const bruto = (texto || '').trim();
  if (!bruto) return { ok: false, motivo: 'Cole o link da pasta no Drive.' };
  let u: URL;
  try { u = new URL(/^(drive|docs)\.google\.com\//i.test(bruto) ? `https://${bruto}` : bruto); }
  catch { return { ok: false, motivo: 'Isso não é um link. Copie o endereço da pasta no Drive.' }; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:') return { ok: false, motivo: 'O link precisa começar com https://.' };
  if (host === 'docs.google.com') return { ok: false, motivo: 'Esse é um link de documento. Cole o link da pasta.' };
  if (host !== 'drive.google.com') return { ok: false, motivo: 'O bruto fica no Google Drive: o link precisa ser de drive.google.com.' };
  if (/^\/(?:drive\/(?:u\/\d+\/)?)?file\//.test(u.pathname)) return { ok: false, motivo: 'Esse é o link de um arquivo. Abra a pasta dele e copie o link da pasta.' };
  const daRota = u.pathname.match(/^\/drive\/(?:u\/\d+\/)?(?:mobile\/)?folders\/([^/]+)\/?$/)?.[1];
  const daConsulta = /^\/(open|folderview|drive\/folderview)$/.test(u.pathname) ? u.searchParams.get('id') : null;
  const id = daRota || daConsulta || '';
  if (!ID_DO_DRIVE.test(id)) return { ok: false, motivo: 'Não achei a pasta nesse link. Abra a pasta no Drive e copie o endereço dela.' };
  return { ok: true, folderId: id, url: linkDaPastaDoDrive(id) };
}

/** A tabela dos brutos ainda não existe (migration 2026112801 não aplicada)? */
export const semTabelaDeBrutos = (erro: { message?: string | null; code?: string | null } | null | undefined) =>
  !!erro && (erro.code === '42P01' || erro.code === 'PGRST205'
    || /project_brutos.*(does not exist|schema cache)|could not find the table/i.test(String(erro.message || '')));

/** Projeto no layout novo já tem a 01_Bruto: o link geral sai sozinho, sem cadastro nenhum. */
export function pastaGeralAutomatica(p: { drive_layout?: string | null; drive_pastas?: unknown } | null | undefined): string | null {
  const id = p?.drive_layout === 'v2' ? (p.drive_pastas as { bruto?: unknown } | null)?.bruto : null;
  return typeof id === 'string' && id ? linkDaPastaDoDrive(id) : null;
}

/** Depois de quantos dias uma diária sem link deixa de cobrar atenção (para o histórico antigo não virar alarme). */
export const DIAS_DE_AVISO = 45;

export type SituacaoDoBruto =
  | 'registrado'   // tem link
  | 'pendente'     // já gravou há pouco e não tem link: avisar
  | 'antiga'       // gravou há muito tempo e não tem link: só informar
  | 'por_vir';     // ainda não gravou (hoje, futuro ou sem data)

export function situacaoDoBruto(data: string | null | undefined, temLink: boolean, hoje: string): SituacaoDoBruto {
  if (temLink) return 'registrado';
  if (!data || data >= hoje) return 'por_vir';
  const dias = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${data}T12:00:00Z`)) / 86_400_000);
  return dias <= DIAS_DE_AVISO ? 'pendente' : 'antiga';
}

export interface DiariaDoBruto { id: string; nome: string; data: string | null; local?: string | null }
export interface LinhaDeBruto { id: string; diaria_id: string | null; nome: string; url: string; drive_folder_id: string }

/** Quantas diárias recentes já gravadas estão sem link. */
export const contarPendentes = (diarias: DiariaDoBruto[], brutos: { diaria_id: string | null }[], hoje: string) => {
  const comLink = new Set(brutos.map(b => b.diaria_id).filter(Boolean));
  return diarias.filter(d => situacaoDoBruto(d.data, comLink.has(d.id), hoje) === 'pendente').length;
};

/** Na lista do projeto: quem precisa de atenção primeiro, depois da gravação mais recente para a mais antiga; sem data por último. */
export function ordenarDiariasDoBruto<T extends DiariaDoBruto>(diarias: T[], brutos: { diaria_id: string | null }[], hoje: string): T[] {
  const comLink = new Set(brutos.map(b => b.diaria_id).filter(Boolean));
  const peso = (d: T) => (situacaoDoBruto(d.data, comLink.has(d.id), hoje) === 'pendente' ? 0 : d.data ? 1 : 2);
  return [...diarias].sort((a, b) => peso(a) - peso(b) || String(b.data || '').localeCompare(String(a.data || '')) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** O mesmo link já usado em outro lugar do projeto? Devolve onde, para avisar antes de gravar. */
export function ondeOLinkJaEstaEmUso(folderId: string, brutos: LinhaDeBruto[], urlGeral: string | null, ignorarId?: string | null): string | null {
  if (urlGeral && urlGeral === linkDaPastaDoDrive(folderId)) return 'na pasta geral 01_Bruto (o ideal é a pasta da diária, dentro dela)';
  const outro = brutos.find(b => b.drive_folder_id === folderId && b.id !== ignorarId);
  return outro ? `em “${outro.nome}”` : null;
}
