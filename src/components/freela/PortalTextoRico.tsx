import DOMPurify from 'dompurify';
import { clsx } from 'clsx';

/** Descrição escrita no editor da equipe (HTML) ou texto simples, só para leitura. */
export default function PortalTextoRico({ texto, className }: { texto: string; className?: string }) {
  if (!/<[a-z][^>]*>/i.test(texto)) {
    return <p className={clsx('whitespace-pre-wrap break-words text-sm leading-relaxed', className)}>{texto}</p>;
  }
  return (
    <div
      className={clsx('ProseMirror break-words text-sm leading-relaxed', className)}
      dangerouslySetInnerHTML={{
        __html: DOMPurify.sanitize(texto, {
          USE_PROFILES: { html: true },
          FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
          FORBID_ATTR: ['style'],
        }),
      }}
    />
  );
}
