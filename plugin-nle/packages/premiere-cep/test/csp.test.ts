import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY } from "../csp";

function directive(name: string): string[] {
  const part = CONTENT_SECURITY_POLICY.split(";").map((p) => p.trim()).find((p) => p.startsWith(name + " "));
  return part ? part.split(/\s+/).slice(1) : [];
}

describe("CSP do painel do Premiere", () => {
  it("script e estilo só do próprio pacote ou de blob: (nada de host remoto nem eval)", () => {
    expect(directive("script-src")).toEqual(["'self'", "blob:"]);
    expect(directive("style-src")).toEqual(["'self'", "'unsafe-inline'", "blob:"]);
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-eval");
    expect(directive("default-src")).toEqual(["'none'"]);
  });

  it("connect-src: Supabase, Google e o host do Lulu (loader), sem curinga solto", () => {
    expect(directive("connect-src")).toEqual([
      "'self'",
      "https://*.supabase.co",
      "https://*.googleapis.com",
      "https://app.produtoralumos.com.br",
    ]);
    expect(directive("connect-src")).not.toContain("*");
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("frame-src")).toEqual(["'none'"]);
  });
});
