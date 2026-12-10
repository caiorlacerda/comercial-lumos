import { Suspense, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';
import { carregarFontesDeck } from '@/lib/fontesDeck';
import FundoDeck from '@/components/common/FundoDeck';
import Button from '@/components/ui/Button';
import { EsqueletoItens } from '@/components/ui/Esqueleto';

/**
 * Moldura do portal do freela: só o logo, o nome de quem entrou e "Sair".
 * Nada do menu interno, do sino de notificações ou da busca.
 */
export default function FreelaLayout({ children }: { children: React.ReactNode }) {
  const { profile, signOut } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  useEffect(() => { carregarFontesDeck(); }, []);

  const sair = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="relative min-h-[100dvh] bg-lumos-bg text-lumos-text-primary">
      <FundoDeck />
      <header
        className="sticky top-0 z-30 border-b border-lumos-border bg-lumos-surface/70 backdrop-blur-xl"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-4 lg:px-6">
          <Link to="/freela" className="flex-shrink-0" aria-label="Meus projetos">
            <img
              src={theme === 'dark' ? '/logo/Logotipo-Branco-Alpha.svg' : '/logo/Logotipo-Preto-Alpha.svg'}
              alt="Produtora Lumos"
              className="h-6 w-auto"
            />
          </Link>
          <span className="ml-auto min-w-0 truncate text-sm text-lumos-text-secondary">{profile?.full_name}</span>
          <Button variant="ghost" size="sm" icon={<LogOut className="h-4 w-4" />} onClick={sair}>Sair</Button>
        </div>
      </header>
      <main
        className="relative z-10 mx-auto w-full max-w-[1400px] px-4 py-5 lg:px-6 lg:py-8"
        style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
      >
        {/* A tela chega sob demanda: o cabeçalho fica no lugar enquanto isso. */}
        <Suspense fallback={<EsqueletoItens n={4} />}>{children}</Suspense>
      </main>
    </div>
  );
}
