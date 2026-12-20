interface CepUtil {
  openURLInDefaultBrowser?: (url: string) => void;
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
  cep?: { util?: CepUtil };
  CSInterface?: new () => CSInterfaceHost;
}
