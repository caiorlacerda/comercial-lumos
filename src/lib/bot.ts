// O bot Revisor • Qualidade tem cadastro em app_users (papel 'revisor'), mas não é pessoa da equipe:
// toda lista de gente (responsável, menção, escala, avisos) passa pelo semBot. Só admin chega a ler o
// cadastro dele (política bot_revisor_so_admin_ve).
//
// O filtro é feito aqui, e não na consulta ao banco, porque 'revisor' só existe no enum
// depois da migration 2027010412: antes dela o banco recusaria o valor e a lista inteira cairia.
// Por isso a consulta precisa trazer a coluna role.

export function ehBot(pessoa: unknown): boolean {
  return (pessoa as { role?: string | null } | null | undefined)?.role === 'revisor';
}

export function semBot<T>(pessoas: T[] | null | undefined): T[] {
  return (pessoas ?? []).filter(p => !ehBot(p));
}
