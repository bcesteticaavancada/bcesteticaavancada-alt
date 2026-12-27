-- BC Área da cliente (fase 1) — cadastro próprio sem liberação manual.
-- Migration aditiva e inerte até ser aplicada manualmente após aprovação.
-- Reaproveita bc_client_auth_links (chat #114/#118): quem já tem cadastro
-- com o mesmo e-mail E WhatsApp vincula na hora; quem não tem ganha
-- cadastro novo confirmado para usar chat e Minha área sem esperar a
-- equipe. Possível duplicidade (mesmo e-mail ou mesmo telefone em outro
-- cadastro) não trava o uso: marca conferir_cadastro para a equipe
-- mesclar depois, sem expor dado de ninguém.
-- Nada de prontuário, financeiro ou dado clínico nesta área.

alter table public.clientes
  add column if not exists cadastro_origem text
    check (cadastro_origem is null or cadastro_origem in ('equipe', 'site', 'agenda_publica')),
  add column if not exists consentimento_area_em timestamptz,
  add column if not exists conferir_cadastro boolean not null default false;

alter table public.bc_client_auth_links
  drop constraint if exists bc_client_auth_links_metodo_check;
alter table public.bc_client_auth_links
  add constraint bc_client_auth_links_metodo_check
  check (metodo in ('email_telefone', 'aprovacao_admin', 'cadastro_site'));

create or replace function private.bc_area_cliente_id()
returns uuid
language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select cliente_id from public.bc_client_auth_links
   where user_id = auth.uid() and status = 'confirmado';
$$;

create or replace function private.bc_area_register_impl(
  p_nome text, p_telefone text, p_consentimento boolean)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_nome text := nullif(trim(coalesce(p_nome, '')), '');
  v_digits text := private.bc_chat_phone_digits(coalesce(p_telefone, ''));
  v_link public.bc_client_auth_links%rowtype;
  v_cliente public.clientes%rowtype;
  v_conferir boolean;
begin
  if v_uid is null or v_email = '' then
    raise exception 'Sessão necessária.' using errcode = '42501';
  end if;
  if exists (select 1 from public.staff_profiles sp
              where sp.user_id = v_uid and sp.active) then
    raise exception 'Conta de equipe não usa a área da cliente.' using errcode = '42501';
  end if;
  if v_nome is null or char_length(v_nome) < 3 then
    raise exception 'Informe seu nome.' using errcode = '22023';
  end if;
  if char_length(v_digits) < 10 or char_length(v_digits) > 13 then
    raise exception 'Informe um WhatsApp válido com DDD.' using errcode = '22023';
  end if;
  if p_consentimento is distinct from true then
    raise exception 'É preciso aceitar o uso dos seus dados para a área da cliente.'
      using errcode = '22023';
  end if;

  select * into v_link from public.bc_client_auth_links where user_id = v_uid;
  if found and v_link.status = 'confirmado' then
    return jsonb_build_object('status', 'ja_vinculada', 'cliente_id', v_link.cliente_id);
  end if;

  -- Cadastro existente só vincula com e-mail E telefone conferindo e
  -- nenhuma outra conta já confirmada nele.
  select c.* into v_cliente
    from public.clientes c
   where lower(trim(coalesce(c.email, ''))) = v_email
     and private.bc_chat_phone_digits(c.telefone) = v_digits
     and not exists (select 1 from public.bc_client_auth_links l
                      where l.cliente_id = c.id and l.user_id <> v_uid
                        and l.status = 'confirmado')
   limit 1;

  if found then
    update public.clientes
       set consentimento_area_em = coalesce(consentimento_area_em, now()),
           updated_at = now()
     where id = v_cliente.id;
    insert into public.bc_client_auth_links as l
      (user_id, cliente_id, status, metodo, confirmed_at, requested_at, updated_at)
    values (v_uid, v_cliente.id, 'confirmado', 'email_telefone', now(), now(), now())
    on conflict (user_id) do update
      set cliente_id = excluded.cliente_id, status = 'confirmado',
          metodo = 'email_telefone', confirmed_at = now(), updated_at = now()
      where l.status <> 'confirmado';
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
    values (v_uid, 'area_cliente_vinculo_existente', 'clientes', v_cliente.id,
            jsonb_build_object('metodo', 'email_telefone'));
    return jsonb_build_object('status', 'vinculada_existente', 'cliente_id', v_cliente.id);
  end if;

  -- Sem conferência completa: cadastro novo confirmado, sem travar.
  -- Mesmo e-mail OU mesmo telefone em outro cadastro só marca conferência.
  select exists (
    select 1 from public.clientes c
     where lower(trim(coalesce(c.email, ''))) = v_email
        or private.bc_chat_phone_digits(c.telefone) = v_digits
  ) into v_conferir;

  insert into public.clientes
    (nome, telefone, email, cadastro_origem, consentimento_area_em,
     conferir_cadastro, created_by)
  values (v_nome, trim(p_telefone), v_email, 'site', now(), v_conferir, v_uid)
  returning * into v_cliente;

  insert into public.bc_client_auth_links as l
    (user_id, cliente_id, status, metodo, confirmed_at, requested_at, updated_at)
  values (v_uid, v_cliente.id, 'confirmado', 'cadastro_site', now(), now(), now())
  on conflict (user_id) do update
    set cliente_id = excluded.cliente_id, status = 'confirmado',
        metodo = 'cadastro_site', confirmed_at = now(), updated_at = now()
    where l.status <> 'confirmado';

  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (v_uid, 'area_cliente_cadastro_site', 'clientes', v_cliente.id,
          jsonb_build_object('conferir_cadastro', v_conferir));
  return jsonb_build_object('status', 'cadastrada', 'cliente_id', v_cliente.id,
                            'conferir_cadastro', v_conferir);
end;
$$;

create or replace function private.bc_area_profile_impl()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_cliente_id uuid := private.bc_area_cliente_id();
  v_cliente public.clientes%rowtype;
begin
  if v_cliente_id is null then
    raise exception 'Cadastro ainda não vinculado.' using errcode = '42501';
  end if;
  select * into v_cliente from public.clientes where id = v_cliente_id;
  return jsonb_build_object(
    'nome', v_cliente.nome,
    'telefone', v_cliente.telefone,
    'email', v_cliente.email,
    'proximos', coalesce((
      select jsonb_agg(item order by item.inicio)
        from (
          select a.inicio, a.fim, a.status,
                 p.nome as procedimento,
                 sp.display_name as profissional
            from public.agendamentos a
            left join public.procedimentos p on p.id = a.procedimento_id
            left join public.staff_profiles sp on sp.user_id = a.colaboradora_user_id
           where a.cliente_id = v_cliente_id
             and a.inicio >= now() and a.status = 'agendado'
           order by a.inicio limit 20
        ) item), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(item order by item.inicio desc)
        from (
          select a.inicio, a.status, p.nome as procedimento
            from public.agendamentos a
            left join public.procedimentos p on p.id = a.procedimento_id
           where a.cliente_id = v_cliente_id
             and (a.inicio < now() or a.status <> 'agendado')
           order by a.inicio desc limit 20
        ) item), '[]'::jsonb)
  );
