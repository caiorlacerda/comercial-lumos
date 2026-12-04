import { supabase } from '@/lib/supabase';
import { buscarEscala } from '@/components/producao/escalaDaDiaria';

/**
 * Diária solta em outro dia do cronograma. Só a DATA muda, na própria diária: a cobrança de nota sai do
 * gatilho do banco (trg_nota_diaria), como no formulário. As confirmações e o Google Calendar usam as
 * mesmas funções do formulário (voltarConfirmacoesDaDiaria e levarDiariaAoCalendario).
 */

const NADA_MUDOU = 'Nada mudou.';

/** Lê a diária como está AGORA no banco, para perguntar com os dados certos. */
export async function lerDiariaParaMover(diariaId: string, diaDoCartao: string): Promise<
  { ok: true; nome: string; projeto: string; confirmados: number; ordemDoDia: { data: string | null } | null } | { ok: false; aviso: string }
> {
  const recusa = (aviso: string) => ({ ok: false as const, aviso: `${aviso} ${NADA_MUDOU}` });
  try {
    const [lida, escala, ordem] = await Promise.all([
      supabase.from('project_diarias').select('nome, data, projects(name)').eq('id', diariaId).maybeSingle(),
      buscarEscala([diariaId]),
      supabase.from('ordens_do_dia').select('data_producao').eq('diaria_id', diariaId).limit(1),
    ]);
    if (lida.error) return recusa('Não foi possível abrir a diária.');
    const d = lida.data as any;
    if (!d) return recusa('Essa diária foi excluída.');
    if (String(d.data || '').slice(0, 10) !== diaDoCartao) return recusa('A data dessa diária mudou em outro lugar: confira a posição nova.');
    // Sem a equipe não dá para saber se há confirmações a perguntar.
    if (escala.erro) return recusa('Não consegui ler a equipe da diária.');
    return {
      ok: true,
      nome: (d.nome || '').trim() || 'Diária',
      projeto: (Array.isArray(d.projects) ? d.projects[0]?.name : d.projects?.name) || '',
      confirmados: escala.comConfirmacao ? escala.membros.filter(m => m.confirmado_em).length : 0,
      // A coluna do vínculo pode não existir: aí segue sem o aviso, como no formulário.
      ordemDoDia: ordem.data?.[0] ? { data: (ordem.data[0] as { data_producao: string | null }).data_producao?.slice(0, 10) ?? null } : null,
    };
  } catch {
    return recusa('Não foi possível abrir a diária.');
  }
}

export async function gravarDataDaDiaria(diariaId: string, de: string, para: string): Promise<{ ok: true } | { ok: false; aviso: string }> {
  const semSalvar = (motivo?: string) => ({
    ok: false as const,
    aviso: `Não foi possível salvar. A diária voltou para onde estava${motivo ? ` (${motivo})` : ''}.`,
  });
  try {
    // O .eq('data', de) não deixa escrever por cima de uma data nova; o .select() acusa o bloqueio silencioso do banco.
    const { data, error } = await supabase.from('project_diarias').update({ data: para })
      .eq('id', diariaId).eq('data', de).select('id');
    if (error) return semSalvar(error.message);
    if (!data?.length) return semSalvar('o banco não alterou a diária: ela mudou em outro lugar ou falta permissão');
    return { ok: true };
  } catch (e) {
    return semSalvar(e instanceof Error ? e.message : undefined);
  }
}
