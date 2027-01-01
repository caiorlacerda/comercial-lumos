# fluxo-api: o acesso dos bots à Lulu

Vitru, Shopee, Criação, Pós-produção, Produção, Gabriella e Financeiro (Rubinho). Cada bot tem um login próprio (papel `revisor`, fora da equipe interna) e só age por esta API. O login não lê nem grava
nada direto no banco. O vínculo login → bot fica em `bot_contas`; sem vínculo, a API responde 403.

## Como chamar

1. Login: `POST {SUPABASE_URL}/auth/v1/token?grant_type=password` com o header `apikey: {chave pública}` e o corpo
   `{"email": "...", "password": "..."}`. Guarde o `access_token` (vale cerca de 1 hora).
2. Ação: `POST {SUPABASE_URL}/functions/v1/fluxo-api` com `apikey`, `Authorization: Bearer {access_token}` e o corpo
   `{"acao": "...", ...}`.

E-mail e senha ficam só no Vault do bot. Nunca em conversa, comentário, log ou neste repositório (ele é público).

## Autonomia e motivo

Os bots fazem o que foi combinado com o cliente e com o time, sem pedir licença. Quando a ação mexe com o cliente, com data,
com contratação ou com dinheiro, mande `motivo`: o que foi combinado, com quem e onde (10 a 1000 letras). Sem acordo claro, não
faça: pergunte a uma pessoa. O motivo e o valor anterior ficam em `bot_acoes`.

Nunca escreva no motivo senha, chave ou dado bancário.

## Ações de todos

| Ação | Campos | Observação |
|---|---|---|
| `minhas_pendencias` | | Avisos do vigia ainda abertos para este bot |
| `listar_projetos` | | Projetos ativos ao alcance do bot |
| `ler_projeto` | `project_id` | |
| `listar_tarefas` | `project_id`, `incluir_concluidas` | |
| `ler_tarefa` | `task_id` | Com comentários e vídeos |
| `listar_pessoas`, `listar_freelas` | | Ids da equipe e dos fornecedores aprovados |
| `listar_roteiros` | `project_id` | |
| `listar_diarias` | `project_id`, `de`, `ate` | De hoje em diante, com a escala |
| `ler_ordem_do_dia` | `diaria_id` | |
| `criar_tarefa` | `project_id`, `titulo`, `descricao`, `prioridade`, `data_inicio`, `data_fim`, `responsavel_id`, `data_entrega_cliente` | Prazo do cliente pede `motivo` |
| `editar_tarefa` | `task_id` e os mesmos campos | Prazo do cliente pede `motivo` |
| `mover_tarefa` | `task_id`, `status` | Entrar ou sair de `revisao_cliente` e `concluido` pede `motivo` |
| `comentar_tarefa` | `task_id`, `texto` | O nome do bot entra sozinho |

Etapas: `na_fila`, `roteiro`, `captacao`, `em_progresso`, `revisao_interna`, `alteracoes`, `pausado`, `revisao_cliente`,
`concluido`. Datas: `AAAA-MM-DD`. Horas: `HH:MM`. Prioridade: `baixa`, `media`, `alta`.

Vitru e Shopee só enxergam os projetos dos clientes deles.

## Só da Produção

| Ação | Campos | Observação |
|---|---|---|
| `editar_diaria` | `diaria_id`, `nome`, `data`, `hora_inicio`, `hora_fim`, `local`, `descricao` | Mudar a data pede `motivo` |
| `escalar_pessoa` | `diaria_id`, `user_id` ou `freela_id`, `funcao` | Freela pede `motivo` e agenda a cobrança da nota |
| `criar_ordem_do_dia` | `diaria_id` | Nasce como rascunho |
| `editar_ordem_do_dia` | `diaria_id`, `clima`, `hora_inicio`, `hora_fim`, `acrescentar_plano`, `acrescentar_equipe` | Só rascunho; acrescenta linhas |

`acrescentar_plano`: lista de `{inicio, fim, descricao, responsavel, locacao}`. `acrescentar_equipe`: lista de `{nome, funcao}`.

## Só do Financeiro

Toda gravação pede `motivo`. As ações registram o que aconteceu; nenhuma movimenta dinheiro.

| Ação | Campos |
|---|---|
| `listar_contas_a_pagar`, `listar_contas_a_receber`, `listar_reembolsos`, `listar_notas` | |
| `listar_custos` | `project_id` |
| `listar_movimentacoes` | `de`, `ate` |
| `editar_conta_a_pagar` | `payable_id`, `description`, `amount`, `due_date`, `category`, `supplier`, `payment_method`, `notes` |
| `marcar_conta_a_pagar` | `payable_id`, `pago` (`true` ou `false`), `pago_em` |
| `lancar_custo`, `editar_custo` | `project_id` ou `cost_id`, `description`, `amount`, `cost_date`, `category`, `supplier`, `payment_method`, `payment_due_date`, `fornecedor_id`, `notes` |
| `marcar_custo` | `cost_id`, `pago`, `pago_em` |
| `editar_recebivel` | `receivable_id`, `description`, `total_amount`, `due_date`, `status` (`aguardando`, `emitir_nf`, `nf_emitida`, `inadimplente`) |
| `registrar_recebimento` | `receivable_id`, `valor`, `recebido_em`, `forma` |
| `decidir_reembolso` | `reimbursement_id`, `status` (`aprovado`, `rejeitado`, `pago`) |
| `editar_nota` | `nota_id`, `valor`, `pagar_em`, `status` |
| `classificar_movimentacao` | `movimentacao_id`, `categoria_despesa`, `categoria`, `project_id`, `notas` |

Uma conta vinculada a custo ou reembolso se marca uma vez só: o banco atualiza os outros.

## O que continua com uma pessoa

Apagar, tirar alguém da escala, aprovar ou mudar ordem do dia já aprovada, recebimento em dólar e orçamento. Vídeo que ainda não
passou na revisão interna não vai para o cliente nem é concluído (`video_ainda_na_revisao`, `video_em_ajuste`): quem libera é o
Revisor ou uma pessoa.

## Respostas de recusa

`campo_desconhecido` e `campo_invalido` dizem qual campo. `acao_nao_permitida` (403): a ação não é deste bot.
`*_mudou_no_meio` (409): alguém mexeu; leia de novo antes de tentar. `limite_por_hora` (429): 60 gravações por hora; pare e
avise uma pessoa. `falta_motivo`: diga o que foi combinado. Nas outras recusas 409, não insista: comente na tarefa ou peça a uma pessoa.

Aviso `agenda_google_nao_atualizada`: a diária mudou na Lulu, mas o evento do Google só muda quando alguém salva a diária.

## Ligar um bot

1. Criar o login no painel do Supabase (Authentication) com a senha definida por uma pessoa.
2. Cadastrar em `app_users` (papel `revisor`, `hidden = true`) e em `bot_contas`.
3. Guardar e-mail e senha no Vault do bot.

Para desligar: tela Equipe, cartão do bot, **Desativar**. Tudo o que os bots gravam fica em `bot_acoes`.
