// Supabase falso em memória para a varredura do drive-watch. As tabelas ficam em globalThis.__db.
// Filtros: eq, not(k,'is',null), is(k,null), gte, in, or (ignorado: devolve tudo), limit, order. Insert grava created_at com Date.now().
export function createClient() {
  const db = globalThis.__db;
  return {
    from(tabela) {
      const rows = () => db[tabela] ?? (db[tabela] = []);
      const filtrar = (filtros) => rows().filter(r => filtros.every(f => f(r)));
      const consulta = (acao, patch) => {
        const filtros = []; let lim = Infinity; let querLinhas = false;
        const q = {
          eq(k, v) { filtros.push(r => r[k] === v); return q; },
          neq(k, v) { filtros.push(r => r[k] !== v); return q; },
          is(k, v) { filtros.push(r => (r[k] ?? null) === v); return q; },
          not(k, op, v) { if (op === 'is') filtros.push(r => (r[k] ?? null) !== v); return q; },
          gte(k, v) { filtros.push(r => String(r[k] ?? '') >= String(v)); return q; },
          in(k, vs) { filtros.push(r => vs.includes(r[k])); return q; },
          or() { return q; },
          order() { return q; },
          limit(n) { lim = n; return q; },
          select() { querLinhas = true; return q; },
          async maybeSingle() { return { data: filtrar(filtros)[0] ?? null, error: null }; },
          async single() { const r = filtrar(filtros)[0]; return r ? { data: r, error: null } : { data: null, error: { message: 'nao achou' } }; },
          then(res, rej) {
            let alvo = filtrar(filtros).slice(0, lim);
            if (acao === 'update') { alvo.forEach(r => Object.assign(r, patch)); return Promise.resolve({ data: querLinhas ? alvo.map(r => ({ id: r.id })) : null, error: null }).then(res, rej); }
            return Promise.resolve({ data: alvo.map(r => ({ ...r })), error: null }).then(res, rej);
          },
        };
        return q;
      };
      return {
        select() { return consulta('select'); },
        update(patch) { return consulta('update', patch); },
        async insert(novos) {
          for (const n of Array.isArray(novos) ? novos : [novos]) rows().push({ id: 'l' + rows().length, created_at: new Date(Date.now()).toISOString(), ...n });
          return { error: null };
        },
        delete() { return consulta('delete'); },
      };
    },
  };
}
