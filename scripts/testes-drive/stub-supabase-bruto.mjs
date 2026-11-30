// Supabase falso em memória para a drive-bruto: login, tabelas em globalThis.__db e "tabela ausente" (__semTabela).
export function createClient() {
  const db = globalThis.__db;
  return {
    auth: { async getUser(jwt) { const id = db.__usuarios?.[jwt]; return { data: { user: id ? { id } : null } }; } },
    from(tabela) {
      const rows = () => db[tabela] ?? (db[tabela] = []);
      const falta = () => tabela === 'project_brutos' && db.__semTabela ? { code: 'PGRST205', message: "Could not find the table 'public.project_brutos' in the schema cache" } : null;
      const filtrar = (f) => rows().filter(r => f.every(([k, v]) => r[k] === v));
      return {
        select() {
          const f = [];
          const q = {
            eq(k, v) { f.push([k, v]); return q; },
            async maybeSingle() { return falta() ? { data: null, error: falta() } : { data: filtrar(f)[0] ?? null, error: null }; },
          };
          return q;
        },
        update(patch) { return { async eq(k, v) { filtrar([[k, v]]).forEach(r => Object.assign(r, patch)); return { error: falta() }; } }; },
        async insert(novos) { if (falta()) return { error: falta() }; rows().push(...(Array.isArray(novos) ? novos : [novos]).map((n, i) => ({ id: `${tabela}-${rows().length + i}`, ...n }))); return { error: null }; },
      };
    },
  };
}
