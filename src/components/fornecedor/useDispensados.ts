import { useCallback, useState } from 'react';

/** Avisos que o fornecedor dispensou com "Manter assim" (a chave inclui o valor: se ele mudar, o aviso pode voltar). */
export function useDispensados() {
  const [chaves, setChaves] = useState<ReadonlySet<string>>(new Set());
  const dispensado = useCallback((k: string) => chaves.has(k), [chaves]);
  const dispensar = useCallback((k: string) => setChaves(prev => new Set(prev).add(k)), []);
  return { dispensado, dispensar };
}
