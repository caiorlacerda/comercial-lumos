import { useEffect, useRef, useState } from 'react';
import throttle from 'lodash/throttle';
import { limiteDeInatividadeMs } from '@/lib/sessao';

const TIMEOUT_WARNING_MS = 5 * 60 * 1000; // warn 5 min before expiry
const STORAGE_KEY = 'lumos_last_activity';

/**
 * Encerra a sessão de quem ficou parado demais e avisa 5 minutos antes.
 * Usado pelas duas áreas logadas: a da equipe e o portal do freela.
 */
export function useInatividade(user: { id: string } | null, signOut: () => Promise<void>) {
  const lastActivityRef = useRef<number>(Date.now());
  const [avisar, setAvisar] = useState(false);

  useEffect(() => {
    if (!user) return;

    // 3 horas, ou 3 dias quando a pessoa marcou "Manter conectado neste aparelho". Ver lib/sessao.ts.
    const CHECK_INTERVAL = 60 * 1000; // check every minute

    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      lastActivityRef.current = parseInt(stored, 10);
    } else {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
    }

    const updateActivity = throttle(() => {
      const now = Date.now();
      lastActivityRef.current = now;
      localStorage.setItem(STORAGE_KEY, now.toString());
      setAvisar(false);
    }, 60000);

    const checkInactivity = () => {
      const storedActivity = localStorage.getItem(STORAGE_KEY);
      const lastActivity = storedActivity ? parseInt(storedActivity, 10) : lastActivityRef.current;
      const idle = Date.now() - lastActivity;
      const TIMEOUT_MS = limiteDeInatividadeMs();

      if (idle > TIMEOUT_MS) {
        signOut();
        window.location.href = '/login?timeout=true';
      } else if (idle > TIMEOUT_MS - TIMEOUT_WARNING_MS) {
        setAvisar(true);
      } else {
        setAvisar(false);
      }
    };

    window.addEventListener('mousemove', updateActivity);
    window.addEventListener('keydown', updateActivity);
    window.addEventListener('click', updateActivity);

    const interval = setInterval(checkInactivity, CHECK_INTERVAL);

    return () => {
      window.removeEventListener('mousemove', updateActivity);
      window.removeEventListener('keydown', updateActivity);
      window.removeEventListener('click', updateActivity);
      clearInterval(interval);
    };
  }, [user, signOut]);

  const renovar = () => {
    localStorage.setItem(STORAGE_KEY, Date.now().toString());
    setAvisar(false);
  };

  return { avisar, renovar };
}
