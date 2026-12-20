import type { Comment, CommentPermissions } from "./api/types";

export type CommentFilter = "todos" | "pendentes" | "cliente" | "equipe";

export function filtersForPermissions(permissions: CommentPermissions): CommentFilter[] {
  const filters: CommentFilter[] = ["todos", "pendentes"];
  if (permissions.can_see_client_comments) filters.push("cliente");
  filters.push("equipe");
  return filters;
}

export function visibleComments(comments: readonly Comment[], permissions: CommentPermissions): Comment[] {
  if (permissions.can_see_client_comments) return [...comments];
  return comments.filter((comment) => comment.author_tipo !== "cliente");
}

export function applyCommentFilter(
  comments: readonly Comment[],
  filter: CommentFilter,
  permissions: CommentPermissions,
): Comment[] {
  const visible = visibleComments(comments, permissions);
  if (filter === "pendentes") return visible.filter((comment) => !comment.resolved);
  if (filter === "cliente") {
    if (!permissions.can_see_client_comments) return [];
    return visible.filter((comment) => comment.author_tipo === "cliente");
  }
  if (filter === "equipe") {
    return visible.filter((comment) => comment.author_tipo === "equipe" || comment.author_tipo === "freela");
  }
  return visible;
}

export function commentsForMarkerSync(comments: readonly Comment[], permissions: CommentPermissions): Comment[] {
  return visibleComments(comments, permissions);
}
