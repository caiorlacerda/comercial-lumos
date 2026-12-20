interface CepUtil {
  openURLInDefaultBrowser?: (url: string) => void;
}

/** Subconjunto de `window.cep.fs` (CEP 6+) que o painel usa. Erros vêm em `err`, nunca como exceção. */
interface CepFs {
  readonly NO_ERROR: number;
  readonly ERR_NOT_FOUND: number;
  showOpenDialog(
    allowMultipleSelection: boolean,
    chooseDirectory: boolean,
    title: string,
    initialPath: string,
    fileTypes: string[],
  ): { data?: string[]; err: number };
  stat(path: string): { data?: unknown; err: number };
  writeFile(path: string, data: string, encoding?: string): { err: number };
}

interface CepEncoding {
  readonly Base64: string;
  readonly UTF8: string;
}

interface AdobeCep {
  evalScript(script: string, callback: (result: string) => void): void;
  getHostEnvironment(): string;
  getSystemPath(pathType: string): string;
  openURLInDefaultBrowser?: (url: string) => void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

interface CSInterfaceHost {
  evalScript(script: string, callback: (result: string) => void): void;
  openURLInDefaultBrowser(url: string): void;
  getSystemPath(pathType: string): string;
}

interface Window {
  __adobe_cep__?: AdobeCep;
  cep?: { util?: CepUtil; fs?: CepFs; encoding?: CepEncoding };
  CSInterface?: new () => CSInterfaceHost;
}
