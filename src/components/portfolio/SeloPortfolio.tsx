import { Star } from 'lucide-react';

/** Selo discreto "Portfólio": só aparece para quem tem a permissão 'portfolio' (quem chama já filtra). */
export default function SeloPortfolio() {
  return (
    <span title="Este vídeo está no portfólio" className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider bg-lumos-yellow/90 text-black px-1.5 py-0.5 rounded-full">
      <Star className="w-2.5 h-2.5" fill="currentColor" /> Portfólio
    </span>
  );
}
