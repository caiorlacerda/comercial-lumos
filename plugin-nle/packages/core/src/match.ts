import type { ProjectSummary, VersionSummary, VideoSummary } from "./api/types";

export interface VersionSuggestion {
  project: ProjectSummary;
  video: VideoSummary;
  version: VersionSummary;
  score: number;
}

export function normalizeMatchKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,6}$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function levenshtein(left: string, right: string): number {
  const rows = left.length + 1;
  const columns = right.length + 1;
  const matrix: number[][] = [];
  for (let row = 0; row < rows; row += 1) {
    const line = new Array<number>(columns).fill(0);
    line[0] = row;
    matrix.push(line);
  }
  const first = matrix[0];
  if (!first) return Math.max(left.length, right.length);
  for (let column = 0; column < columns; column += 1) first[column] = column;
  for (let row = 1; row < rows; row += 1) {
    const current = matrix[row];
    const previous = matrix[row - 1];
    if (!current || !previous) continue;
    for (let column = 1; column < columns; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      const insert = (current[column - 1] ?? 0) + 1;
      const remove = (previous[column] ?? 0) + 1;
      const replace = (previous[column - 1] ?? 0) + cost;
      current[column] = Math.min(insert, remove, replace);
    }
  }
  return matrix[left.length]?.[right.length] ?? Math.max(left.length, right.length);
}

export function similarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const shorter = Math.min(left.length, right.length);
  const longer = Math.max(left.length, right.length);
  if (left.includes(right) || right.includes(left)) {
    const ratio = shorter / longer;
    return shorter >= 6 ? Math.max(ratio, 0.9) : ratio;
  }
  if (longer > 160) return 0;
  return 1 - levenshtein(left, right) / longer;
}

const SUGGESTION_THRESHOLD = 0.72;

export function suggestVersion(sequenceName: string, projects: readonly ProjectSummary[]): VersionSuggestion | null {
  const sequenceKey = normalizeMatchKey(sequenceName);
  if (!sequenceKey) return null;
  let best: VersionSuggestion | null = null;
  for (const project of projects) {
    for (const video of project.videos) {
      for (const version of video.versoes) {
        const fileScore = similarity(sequenceKey, normalizeMatchKey(version.file_name));
        const titleScore = similarity(sequenceKey, normalizeMatchKey(video.titulo)) * 0.85;
        const score = Math.max(fileScore, titleScore);
        if (score < SUGGESTION_THRESHOLD) continue;
        if (!best || score > best.score || (score === best.score && version.numero > best.version.numero)) {
          best = { project, video, version, score };
        }
      }
    }
  }
  return best;
}

export function filterProjects(projects: readonly ProjectSummary[], query: string): ProjectSummary[] {
  const needle = normalizeMatchKey(query);
  if (!needle) return [...projects];
  const filtered: ProjectSummary[] = [];
  for (const project of projects) {
    const projectHaystack = normalizeMatchKey(`${project.numero} ${project.nome} ${project.cliente_nome}`);
    if (projectHaystack.includes(needle)) {
      filtered.push(project);
      continue;
    }
    const videos: VideoSummary[] = [];
    for (const video of project.videos) {
      if (normalizeMatchKey(video.titulo).includes(needle)) {
        videos.push(video);
        continue;
      }
      const versoes = video.versoes.filter((version) => normalizeMatchKey(version.file_name).includes(needle));
      if (versoes.length > 0) videos.push({ ...video, versoes });
    }
    if (videos.length > 0) filtered.push({ ...project, videos });
  }
  return filtered;
}
