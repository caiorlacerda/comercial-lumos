# fluxo-api: o acesso dos bots Vitru, Shopee, Criação, Pós-produção e Produção

Cada bot tem um login próprio (papel `revisor`, fora da equipe interna) e só age por esta API. O login não lê nem grava
nada direto no banco. O vínculo login → bot fica em `bot_contas`; sem vínculo, a API responde 403.

## Como chamar

1. Login: `POST {SUPABASE_URL}/auth/v1/token?grant_type=password` com o header `apikey: {chave pública}` e o corpo
   `{"email": "...", "password": "..."}`. Guarde o `access_token` (vale cerca de 1 hora).
2. Ação: `POST {SUPABASE_URL}/functions/v1/fluxo-api` com `apikey`, `Authorization: Bearer {access_token}` e o corpo
   `{"acao": "...", ...}`.

E-mail e senha ficam só no Vault do bot. Nunca em conversa, comentário, log ou neste repositório (ele é público).

## Ações de todos

| Ação | Campos | O que faz |
|---|---|---|
| `minhas_pendencias` | | Avisos do vigia ainda abertos para este bot |
| `listar_projetos` | | Projetos ativos ao alcance do bot |
| `ler_projeto` | `project_id` | Projeto e equipe |
| `listar_tarefas` | `project_id`, `incluir_concluidas` | Tarefas do projeto |
| `ler_tarefa` | `task_id` | Tarefa, comentários e vídeos |
| `listar_pessoas` | | Equipe ativa, com os ids |
| `listar_roteiros` | `project_id` | Roteiros e o status de cada um |
| `listar_diarias` | `project_id`, `de`, `ate` | Diárias de hoje em diante, com a escala |
| `ler_ordem_do_dia` | `diaria_id` | Ordem do dia da diária |
| `criar_tarefa` | `project_id`, `titulo`, `descricao`, `prioridade`, `data_inicio`, `data_fim`, `responsavel_id` | Cria na fila |
| `editar_tarefa` | `task_id` e os mesmos campos | Descrição só se estiver vazia |
| `mover_tarefa` | `task_id`, `status` | `na_fila`, `roteiro`, `captacao`, `em_progresso`, `revisao_interna`, `alteracoes`, `pausado` |
| `comentar_tarefa` | `task_id`, `texto` | O nome do bot entra sozinho no começo |

Datas: `AAAA-MM-DD`. Horas: `HH:MM`. Prioridade: `baixa`, `media`, `alta`.

## Ações só da Produção

| Ação | Campos | O que faz |
|---|---|---|
| `editar_diaria` | `diaria_id`, `hora_inicio`, `hora_fim`, `local`, `descricao` | Não muda a data |
| `escalar_pessoa` | `diaria_id`, `user_id`, `funcao` | Só gente da equipe; para se a pessoa já está em outra diária no dia |
| `criar_ordem_do_dia` | `diaria_id` | Nasce como rascunho, com data, hora, local e escala da diária |
| `editar_ordem_do_dia` | `diaria_id`, `clima`, `hora_inicio`, `hora_fim`, `acrescentar_plano`, `acrescentar_equipe` | Só rascunho; acrescenta, nunca tira linha |

`acrescentar_plano`: lista de `{inicio, fim, descricao, responsavel, locacao}`. `acrescentar_equipe`: lista de `{nome, funcao}`.

## O que fica com uma pessoa

Concluir tarefa, mandar para o cliente, prazo combinado com o cliente, data de diária, escalar freela (gera cobrança),
tirar alguém da escala, aprovar ordem do dia, apagar qualquer coisa e tudo de orçamento, custo, contrato e financeiro.
Tarefa com vídeo também: a etapa dela segue a revisão do vídeo.

## Respostas de recusa

`campo_desconhecido` e `campo_invalido` dizem qual campo. `acao_nao_permitida` (403): a ação não é deste bot.
`*_mudou_no_meio` (409): alguém mexeu; leia de novo antes de tentar. `limite_por_hora` (429): 60 gravações por hora; pare e
avise uma pessoa. Nas outras recusas 409, não insista: comente na tarefa ou peça a uma pessoa.

Aviso `agenda_google_nao_atualizada`: a diária mudou na Lulu, mas o evento do Google só muda quando alguém salva a diária.

## Ligar um bot

1. Criar o login no painel do Supabase (Authentication) com a senha definida por uma pessoa.
2. Cadastrar em `app_users` (papel `revisor`, `hidden = true`) e em `bot_contas`.
3. Guardar e-mail e senha no Vault do bot.

Para desligar: tela Equipe, cartão do bot, **Desativar**. Tudo o que os bots gravam fica em `bot_acoes`.
