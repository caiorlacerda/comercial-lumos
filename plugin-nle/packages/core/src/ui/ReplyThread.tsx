import { useState } from "react";
import type { Reply } from "../api/types";

export const REPLY_MAX_CHARS = 5000;

const AUTHOR_LABEL: Record<Reply["author_tipo"], string> = {
  equipe: "Equipe",
  freela: "Freela",
  cliente: "Cliente",
};

export function formatReplyTime(value: string, now = Date.now()): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const minutes = Math.max(0, Math.round((now - time) / 60000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `há ${days} d`;
  return new Date(time).toLocaleDateString("pt-BR");
}

interface ReplyThreadProps {
  replies: readonly Reply[];
  canReply: boolean;
  /** Rejeita com a mensagem de erro para mostrar; o texto digitado fica no campo. */
  onReply: (body: string) => Promise<void>;
}

export function ReplyThread({ replies, canReply, onReply }: ReplyThreadProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = draft.trim();
  const tooLong = text.length > REPLY_MAX_CHARS;

  async function submit() {
    if (!text || tooLong || sending) return;
    setSending(true);
    setError(null);
    try {
      await onReply(text);
      setDraft("");
      setOpen(false);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "Não consegui enviar. Seu texto continua aqui; tente de novo.");
    } finally {
      setSending(false);
    }
  }

  if (replies.length === 0 && !canReply) return null;
  return (
    <div className="lulu-replies">
      {replies.length > 0 ? (
        <ul className="lulu-reply-list" aria-label="Respostas">
          {replies.map((reply) => (
            <li key={reply.id} className="lulu-reply">
              <p className="lulu-reply-head">
                <strong>{reply.author_name || "Sem nome"}</strong>
                <span className={`lulu-reply-tag lulu-tag-${reply.author_tipo}`}>{AUTHOR_LABEL[reply.author_tipo]}</span>
                <span className="lulu-reply-time">{formatReplyTime(reply.created_at)}</span>
              </p>
              <p className="lulu-reply-body">{reply.body}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {canReply && !open ? (
        <button type="button" className="lulu-ghost lulu-reply-open" onClick={() => setOpen(true)}>
          Responder
        </button>
      ) : null}
      {canReply && open ? (
        <div className="lulu-reply-form">
          <textarea
            className="lulu-reply-input"
            rows={3}
            value={draft}
            disabled={sending}
            placeholder="Escreva a resposta"
            aria-label="Resposta"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          {tooLong ? <p className="lulu-banner" role="alert">A resposta passa de {REPLY_MAX_CHARS} caracteres.</p> : null}
          {error ? (
            <p className="lulu-banner" role="alert">
              {error}
            </p>
          ) : null}
          <div className="lulu-actions">
            <button type="button" className="lulu-button" disabled={!text || tooLong || sending} onClick={() => void submit()}>
              {sending ? "Enviando…" : "Enviar"}
            </button>
            <button
              type="button"
              className="lulu-ghost"
              disabled={sending}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
