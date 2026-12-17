import { supabase } from '@/lib/supabase';
import { escolherSaldoMaisRecente, type SaldoExtrato } from '@/lib/saldoExtratoCore';

export { escolherSaldoMaisRecente, lerPeriodo, type SaldoExtrato, type ImportExtrato } from '@/lib/saldoExtratoCore';

// Saldo do extrato do período mais recente (não do último importado). Traz até 100 importações e escolhe em
// TypeScript, sem depender da ordenação do banco.
export async function buscarSaldoMaisRecente(): Promise<SaldoExtrato | null> {
  const { data, error } = await supabase
    .from('bank_imports')
    .select('saldo_final, periodo, created_at')
    .not('saldo_final', 'is', null)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    console.error('Erro ao buscar saldo do extrato:', error);
    return null;
  }
  return escolherSaldoMaisRecente(data);
}
