/**
 * UM LINK ATIVO DE CLIENTE POR VÍDEO (grupo).
 *
 * Todo lugar que precisa do link passa por aqui: procura o ativo do grupo e só cria se não
 * houver. Antes cada tela inseria por conta própria, olhando um estado que podia estar velho,
 * e duas sessões criavam dois links, cada um com a sua marca d'água e o seu download.
 *
 * O cliente Supabase vem de fora para a regra poder ser testada sem banco.
 */
export interface LinkDoCliente {
  id: string;
  token: string;
  group_id: string | null;
  watermark: boolean;
  allow_download: boolean;
}

const COLUNAS = 'id, token, group_id, watermark, allow_download';

/**
 * A ordem que decide qual é "o" link quando o grupo ainda tem mais de um (duplicatas antigas):
 * primeiro o que permite download, depois o mais antigo.
 */
export const ORDEM_DOS_LINKS = [
  ['allow_download', { ascending: false }],
  ['created_at', { ascending: true }],
] as const;

/** De uma lista já na ORDEM_DOS_LINKS, fica o primeiro de cada grupo. */
export function primeiroPorGrupo<T extends { group_id: string | null }>(links: T[]): Record<string, T> {
  const mapa: Record<string, T> = {};
  for (const l of links) if (l.group_id && !mapa[l.group_id]) mapa[l.group_id] = l;
  return mapa;
}

export async function obterOuCriarLink(
  db: any,
  v: { id: string; group_id: string | null },
  quem?: string | null,
): Promise<{ link: LinkDoCliente | null; criou: boolean }> {
  const grupo = v.group_id || v.id;
  // limit(1) e não maybeSingle: com dois links ativos o maybeSingle dá erro, "não achava", e nascia o terceiro.
  const buscar = () => {
    let q = db.from('review_links').select(COLUNAS).eq('group_id', grupo).eq('active', true);
    for (const [coluna, sentido] of ORDEM_DOS_LINKS) q = q.order(coluna, sentido);
    return q.limit(1);
  };

  const antes = await buscar();
  if (antes.data?.[0]) return { link: antes.data[0], criou: false };
  // Sem saber se já existe, não cria: melhor pedir para tentar de novo que duplicar.
  if (antes.error) return { link: null, criou: false };

  const { data, error } = await db.from('review_links')
    .insert([{ video_version_id: v.id, group_id: grupo, created_by: quem ?? null }])
    .select(COLUNAS).single();
  if (!error && data) return { link: data, criou: true };

  // 23505: outra sessão criou entre a consulta e o insert (índice único por grupo). Usa o dela.
  if (error?.code === '23505') {
    const depois = await buscar();
    return { link: depois.data?.[0] ?? null, criou: false };
  }
  return { link: null, criou: false };
}
