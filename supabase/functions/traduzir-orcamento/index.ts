// supabase/functions/traduzir-orcamento/index.ts
//
// Traduz os textos de um orçamento (português do Brasil → inglês americano) com Claude,
// para o PDF da proposta em inglês. O app guarda o resultado depois que a pessoa REVISA;
// o PDF nunca chama esta função. Chamada autenticada (JWT); qualquer funcionário ATIVO
// pode chamar. Usa a mesma ANTHROPIC_API_KEY do extract-receipt.
//
// Diferente do extract-receipt, falha de verdade: erro da IA, resposta incompleta ou
// pedido inválido voltam como { error } com status 4xx/5xx — o app mostra a mensagem,
// em vez de "vazio com 200" (que mascararia uma tradução que não aconteceu).
//
// Deploy: supabase functions deploy traduzir-orcamento   (com verificação de JWT, o padrão)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { LIMITES, MODELO, definirPropriedade, dividirEmLotes, lerResposta, montarCorpo, validarPedido } from "./core.ts"
import type { PedidoItem } from "./core.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

/** Falha de uma chamada à IA: carrega o status e a mensagem que vão ao app. */
class ErroTraducao extends Error {
  status: number
  mensagem: string
  /** A IA respondeu sem chamar a ferramenta: vale uma nova tentativa. */
  semFerramenta: boolean
  constructor(status: number, mensagem: string, semFerramenta = false) {
    super(mensagem)
    this.status = status
    this.mensagem = mensagem
    this.semFerramenta = semFerramenta
  }
}

/** Folga mínima (ms) do prazo total para ainda valer uma nova tentativa. */
const FOLGA_MINIMA_RETENTATIVA_MS = 15000

/**
 * Traduz um lote. Se a IA responder sem chamar a ferramenta (tool_choice 'auto' não garante),
 * tenta UMA vez mais com o mesmo corpo, respeitando o prazo total; qualquer outra falha é imediata.
 */
async function traduzirLoteComRetentativa(lote: PedidoItem[], ANTHROPIC_API_KEY: string, limite: number): Promise<Record<string, string>> {
  const timeoutDe = () => Math.min(LIMITES.timeoutPorChamadaMs, limite - Date.now())
  try {
    return await traduzirLote(lote, ANTHROPIC_API_KEY, timeoutDe())
  } catch (e) {
    if (!(e instanceof ErroTraducao) || !e.semFerramenta) throw e
    if (limite - Date.now() < FOLGA_MINIMA_RETENTATIVA_MS) {
      throw new ErroTraducao(504, 'A tradução demorou demais. Traduza menos textos de cada vez.')
    }
    console.error('traduzir-orcamento: IA respondeu sem a ferramenta, tentando de novo')
    return await traduzirLote(lote, ANTHROPIC_API_KEY, timeoutDe())
  }
}

/** Uma chamada à Anthropic para um lote. Devolve as traduções ou lança ErroTraducao. */
async function traduzirLote(lote: PedidoItem[], ANTHROPIC_API_KEY: string, timeoutMs: number): Promise<Record<string, string>> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    let resp: Response
    try {
      resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify(montarCorpo(lote)),
      })
    } catch (e) {
      console.error('traduzir-orcamento: falha de rede com a Anthropic', e)
      throw new ErroTraducao(502, 'Não consegui falar com o serviço de tradução. Tente de novo.')
    }
    if (!resp.ok) {
      console.error('traduzir-orcamento: Anthropic respondeu', resp.status, (await resp.text().catch(() => '')).slice(0, 300))
      if (resp.status === 429 || resp.status === 529) {
        throw new ErroTraducao(502, 'O serviço de tradução está ocupado. Tente de novo em instantes.')
      }
      throw new ErroTraducao(502, 'O serviço de tradução recusou o pedido. Tente de novo.')
    }
    const lido = lerResposta(await resp.json().catch(() => null), lote.map((i) => i.id))
    if (!lido.ok) throw new ErroTraducao(502, lido.erro, lido.semFerramenta === true)
    return lido.traducoes
  } finally {
    clearTimeout(timer)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
    const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? ''

    // 1. Autoriza: qualquer funcionário ativo.
    try {
      const authHeader = req.headers.get('Authorization') ?? ''
      if (!authHeader) return json({ error: 'Não autenticado.' }, 401)
      const callerClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } })
      const { data: { user: caller } } = await callerClient.auth.getUser()
      if (!caller) return json({ error: 'Sessão inválida.' }, 401)
      const { data: callerProfile } = await callerClient
        .from('app_users').select('id, status, role').eq('auth_user_id', caller.id).single()
      if (!callerProfile || callerProfile.status !== 'ativo') return json({ error: 'Usuário inativo.' }, 403)
      if (callerProfile.role === 'freela' || callerProfile.role === 'revisor') return json({ error: 'sem_permissao' }, 403)
    } catch (authErr) {
      console.error('traduzir-orcamento: erro de autenticação', authErr)
      return json({ error: 'Sessão inválida.' }, 401)
    }

    if (!ANTHROPIC_API_KEY) {
      console.error('traduzir-orcamento: ANTHROPIC_API_KEY ausente')
      return json({ error: 'Tradução indisponível no momento.' }, 502)
    }

    // 2. Valida o pedido.
    const corpo = await req.json().catch(() => null)
    const pedido = validarPedido(corpo)
    if (!pedido.ok) return json({ error: pedido.erro }, 400)

    // 3. Traduz em lotes, em ondas de LIMITES.concorrencia chamadas em paralelo, dentro de um prazo total.
    const limite = Date.now() + LIMITES.prazoTotalMs
    const lotes = dividirEmLotes(pedido.itens)
    const traducoes: Record<string, string> = {}
    try {
      for (let i = 0; i < lotes.length; i += LIMITES.concorrencia) {
        const restante = limite - Date.now()
        if (restante < 15000) {
          return json({ error: 'A tradução demorou demais. Traduza menos textos de cada vez.' }, 504)
        }
        const onda = lotes.slice(i, i + LIMITES.concorrencia)
        // Promise.all rejeita com o primeiro erro de uma onda: falha rápido, sem esperar as outras.
        const resultados = await Promise.all(
          onda.map((lote) => traduzirLoteComRetentativa(lote, ANTHROPIC_API_KEY, limite)),
        )
        for (const r of resultados) {
          for (const id of Object.keys(r)) definirPropriedade(traducoes, id, r[id])
        }
      }
    } catch (e) {
      if (e instanceof ErroTraducao) return json({ error: e.mensagem }, e.status)
      throw e
    }

    return json({ traducoes, modelo: MODELO })
  } catch (err) {
    console.error('traduzir-orcamento: erro inesperado', err)
    return json({ error: 'Erro interno.' }, 500)
  }
})