end;
$$;

create or replace function private.bc_area_update_profile_impl(
  p_nome text, p_telefone text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_cliente_id uuid := private.bc_area_cliente_id();
  v_nome text := nullif(trim(coalesce(p_nome, '')), '');
  v_digits text := private.bc_chat_phone_digits(coalesce(p_telefone, ''));
begin
  if v_cliente_id is null then
    raise exception 'Cadastro ainda não vinculado.' using errcode = '42501';
  end if;
  if v_nome is null or char_length(v_nome) < 3 then
    raise exception 'Informe seu nome.' using errcode = '22023';
  end if;
  if char_length(v_digits) < 10 or char_length(v_digits) > 13 then
    raise exception 'Informe um WhatsApp válido com DDD.' using errcode = '22023';
  end if;
  update public.clientes
     set nome = v_nome, telefone = trim(p_telefone), updated_at = now()
   where id = v_cliente_id;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), 'area_cliente_dados_atualizados', 'clientes', v_cliente_id,
          jsonb_build_object('campos', jsonb_build_array('nome', 'telefone')));
  return jsonb_build_object('status', 'atualizada');
end;
$$;

-- Wrappers públicos security invoker (padrão da casa).
create or replace function public.bc_area_register(
  p_nome text, p_telefone text, p_consentimento boolean)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_area_register_impl(p_nome, p_telefone, p_consentimento); $$;

create or replace function public.bc_area_profile()
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_area_profile_impl(); $$;

create or replace function public.bc_area_update_profile(p_nome text, p_telefone text)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_area_update_profile_impl(p_nome, p_telefone); $$;

revoke all on function
  private.bc_area_cliente_id(),
  private.bc_area_register_impl(text, text, boolean),
  private.bc_area_profile_impl(),
  private.bc_area_update_profile_impl(text, text)
from public, anon;
grant execute on function
  private.bc_area_cliente_id(),
  private.bc_area_register_impl(text, text, boolean),
  private.bc_area_profile_impl(),
  private.bc_area_update_profile_impl(text, text)
to authenticated;

revoke all on function
  public.bc_area_register(text, text, boolean),
  public.bc_area_profile(),
  public.bc_area_update_profile(text, text)
from public, anon;
grant execute on function
  public.bc_area_register(text, text, boolean),
  public.bc_area_profile(),
  public.bc_area_update_profile(text, text)
to authenticated;
