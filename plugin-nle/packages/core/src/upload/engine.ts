import type { UploadCompleteResponse, UploadInitResponse } from "../api/types";

/** Pedaço enviado por vez. O Google exige múltiplo de 256 KiB (só o último pode ser menor). */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
export const UPLOAD_MAX_ATTEMPTS = 6;

export type UploadPhase = "enviando" | "conferindo" | "registrando" | "pronto" | "processando";

export interface UploadProgress {
  phase: UploadPhase;
  sentBytes: number;
  totalBytes: number;
  attempt: number;
}

/** Resposta de um PUT. `status` 0 = resposta ilegível (o Google não manda CORS): quem decide é a conferência. */
export interface PutResult {
  status: number;
  /** Cabeçalho `Range` de um 308 (ex.: `bytes=0-8388607`), quando legível. */
  range: string | null;
}

export type PutChunk = (url: string, headers: Record<string, string>, body: Blob, signal?: AbortSignal) => Promise<PutResult>;

export interface UploadApi {
  completeVideoUpload(uploadId: string, note?: string | null): Promise<UploadCompleteResponse>;
}

export interface UploadOptions {
  api: UploadApi;
  session: UploadInitResponse;
  file: Blob;
  note?: string | null;
  putChunk?: PutChunk;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
  /** Quantas conferências seguidas sem avanço antes de desistir. */
  maxStalls?: number;
  /** Quantas vezes pergunta se o vídeo já apareceu na lista de versões. */
  maxRegisterChecks?: number;
}

export interface UploadOutcome {
  status: "registrada" | "processando";
  response: UploadCompleteResponse;
}

export class UploadError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.name = "UploadError";
    this.retryable = retryable;
  }
}

const GOOGLE_HOST = /(^|\.)googleapis\.com$/i;

export function assertGoogleUploadUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UploadError("O endereço de envio não é válido.");
  }
  if (url.protocol !== "https:" || !GOOGLE_HOST.test(url.hostname)) {
    throw new UploadError("O endereço de envio não é do Google Drive. Envio cancelado.");
  }
  return url;
}

/** `bytes=0-8388607` -> 8388608 (quantos bytes o Drive já tem). */
export function receivedFromRange(range: string | null | undefined): number | null {
  if (!range) return null;
  const match = /bytes=0-(\d+)/i.exec(range.trim());
  if (!match) return null;
  return Number(match[1]) + 1;
}

export function contentRangeHeader(start: number, endExclusive: number, total: number): string {
  return `bytes ${start}-${endExclusive - 1}/${total}`;
}

/** PUT padrão do painel (CEP/Electron). O Google responde sem CORS: erro de rede aqui NÃO quer dizer que falhou. */
export const fetchPutChunk: PutChunk = async (url, headers, body, signal) => {
  const response = await fetch(url, { method: "PUT", headers, body, signal });
  return { status: response.status, range: response.headers.get("Range") };
};

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function backoff(attempt: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempt - 1), 15000);
}

function ensureNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new UploadError("Envio cancelado.");
}

/**
 * Envia o arquivo em pedaços para a sessão resumível do Drive e confere com o servidor.
 * Como a resposta do Google não é legível pelo painel, depois de qualquer pedaço duvidoso
 * a conferência (`completeVideoUpload`) diz quantos bytes o Drive realmente tem, e o envio
 * continua dali. Tentativas sem avanço são limitadas.
 */
export async function uploadFile(options: UploadOptions): Promise<UploadOutcome> {
  const { api, session, file, note, signal } = options;
  const put = options.putChunk ?? fetchPutChunk;
  const wait = options.wait ?? defaultWait;
  const total = file.size;
  const maxStalls = options.maxStalls ?? UPLOAD_MAX_ATTEMPTS;
  const maxChecks = options.maxRegisterChecks ?? 4;
  if (!Number.isFinite(total) || total <= 0) throw new UploadError("O arquivo está vazio.");
  assertGoogleUploadUrl(session.upload_url);

  const report = (phase: UploadPhase, sent: number, attempt: number) =>
    options.onProgress?.({ phase, sentBytes: Math.min(sent, total), totalBytes: total, attempt });

  let offset = 0;
  let stalls = 0;
  let finished = false;
  report("enviando", 0, 1);

  while (!finished) {
    ensureNotAborted(signal);
    const end = Math.min(offset + UPLOAD_CHUNK_BYTES, total);
    const chunk = file.slice(offset, end);
    let advanced = false;
    try {
      const result = await put(
        session.upload_url,
        { "Content-Range": contentRangeHeader(offset, end, total) },
        chunk,
        signal,
      );
      if (result.status === 200 || result.status === 201) {
        finished = true;
        offset = total;
        advanced = true;
      } else if (result.status === 308) {
        const received = receivedFromRange(result.range);
        offset = received != null && received >= offset ? received : end;
        advanced = true;
      } else if (result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429) {
        if (result.status === 404 || result.status === 410) {
          throw new UploadError("A sessão de envio expirou. Comece o envio de novo.");
        }
        // 4xx desconhecido: confere antes de desistir.
      }
    } catch (error) {
      if (error instanceof UploadError) throw error;
      ensureNotAborted(signal);
      // Rede caiu ou a resposta do Google foi bloqueada: o pedaço pode ter chegado. A conferência decide.
    }

    if (!finished && !advanced) {
      report("conferindo", offset, stalls + 1);
      const check = await api.completeVideoUpload(session.upload_id, null);
      if (check.status === "incompleto") {
        const received = Math.max(0, Math.min(check.received ?? 0, total));
        if (received > offset) {
          offset = received;
          stalls = 0;
        } else {
          stalls += 1;
          if (stalls >= maxStalls) {
            throw new UploadError(
              "O envio não avançou. Confira a internet e tente de novo: o que já foi enviado é aproveitado.",
              true,
            );
          }
          await wait(backoff(stalls));
        }
      } else {
        finished = true;
        offset = total;
      }
    } else if (!finished && offset >= total) {
      // Último pedaço respondeu 308 de forma estranha: a conferência fecha a conta.
      finished = true;
    }
    report("enviando", offset, stalls + 1);
  }

  ensureNotAborted(signal);
  report("registrando", total, 1);
  let last = await api.completeVideoUpload(session.upload_id, note ?? null);
  // O arquivo pode demorar um instante para o Drive fechar; confere de novo antes de dizer "incompleto".
  let guard = 0;
  while (last.status === "incompleto" && guard < 3) {
    guard += 1;
    await wait(backoff(guard));
    last = await api.completeVideoUpload(session.upload_id, note ?? null);
  }
  if (last.status === "incompleto") throw new UploadError("O Drive ainda não confirmou o arquivo inteiro. Tente de novo.", true);

  let checks = 0;
  while (last.status === "processando" && checks < maxChecks) {
    checks += 1;
    report("processando", total, checks);
    await wait(5000);
    ensureNotAborted(signal);
    last = await api.completeVideoUpload(session.upload_id, note ?? null);
  }
  report(last.status === "registrada" ? "pronto" : "processando", total, 1);
  return { status: last.status === "registrada" ? "registrada" : "processando", response: last };
}
