// Ponte SeaTalk -> bot Shopee. Autentica pela assinatura do SeaTalk: sha256(corpo + signing secret), hex minúsculo.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

async function assinaturaOk(corpo: Uint8Array, segredo: string, recebida: string) {
  const s = new TextEncoder().encode(segredo);
  const tudo = new Uint8Array(corpo.length + s.length);
  tudo.set(corpo); tudo.set(s, corpo.length);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", tudo));
  const hex = Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
  if (hex.length !== recebida.length) return false;
  let d = 0;
  for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ recebida.charCodeAt(i);
  return d === 0;
}

const ACEITOS = new Set(["new_mentioned_message_received_from_group_chat", "new_message_received_from_thread", "message_from_bot_subscriber"]);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "metodo" }, 405);
  const segredo = Deno.env.get("SEATALK_SIGNING_SECRET");
  if (!segredo) return json({ erro: "nao_configurado" }, 503);
  const corpo = new Uint8Array(await req.arrayBuffer());
  if (corpo.length > 200_000) return json({ erro: "grande_demais" }, 413);
  if (!(await assinaturaOk(corpo, segredo, (req.headers.get("signature") ?? "").toLowerCase()))) return json({ erro: "assinatura" }, 401);

  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = JSON.parse(new TextDecoder().decode(corpo)); } catch { return json({ erro: "json" }, 400); }
  if (b.event_type === "event_verification") return json({ seatalk_challenge: b.event?.seatalk_challenge });
  if (!ACEITOS.has(b.event_type)) return json({ ok: true });

  const m = b.event?.message ?? {};
  const autor = m.sender ?? b.event ?? {};
  if (m.sender?.sender_type && m.sender.sender_type !== 1) return json({ ok: true });
  const texto = m.text?.plain_text ?? m.text?.content ?? `[mensagem do tipo ${m.tag ?? "desconhecido"}]`;
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error } = await db.rpc("fluxo_receber_mensagem", {
    p_bot: "shopee", p_canal: "seatalk", p_mensagem_id: String(b.event_id ?? m.message_id),
    p_autor: String(autor.email || autor.seatalk_id || "desconhecido"), p_texto: String(texto),
    p_contexto: { group_id: b.event?.group_id ?? null, thread_id: m.thread_id ?? null, message_id: m.message_id ?? null, employee_code: autor.employee_code ?? null, enviada_em: m.message_sent_time ?? b.timestamp ?? null },
  });
  if (error) { console.error("fluxo_receber_mensagem", error.code); return json({ erro: "fila" }, 500); }
  return json({ ok: true });
});
