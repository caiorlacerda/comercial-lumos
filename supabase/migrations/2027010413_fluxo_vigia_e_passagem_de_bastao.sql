-- Já aplicada em produção em 01/01/2027 (versão 20270101012450). Este arquivo só traz para o repositório o que está no ar.

-- Fluxo com bots: vigia de prazos + passagem de bastão. Só acrescenta; nenhum gatilho em tabela existente.
create table public.fluxo_bots (
  chave text primary key, nome text not null, ativo boolean not null default false,
  responsavel_id uuid references public.app_users(id) on delete set null,
  ligado_em timestamptz, updated_at timestamptz not null default now());
create table public.fluxo_contas (
  client_id uuid primary key references public.clients(id) on delete cascade,
  bot text not null references public.fluxo_bots(chave));
create table public.fluxo_feriados (dia date primary key, nome text not null);
create table public.fluxo_eventos (
  id uuid primary key default gen_random_uuid(),
  bot text not null references public.fluxo_bots(chave),
  classe text not null check (classe in ('condicao','passagem')),
  tipo text not null, chave text not null,
  prioridade int not null default 2,
  project_id uuid references public.projects(id) on delete cascade,
  titulo text not null, detalhe jsonb not null default '{}'::jsonb, link text,
  criado_em timestamptz not null default now(),
  request_id bigint, enviado_em timestamptz, entregue_em timestamptz,
  tentativas int not null default 0, erro text,
  escalado_em timestamptz, resolvido_em timestamptz);
create unique index fluxo_eventos_condicao_aberta on public.fluxo_eventos (bot, chave) where classe='condicao' and resolvido_em is null;
create unique index fluxo_eventos_passagem_unica on public.fluxo_eventos (bot, chave) where classe='passagem';
create index fluxo_eventos_abertos on public.fluxo_eventos (bot, criado_em) where resolvido_em is null;
create index fluxo_eventos_projeto on public.fluxo_eventos (project_id);

alter table public.fluxo_bots enable row level security;
alter table public.fluxo_contas enable row level security;
alter table public.fluxo_feriados enable row level security;
alter table public.fluxo_eventos enable row level security;
create policy "equipe le" on public.fluxo_bots for select to authenticated using ((select is_equipe_interna()));
create policy "equipe le" on public.fluxo_contas for select to authenticated using ((select is_equipe_interna()));
create policy "equipe le" on public.fluxo_feriados for select to authenticated using ((select is_equipe_interna()));
create policy "equipe le" on public.fluxo_eventos for select to authenticated using ((select is_equipe_interna()));
revoke all on public.fluxo_bots, public.fluxo_contas, public.fluxo_feriados, public.fluxo_eventos from anon;
revoke insert, update, delete, truncate on public.fluxo_bots, public.fluxo_contas, public.fluxo_feriados, public.fluxo_eventos from authenticated;

insert into public.fluxo_bots (chave, nome, responsavel_id)
select b.chave, b.nome, (select id from public.app_users u where u.full_name = b.pessoa and u.status='ativo' limit 1)
from (values ('vitru','Vitru','Ariella Cordes'),('shopee','Shopee','Ariella Cordes'),('gabriella','Gabriella Miranda','Ariella Cordes'),
 ('criacao','Criação','Tawany Rein'),('producao','Produção','Carol Garcia'),('pos','Pós-produção','Tawany Rein'),
 ('rubinho','Rubinho Pontes','Vinicius Ankerkrone')) b(chave,nome,pessoa);
insert into public.fluxo_contas (client_id, bot)
select id, case when name='Vitru' then 'vitru' else 'shopee' end from public.clients where name in ('Vitru','Shopee','SPX Express');
insert into public.fluxo_feriados values ('2027-01-01','Confraternização Universal'),('2027-03-26','Sexta-feira Santa'),('2027-04-21','Tiradentes'),
 ('2027-05-01','Dia do Trabalho'),('2027-09-07','Independência'),('2027-10-12','Nossa Senhora Aparecida'),('2027-11-02','Finados'),
 ('2027-11-15','Proclamação da República'),('2027-11-20','Consciência Negra'),('2027-12-25','Natal');

create function public.fluxo_dia_util(d date) returns boolean language sql stable set search_path to 'public' as $$
  select extract(isodow from d) < 6 and not exists (select 1 from fluxo_feriados where dia = d) $$;
create function public.fluxo_dias_uteis_desde(t timestamptz, agora timestamptz) returns int language sql stable set search_path to 'public' as $$
  select count(*)::int from generate_series((t at time zone 'America/Sao_Paulo')::date + 1, (agora at time zone 'America/Sao_Paulo')::date, interval '1 day') g
  where public.fluxo_dia_util(g::date) $$;

