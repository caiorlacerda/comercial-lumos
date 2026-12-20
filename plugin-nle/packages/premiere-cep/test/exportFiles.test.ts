import { describe, expect, it, vi } from "vitest";
import {
  DOWNLOAD_FOLDER_NAME,
  DOWNLOAD_TOKEN,
  createCepPngExporter,
  createDownloadPngExporter,
  createPngExporter,
  fileNameProblem,
  folderBaseName,
  joinPath,
  withCollisionSuffix,
  type CepFsLike,
} from "../src/exportFiles";

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHk4xYgAAAABJRU5ErkJggg==";

interface FsOptions {
  dialog?: { data?: string[]; err: number };
  existing?: string[];
  statErr?: number;
  writeErr?: number;
}

function makeFs(options: FsOptions = {}) {
  const existing = new Set(options.existing ?? []);
  const written: Array<{ path: string; data: string; encoding: string | undefined }> = [];
  const fs: CepFsLike & { written: typeof written; dialog: ReturnType<typeof vi.fn> } = {
    NO_ERROR: 0,
    ERR_NOT_FOUND: 3,
    written,
    dialog: vi.fn(() => options.dialog ?? { data: ["/Users/ana/Projetos/PNGs da revisão"], err: 0 }),
    showOpenDialog(...args) {
      return fs.dialog(...args) as { data?: string[]; err: number };
    },
    stat(path) {
      if (options.statErr !== undefined) return { err: options.statErr };
      return existing.has(path) ? { data: {}, err: 0 } : { err: 3 };
    },
    writeFile(path, data, encoding) {
      if (options.writeErr) return { err: options.writeErr };
      written.push({ path, data, encoding });
      existing.add(path);
      return { err: 0 };
    },
  };
  return fs;
}

describe("fileNameProblem", () => {
  it("aceita nomes comuns", () => {
    for (const name of ["00-01-12-04_ana-corte.png", "a.PNG", "x".repeat(116) + ".png"]) {
      expect(fileNameProblem(name)).toBeNull();
    }
  });

  it("recusa nomes inválidos", () => {
    const bad: unknown[] = [
      "",
      undefined,
      42,
      "foto.jpg",
      "foto",
      ".png",
      ".oculto.png",
      "a/b.png",
      "a\\b.png",
      "../a.png",
      "a..b.png",
      "a\u0000b.png",
      "a\nb.png",
      "a\u007fb.png",
      "a:b.png",
      "x".repeat(117) + ".png",
    ];
    for (const name of bad) expect(fileNameProblem(name), String(name)).not.toBeNull();
  });
});

describe("caminhos", () => {
  it("folderBaseName devolve só o último segmento", () => {
    expect(folderBaseName("/Users/ana/Projetos/PNGs")).toBe("PNGs");
    expect(folderBaseName("C:\\Users\\ana\\PNGs\\")).toBe("PNGs");
    expect(folderBaseName("C:/Users/ana/PNGs/")).toBe("PNGs");
    expect(folderBaseName("/")).toBe("/");
  });

  it("joinPath e sufixo de colisão", () => {
    expect(joinPath("/a/b/", "x.png")).toBe("/a/b/x.png");
    expect(joinPath("C:/a", "x.png")).toBe("C:/a/x.png");
    expect(withCollisionSuffix("x.png", 1)).toBe("x.png");
    expect(withCollisionSuffix("x.png", 3)).toBe("x-3.png");
  });
});

