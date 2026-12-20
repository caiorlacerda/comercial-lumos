import type { Comment } from "../api/types";
import { hasDrawableAnnotations } from "../annotations";
import { markerStyleForComment } from "../markers";
import { DrawingOverlay } from "./DrawingOverlay";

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
          <span className="lulu-tc">{props.timecodeLabel}</span>
          <span className="lulu-badge">{style.label}</span>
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
        </div>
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
