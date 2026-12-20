"use strict";
// Ponte segura entre o painel (renderer, sem Node) e o processo principal. O painel só enxerga window.luluResolve.
// Nada de require/fs/ipcRenderer no painel: só estas funções, cada uma ligada a um canal da lista branca do main.js.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("luluResolve", {
  isResolve: true,
  /** Uma chamada da lista branca da API do Resolve. Devolve o envelope { ok, data } | { ok: false, error }. */
  call: (method, args) => ipcRenderer.invoke("lulu:resolve:call", { method: method, args: args }),
  /** Abre no navegador padrão a tela de autorização (só https://app.produtoralumos.com.br/plugin/conectar). */
  openExternal: (url) => ipcRenderer.invoke("lulu:open-external", url),
  /** Diálogo do sistema para escolher a pasta dos PNGs. Devolve { ok, data: { token, name } | null } (nunca o caminho completo). */
  chooseExportFolder: () => ipcRenderer.invoke("lulu:choose-export-folder"),
  /** Grava um PNG (base64 puro) na pasta escolhida nesta sessão. Devolve { ok, data: { fileName } } com o nome final (nunca sobrescreve). */
  savePngFile: (folderToken, fileName, base64) =>
    ipcRenderer.invoke("lulu:save-png-file", { folderToken: folderToken, fileName: fileName, base64: base64 }),
});
