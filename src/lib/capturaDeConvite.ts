// Importado PRIMEIRO em main.tsx: roda antes de o supabase-js ser criado, que é quem limpa o hash da URL
// (#access_token=…&type=invite). Só guarda a marca; quem redireciona é o RedirecionaParaDefinirSenha.
import { guardarMarca, tipoDoHash } from './definirSenha';

const tipo = typeof window === 'undefined' ? null : tipoDoHash(window.location.hash);
if (tipo) guardarMarca(tipo);
