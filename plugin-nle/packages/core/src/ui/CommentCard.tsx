import type { Comment } from "../api/types";
import { hasDrawableAnnotations } from "../annotations";
import { markerStyleForComment } from "../markers";
import { DrawingOverlay } from "./DrawingOverlay";
import { ReplyThread } from "./ReplyThread";

const AUTHOR_TAG: Record<Comment["author_tipo"], string> = {
  equipe: "Equipe",
  freela: "Freela",
  cliente: "Cliente",
};

interface CommentCardProps {
  comment: Comment;
  timecodeLabel: string;
  canResolve: boolean;
  pending: boolean;
  open: boolean;
  thumbnailBaseUrl: string | null;
  onSeek: (comment: Comment) => void;
  onToggleResolved: (comment: Comment) => void;
  onToggleDrawing: (commentId: string) => void;
  canReply?: boolean;
  onReply?: (comment: Comment, body: string) => Promise<void>;
  /** Presente quando o editor consegue salvar PNG. */
  onExportPng?: (comment: Comment) => void;
  exporting?: boolean;
}

export function CommentCard(props: CommentCardProps) {
  const style = markerStyleForComment(props.comment);
  const open = props.open;
  const className = ["lulu-comment", props.comment.resolved ? "is-resolved" : "", open ? "is-open" : ""].filter(Boolean).join(" ");
  return (
    <article className={className}>
      <span className={`lulu-comment-accent tone-${style.tone}`} />
      <div className="lulu-comment-main">
        <button type="button" className="lulu-comment-seek" onClick={() => props.onSeek(props.comment)}>
          <span className="lulu-comment-head">
            <span className="lulu-comment-who">
              <span className="lulu-comment-name">{props.comment.author_name || "Sem nome"}</span>
              <span className={`lulu-badge lulu-tag-${props.comment.author_tipo}`}>{AUTHOR_TAG[props.comment.author_tipo]}</span>
              {props.comment.resolved ? <span className="lulu-badge lulu-tag-ok">Resolvido</span> : null}
              {!props.comment.resolved && hasDrawableAnnotations(props.comment.annotations) ? (
                <span className="lulu-badge lulu-tag-desenho">Desenho</span>
              ) : null}
            </span>
            <span className="lulu-tc">{props.timecodeLabel}</span>
          </span>
          <span className="lulu-comment-body">{props.comment.body}</span>
        </button>
        <div className="lulu-comment-actions">
          {props.canResolve ? (
            <label>
              <input
                type="checkbox"
                checked={props.comment.resolved}
                disabled={props.pending}
                onChange={() => props.onToggleResolved(props.comment)}
              />
              Resolvido
            </label>
          ) : null}
          {hasDrawableAnnotations(props.comment.annotations) ? (
            <button
              type="button"
              className="lulu-ghost"
              aria-expanded={open}
              onClick={() => props.onToggleDrawing(props.comment.id)}
            >
              {open ? "Ocultar desenho" : "Ver desenho"}
            </button>
          ) : null}
          {props.onExportPng && hasDrawableAnnotations(props.comment.annotations) ? (
            <button
              type="button"
              className="lulu-ghost"
              disabled={props.exporting}
              onClick={() => props.onExportPng?.(props.comment)}
            >
              {props.exporting ? "Exportando…" : "Exportar PNG"}
            </button>
          ) : null}
        </div>
        <ReplyThread
          replies={props.comment.replies}
          canReply={Boolean(props.canReply && props.onReply)}
          onReply={(body) => (props.onReply ? props.onReply(props.comment, body) : Promise.resolve())}
        />
        {open ? (
          <DrawingOverlay
            thumbnailBaseUrl={props.thumbnailBaseUrl}
            timecodeMs={props.comment.timecode_ms}
            timecodeLabel={props.timecodeLabel}
            annotations={props.comment.annotations}
          />
        ) : null}
      </div>
    </article>
  );
}