describe("exportador do CEP", () => {
  it("chooseFolder chama o diálogo de pasta única e devolve token e nome", async () => {
    const fs = makeFs();
    const folder = await createCepPngExporter(fs).chooseFolder();
    expect(fs.dialog).toHaveBeenCalledWith(false, true, "Escolha a pasta dos PNGs", "", []);
    expect(folder).toEqual({ token: "/Users/ana/Projetos/PNGs da revisão", name: "PNGs da revisão" });
  });

  it("cancelar (lista vazia ou ausente) devolve null", async () => {
    expect(await createCepPngExporter(makeFs({ dialog: { data: [], err: 0 } })).chooseFolder()).toBeNull();
    expect(await createCepPngExporter(makeFs({ dialog: { err: 0 } })).chooseFolder()).toBeNull();
  });

  it("erro do diálogo vira mensagem em português", async () => {
    const exporter = createCepPngExporter(makeFs({ dialog: { data: ["/x"], err: 2 } }));
    await expect(exporter.chooseFolder()).rejects.toThrow(/seletor de pastas.*parâmetros inválidos/);
  });

  it("grava com writeFile em Base64 dentro da pasta escolhida", async () => {
    const fs = makeFs();
    const exporter = createCepPngExporter(fs);
    await exporter.savePng({ token: "/pasta/png", name: "png" }, "a.png", PNG_B64);
    expect(fs.written).toEqual([{ path: "/pasta/png/a.png", data: PNG_B64, encoding: "Base64" }]);
  });

  it("usa a codificação recebida (window.cep.encoding.Base64)", async () => {
    const fs = makeFs();
    await createCepPngExporter(fs, "Base64-do-cep").savePng({ token: "/p/", name: "p" }, "a.png", PNG_B64);
    expect(fs.written[0]).toMatchObject({ path: "/p/a.png", encoding: "Base64-do-cep" });
  });

  it("não sobrescreve: usa -2, -3 e devolve o nome gravado em saveUnique", async () => {
    const fs = makeFs({ existing: ["/p/a.png", "/p/a-2.png"] });
    const exporter = createCepPngExporter(fs);
    const result = await exporter.saveUnique({ token: "/p", name: "p" }, "a.png", PNG_B64);
    expect(result.fileName).toBe("a-3.png");
    expect(fs.written.map((entry) => entry.path)).toEqual(["/p/a-3.png"]);
    await exporter.savePng({ token: "/p", name: "p" }, "a.png", PNG_B64);
    expect(fs.written.map((entry) => entry.path)).toEqual(["/p/a-3.png", "/p/a-4.png"]);
  });

  it("nome inválido não chega ao disco", async () => {
    const fs = makeFs();
    const exporter = createCepPngExporter(fs);
    await expect(exporter.savePng({ token: "/p", name: "p" }, "fora..png", PNG_B64)).rejects.toThrow(/\.\./);
    await expect(exporter.savePng({ token: "/p", name: "p" }, "a.jpg", PNG_B64)).rejects.toThrow(/\.png/);
    expect(fs.written).toHaveLength(0);
  });

  it("base64 inválido, vazio ou com prefixo data: é recusado", async () => {
    const fs = makeFs();
    const exporter = createCepPngExporter(fs);
    const folder = { token: "/p", name: "p" };
    await expect(exporter.savePng(folder, "a.png", "")).rejects.toThrow(/vazia/);
    await expect(exporter.savePng(folder, "a.png", `data:image/png;base64,${PNG_B64}`)).rejects.toThrow(/data:/);
    await expect(exporter.savePng(folder, "a.png", "não é base64!")).rejects.toThrow(/base64/);
    expect(fs.written).toHaveLength(0);
  });

  it("pasta sem token (ou a do navegador) é recusada", async () => {
    const exporter = createCepPngExporter(makeFs());
    await expect(exporter.savePng({ token: "", name: "" }, "a.png", PNG_B64)).rejects.toThrow(/Escolha a pasta/);
    await expect(exporter.savePng({ token: DOWNLOAD_TOKEN, name: "x" }, "a.png", PNG_B64)).rejects.toThrow(/Escolha a pasta/);
  });

  it("erro do writeFile vira mensagem clara com o nome do arquivo", async () => {
    const folder = { token: "/p", name: "p" };
    await expect(createCepPngExporter(makeFs({ writeErr: 6 })).savePng(folder, "a.png", PNG_B64)).rejects.toThrow(
      /Não consegui gravar a\.png: sem permissão para gravar/,
    );
    await expect(createCepPngExporter(makeFs({ writeErr: 7 })).savePng(folder, "a.png", PNG_B64)).rejects.toThrow(/sem espaço/);
    await expect(createCepPngExporter(makeFs({ writeErr: 1 })).savePng(folder, "a.png", PNG_B64)).rejects.toThrow(/erro desconhecido/);
    await expect(createCepPngExporter(makeFs({ writeErr: 99 })).savePng(folder, "a.png", PNG_B64)).rejects.toThrow(/código 99/);
  });

  it("erro inesperado do stat (≠ não encontrado) para antes de gravar", async () => {
    const fs = makeFs({ statErr: 4 });
    await expect(createCepPngExporter(fs).savePng({ token: "/p", name: "p" }, "a.png", PNG_B64)).rejects.toThrow(
      /verificar a pasta.*sem permissão para ler/,
    );
    expect(fs.written).toHaveLength(0);
  });
});

describe("exportador por download (navegador)", () => {
  it("chooseFolder devolve a pasta fixa do navegador", async () => {
    const exporter = createDownloadPngExporter({ download: vi.fn() });
    expect(await exporter.chooseFolder()).toEqual({ token: DOWNLOAD_TOKEN, name: DOWNLOAD_FOLDER_NAME });
    expect(DOWNLOAD_FOLDER_NAME).toBe("Downloads do navegador");
  });

  it("savePng baixa os bytes do PNG com o nome pedido", async () => {
    const download = vi.fn();
    const exporter = createDownloadPngExporter({ download });
    await exporter.savePng({ token: DOWNLOAD_TOKEN, name: "x" }, "00-00-01-00_ana.png", PNG_B64);
    expect(download).toHaveBeenCalledTimes(1);
    const [name, bytes] = download.mock.calls[0] as [string, Uint8Array];
    expect(name).toBe("00-00-01-00_ana.png");
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("valida nome e base64 também no download", async () => {
    const download = vi.fn();
    const exporter = createDownloadPngExporter({ download });
    const folder = { token: DOWNLOAD_TOKEN, name: "x" };
    await expect(exporter.savePng(folder, "a/b.png", PNG_B64)).rejects.toThrow();
    await expect(exporter.savePng(folder, "a.png", "")).rejects.toThrow();
    expect(download).not.toHaveBeenCalled();
  });

  it("sem cep.fs, createPngExporter cai no download; com cep.fs usa o disco", async () => {
    const fallback = createPngExporter(undefined);
    expect(await fallback.chooseFolder()).toEqual({ token: DOWNLOAD_TOKEN, name: DOWNLOAD_FOLDER_NAME });
    const fs = makeFs();
    const cep = createPngExporter(fs);
    expect(await cep.chooseFolder()).toMatchObject({ name: "PNGs da revisão" });
  });
});