create function public.fluxo_detectar(p_agora timestamptz default now()) returns int
language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  hoje date := (p_agora at time zone 'America/Sao_Paulo')::date;
  prox date; n int;
begin
  select min(g::date) into prox from generate_series(hoje+1, hoje+10, interval '1 day') g where fluxo_dia_util(g::date);
  drop table if exists pg_temp.fx;
  create temp table fx (bot text, tipo text, chave text, prioridade int, project_id uuid, titulo text, detalhe jsonb, link text) on commit drop;

  create temp table fx_proj on commit drop as
    select p.id, p.name, coalesce(c.name,'') cliente, coalesce(fc.bot,'gabriella') conta
    from projects p left join clients c on c.id=p.client_id left join fluxo_contas fc on fc.client_id=p.client_id where p.status='ativo';
  create temp table fx_task on commit drop as
    select t.id, t.titulo, t.status, t.data_fim, t.responsavel_id, t.responsavel_freela_id, t.updated_at, p.id pid, p.name pname, p.conta,
      coalesce((select to_jsonb(x)->>'nome' from task_tipos x where x.id=t.tipo_id),'') tipo,
      coalesce((select max(a.created_at) from task_activity a where a.task_id=t.id and a.action='status' and a.new_value=t.status), t.updated_at) desde
    from project_tasks t join fx_proj p on p.id=t.project_id where t.deleted_at is null and t.status not in ('concluido','pausado');

  insert into fx select conta,'tarefa_vencida','venc:'||id||':'||data_fim,1,pid,titulo||' venceu em '||to_char(data_fim,'DD/MM'),
    jsonb_build_object('task_id',id,'projeto',pname,'status',status,'prazo',data_fim),'/producao/projetos?projectId='||pid||'&taskId='||id
    from fx_task where data_fim < hoje;
  insert into fx select conta,'tarefa_vence','vence:'||id||':'||data_fim,2,pid,titulo||' vence em '||to_char(data_fim,'DD/MM'),
    jsonb_build_object('task_id',id,'projeto',pname,'status',status,'prazo',data_fim),'/producao/projetos?projectId='||pid||'&taskId='||id
    from fx_task where data_fim in (hoje, prox) and status <> 'revisao_cliente';
  insert into fx select conta,'tarefas_incompletas','incompl:'||pid,3,pid,pname||': '||count(*)||' tarefas sem prazo ou sem responsável',
    jsonb_build_object('projeto',pname,'sem_prazo',count(*) filter (where data_fim is null),
      'sem_responsavel',count(*) filter (where responsavel_id is null and responsavel_freela_id is null),
      'exemplos',(array_agg(titulo order by titulo))[1:10]),'/producao/projetos?projectId='||pid
    from fx_task where status <> 'revisao_cliente' and (data_fim is null or (responsavel_id is null and responsavel_freela_id is null)) group by conta,pid,pname;
  insert into fx select conta,'cliente_sem_resposta','cli:'||pid,2,pid,pname||': '||count(*)||' itens com o cliente há mais de 2 dias úteis',
    jsonb_build_object('projeto',pname,'mais_antigo',min(desde),'itens',(array_agg(titulo order by desde))[1:15]),'/producao/projetos?projectId='||pid
    from fx_task where status='revisao_cliente' and fluxo_dias_uteis_desde(desde,p_agora) > 2 group by conta,pid,pname;
  insert into fx select 'pos','ajuste_parado','ajuste:'||pid,1,pid,pname||': '||count(*)||' ajustes parados há mais de 1 dia útil',
    jsonb_build_object('projeto',pname,'mais_antigo',min(desde),'itens',(array_agg(titulo order by desde))[1:15]),'/producao/projetos?projectId='||pid
    from fx_task where status='alteracoes' and tipo <> 'Roteiro' and fluxo_dias_uteis_desde(desde,p_agora) > 1 group by pid,pname;
  insert into fx select 'criacao','roteiro_parado','rotparado:'||p.id,2,p.id,p.name||': '||count(*)||' roteiros parados em revisão interna ou ajuste',
    jsonb_build_object('projeto',p.name,'revisao_interna',count(*) filter (where r.status='revisao_interna'),'ajustes',count(*) filter (where r.status='ajustes'),
      'itens',(array_agg(r.nome order by r.updated_at))[1:15]),'/producao/projetos?projectId='||p.id
    from project_roteiros r join fx_proj p on p.id=r.project_id
    where r.status in ('revisao_interna','ajustes') and fluxo_dias_uteis_desde(r.updated_at,p_agora) > 1 group by p.id,p.name;
  insert into fx select 'producao',x.tipo,x.tipo||':'||d.id||':'||d.data,case when d.data-hoje<=2 then 1 else 2 end,p.id,
      d.nome||' ('||to_char(d.data,'DD/MM')||'): '||x.msg,
      jsonb_build_object('diaria_id',d.id,'projeto',p.name,'cliente',p.cliente,'data',d.data,'hora',d.hora_inicio,'local',d.local),'/producao/projetos?projectId='||p.id
    from project_diarias d join fx_proj p on p.id=d.project_id
    cross join lateral (select count(*) eq, count(*) filter (where confirmado_em is null) nc from diaria_members m where m.diaria_id=d.id) m
    cross join lateral (values ('diaria_sem_equipe','sem equipe escalada', m.eq=0 and d.data<=hoje+7),
      ('diaria_sem_confirmacao','falta confirmar parte da equipe', m.nc>0 and d.data<=hoje+2),
      ('diaria_sem_od','sem ordem do dia', d.data<=hoje+3 and not exists (select 1 from ordens_do_dia o where o.diaria_id=d.id))) x(tipo,msg,ok)
    where d.data>=hoje and x.ok;

  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select bot,'condicao',tipo,chave,prioridade,project_id,titulo,detalhe,link,p_agora from fx
    on conflict (bot,chave) where classe='condicao' and resolvido_em is null
    do update set titulo=excluded.titulo, detalhe=excluded.detalhe, prioridade=excluded.prioridade;
  update fluxo_eventos e set resolvido_em=p_agora where e.classe='condicao' and e.resolvido_em is null
    and not exists (select 1 from fx where fx.bot=e.bot and fx.chave=e.chave);

  -- Passagens: lidas do histórico que a Lulu já grava
  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select case when a.new_value='alteracoes' then (case when t.tipo='Roteiro' then 'criacao' else 'pos' end) else t.conta end,
      'passagem', case a.new_value when 'alteracoes' then 'ajuste_pedido' else 'foi_para_cliente' end, 'act:'||a.id, 1, t.pid,
      t.titulo||case a.new_value when 'alteracoes' then ': ajuste pedido' else ': liberado, conferir envio ao cliente' end,
      jsonb_build_object('task_id',t.id,'projeto',t.pname,'de',a.old_value,'para',a.new_value),'/producao/projetos?projectId='||t.pid||'&taskId='||t.id, a.created_at
    from task_activity a join fx_task t on t.id=a.task_id
    where a.action='status' and a.new_value in ('alteracoes','revisao_cliente') and t.status=a.new_value and a.created_at > p_agora-interval '1 day' and a.created_at <= p_agora
    on conflict do nothing;
  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select p.conta,'passagem','aprovado','act:'||a.id,2,p.id,t.titulo||': aprovado, conferir entrega e escopo',
      jsonb_build_object('task_id',t.id,'projeto',p.name),'/producao/projetos?projectId='||p.id||'&taskId='||t.id,a.created_at
    from task_activity a join project_tasks t on t.id=a.task_id and t.status='concluido' and t.deleted_at is null join fx_proj p on p.id=t.project_id
    where a.action='status' and a.new_value='concluido' and a.created_at > p_agora-interval '1 day' and a.created_at <= p_agora on conflict do nothing;
  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select 'producao','passagem','roteiro_aprovado','rotok:'||r.id,2,p.id,r.nome||': roteiro aprovado, preparar gravação',
      jsonb_build_object('roteiro_id',r.id,'projeto',p.name,'url',r.url),'/producao/projetos?projectId='||p.id,r.updated_at
    from project_roteiros r join fx_proj p on p.id=r.project_id where r.status='aprovado' and r.updated_at > p_agora-interval '1 day' on conflict do nothing;
  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select b.bot,'passagem','job_aberto','novo:'||p.id,1,p.id,p.name||': job aberto',jsonb_build_object('projeto',p.name,'cliente',p.cliente),'/producao/projetos?projectId='||p.id,pr.created_at
    from fx_proj p join projects pr on pr.id=p.id cross join lateral (values (p.conta),('rubinho')) b(bot) where pr.created_at > p_agora-interval '1 day' on conflict do nothing;
  insert into fluxo_eventos (bot,classe,tipo,chave,prioridade,project_id,titulo,detalhe,link,criado_em)
    select 'rubinho','passagem','job_concluido','fim:'||p.id,2,p.id,p.name||': job concluído, fechar custo e margem',jsonb_build_object('projeto',p.name),'/producao/projetos?projectId='||p.id,p.updated_at
    from projects p where p.status='concluido' and p.updated_at > p_agora-interval '1 day' on conflict do nothing;

  drop table fx_proj; drop table fx_task;
  select count(*) into n from fluxo_eventos where resolvido_em is null;
  return n;
