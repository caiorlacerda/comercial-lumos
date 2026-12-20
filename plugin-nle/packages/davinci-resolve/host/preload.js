"use strict";
// Ponte segura entre o painel (renderer, sem Node) e o processo principal. O painel só enxerga window.luluResolve.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("luluResolve", {
  isResolve: true,
  /** Uma chamada da lista branca da API do Resolve. Devolve o envelope { ok, data } | { ok: false, error }. */
  call: (method, args) => ipcRenderer.invoke("lulu:resolve:call", { method: method, args: args }),
  /** Abre no navegador padrão a tela de autorização (só https://app.produtoralumos.com.br/plugin/conectar). */
  openExternal: (url) => ipcRenderer.invoke("lulu:open-external", url),
});
