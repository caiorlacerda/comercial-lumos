import { useRef, useState } from "react";
import type { LuluClient } from "../api/client";
import type { UploadCompleteResponse } from "../api/types";
import {
  UploadError,
  uploadFile,
  type UploadProgress,
} from "../upload/engine";
import { checkUploadFile, mimeForUpload, nextVersionFileName } from "../upload/versionName";

interface UploadPanelProps {
  client: LuluClient;
  demo: boolean;
  versionId: string;
  currentFileName: string;
  currentVersionNumber: number;
  /** Chamado quando a nova versão aparece na lista do app. */
  onRegistered: (version: NonNullable<UploadCompleteResponse["version"]>) => void;
  onRefreshProjects: () => void;
}

function percent(progress: UploadProgress | null): number {
  if (!progress || progress.totalBytes <= 0) return 0;
  return Math.min(100, Math.floor((progress.sentBytes / progress.totalBytes) * 100));
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes > 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

const PHASE_TEXT: Record<UploadProgress["phase"], string> = {
  enviando: "Enviando para o Drive…",
  conferindo: "Conferindo o que o Drive já recebeu…",
  registrando: "Registrando a versão…",
  processando: "Enviado. A Lulu está registrando a versão…",
  pronto: "Pronto.",
};

export function UploadPanel(props: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sessionRef = useRef<{ fileKey: string; session: Awaited<ReturnType<LuluClient["initVideoUpload"]>> } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const fileKey = file ? `${file.name}:${file.size}:${file.lastModified}` : "";
  const suggested = file ? nextVersionFileName(props.currentFileName, props.currentVersionNumber, file.name) : null;

  function pick(next: File | null) {
    setDone(null);
    setError(null);
    setRetryable(false);
    setProgress(null);
    sessionRef.current = null;
    if (!next) {
      setFile(null);
      return;
    }
    const check = checkUploadFile(next);
    if (!check.ok) {
      setFile(null);
      setError(check.message);
      return;
    }
    setFile(next);
  }

  async function send() {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    setRetryable(false);
    setDone(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (props.demo) {
        setProgress({ phase: "pronto", sentBytes: file.size, totalBytes: file.size, attempt: 1 });
        setDone("Modo demonstração: nada foi enviado.");
        return;
      }
      // Reaproveita a sessão do Drive se o envio caiu no meio: o que já subiu não sobe de novo.
      let entry = sessionRef.current;
      if (!entry || entry.fileKey !== fileKey) {
        const session = await props.client.initVideoUpload({
          video_version_id: props.versionId,
          file_name: file.name,
          mime_type: mimeForUpload(file),
          size_bytes: file.size,
        });
        entry = { fileKey, session };
        sessionRef.current = entry;
      }
      const outcome = await uploadFile({
        api: props.client,
        session: entry.session,
        file,
        note,
        signal: controller.signal,
        onProgress: setProgress,
      });
      sessionRef.current = null;
      props.onRefreshProjects();
      if (outcome.status === "registrada" && outcome.response.version) {
        setDone(`Nova versão v${String(outcome.response.version.numero).padStart(2, "0")} registrada.`);
        props.onRegistered(outcome.response.version);
      } else {
        setDone("Vídeo enviado. A nova versão aparece em até 3 minutos.");
      }
      setFile(null);
      setNote("");
      if (inputRef.current) inputRef.current.value = "";
    } catch (reason) {
      const text = reason instanceof Error && reason.message ? reason.message : "O envio falhou.";
      setError(text);
      setRetryable(reason instanceof UploadError ? reason.retryable : true);
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  return (
    <section className="lulu-tool" aria-label="Enviar nova versão">
      <h3>Enviar nova versão</h3>
      <p>
        Manda um MP4 ou MOV para o Drive da Lulu como a próxima versão de “{props.currentFileName}”. O vídeo vai direto para o Drive e a Lulu
        registra sozinha.
      </p>
      <label className="lulu-field">
        <span>Arquivo (MP4 ou MOV)</span>
        <input
          ref={inputRef}
          type="file"
          accept=".mp4,.mov,video/mp4,video/quicktime"
          disabled={busy}
          onChange={(event) => pick(event.target.files?.[0] ?? null)}
        />
      </label>
      {file ? (
        <p>
          {file.name} · {megabytes(file.size)}
          {suggested ? ` · deve virar ${suggested}` : ""}
        </p>
      ) : null}
      <label className="lulu-field">
        <span>Nota da versão (opcional)</span>
        <textarea rows={2} value={note} maxLength={2000} disabled={busy} onChange={(event) => setNote(event.target.value)} />
      </label>
      {progress && busy ? (
        <div>
          <div className="lulu-progress" role="progressbar" aria-valuenow={percent(progress)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${percent(progress)}%` }} />
          </div>
          <p role="status">
            {PHASE_TEXT[progress.phase]} {progress.phase === "enviando" ? `${percent(progress)}%` : ""}
          </p>
        </div>
      ) : null}
      <div className="lulu-actions">
        <button type="button" className="lulu-button" disabled={!file || busy} onClick={() => void send()}>
          {busy ? "Enviando…" : retryable && sessionRef.current ? "Tentar de novo" : "Enviar nova versão"}
        </button>
        {busy ? (
          <button type="button" className="lulu-ghost" onClick={() => abortRef.current?.abort()}>
            Cancelar
          </button>
        ) : null}
      </div>
      {done ? <p role="status">{done}</p> : null}
      {error ? (
        <p className="lulu-banner" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