end $$;

create function public.fluxo_enviar(p_agora timestamptz default now()) returns int
language plpgsql security definer set search_path to 'public' as $$
declare b record; v_url text; v_key text; ids uuid[]; corpo jsonb; rid bigint; n int := 0; loc timestamp := p_agora at time zone 'America/Sao_Paulo';
begin
  -- resultado dos envios anteriores
  update fluxo_eventos e set entregue_em=p_agora, erro=null, resolvido_em=case when e.classe='passagem' then p_agora else e.resolvido_em end
    from net._http_response r where r.id=e.request_id and e.entregue_em is null and r.status_code between 200 and 299;
  update fluxo_eventos e set enviado_em=null, request_id=null, erro=left(coalesce(r.error_msg,'HTTP '||r.status_code),200)
    from net._http_response r where r.id=e.request_id and e.entregue_em is null and (r.status_code is null or r.status_code not between 200 and 299);
  -- passagem velha não vira enxurrada quando o bot é ligado
  update fluxo_eventos set resolvido_em=p_agora, erro='expirou sem envio' where classe='passagem' and resolvido_em is null and enviado_em is null and criado_em < p_agora-interval '4 days';

  if not fluxo_dia_util(loc::date) or loc::time < '08:00' or loc::time >= '20:00' then return 0; end if;
  for b in select * from fluxo_bots where ativo loop
    begin
      select decrypted_secret into v_url from vault.decrypted_secrets where name='fluxo_'||b.chave||'_url';
      select decrypted_secret into v_key from vault.decrypted_secrets where name='fluxo_'||b.chave||'_key';
      if v_url is null or v_key is null or v_url !~ '^https://' then continue; end if;
      select array_agg(id) into ids from (select id from fluxo_eventos where bot=b.chave and resolvido_em is null and enviado_em is null and tentativas<5
        and (prioridade<3 or loc::time < '10:00') order by prioridade, criado_em limit 30) s;
      if ids is null then continue; end if;
      select jsonb_build_object('origem','lulu_vigia','bot',b.chave,'itens',jsonb_agg(jsonb_build_object('evento_id',id,'tipo',tipo,'prioridade',prioridade,
        'titulo',titulo,'detalhe',detalhe,'link','https://app.produtoralumos.com.br'||link) order by prioridade,criado_em)) into corpo from fluxo_eventos where id=any(ids);
      select net.http_post(url:=trim(v_url), body:=corpo, headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||trim(v_key)), timeout_milliseconds:=15000) into rid;
      update fluxo_eventos set request_id=rid, enviado_em=p_agora, tentativas=tentativas+1 where id=any(ids);
      n := n + array_length(ids,1);
      -- problema que continua 1 dia útil depois de entregue vai para a pessoa
      insert into notifications (user_id,event_type,category,priority,title,body,link,data)
        select b.responsavel_id,'prazo_alerta','producao','high','Pendência sem solução: bot '||b.nome, count(*)||' itens continuam abertos. Ex.: '||min(titulo),'/producao/projetos',jsonb_build_object('fluxo_bot',b.chave)
        from fluxo_eventos where bot=b.chave and classe='condicao' and prioridade=1 and resolvido_em is null and escalado_em is null and entregue_em is not null
          and fluxo_dias_uteis_desde(entregue_em,p_agora)>=1 and b.responsavel_id is not null having count(*)>0;
      update fluxo_eventos set escalado_em=p_agora where bot=b.chave and classe='condicao' and prioridade=1 and resolvido_em is null and escalado_em is null
        and entregue_em is not null and fluxo_dias_uteis_desde(entregue_em,p_agora)>=1;
    exception when others then raise warning 'fluxo_enviar(%) falhou: %', b.chave, sqlerrm;
    end;
  end loop;
  return n;
end $$;

create function public.fluxo_rodar() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  begin perform fluxo_detectar(); exception when others then raise warning 'fluxo_detectar falhou: %', sqlerrm; end;
  perform fluxo_enviar();
end $$;

revoke execute on function public.fluxo_detectar(timestamptz), public.fluxo_enviar(timestamptz), public.fluxo_rodar() from public, anon, authenticated;
select cron.schedule('fluxo-vigia-5min','*/5 * * * *','select public.fluxo_rodar();');
