-- Avisos por email ao cliente.
--
-- 1. Documento recusado pela equipa e documento novo da equipa visível para o cliente: entram na
--    fila (email_outbox, to_kind 'client'), só para clientes com acesso ativo ao portal.
-- 2. A Edge Function notify-client envia-os: logo a seguir à ação da equipa (o portal chama-a) e,
--    em recurso, numa tarefa diária. Os avisos do mesmo tipo e processo seguem num só email.
-- 3. Lembrete semanal (segunda-feira de manhã) a quem tem coisas pendentes no portal: proposta por
--    aceitar, documentos por enviar ou a corrigir, nomes da empresa, dados do visto.
-- Os emails nunca levam documentos: dizem o que mudou e têm o botão para entrar no portal.

-- Fila ----------------------------------------------------------------------------------------

create or replace function private.queue_client_notice(p_process_id uuid, p_template text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_email text;
  v_locale text;
begin
  select p.organization_id, lower(c.email), c.locale into v_org, v_email, v_locale
  from public.processes p
  join public.clients c on c.id = p.client_id
  where p.id = p_process_id
    and exists (
      select 1 from public.memberships m
      where m.client_id = c.id and m.organization_id = p.organization_id and m.role = 'client' and m.is_active
    );
  if v_email is null then
    return; -- sem acesso ao portal: não faz sentido avisar
  end if;
  insert into public.email_outbox (organization_id, process_id, template, to_email, to_kind, locale, payload)
  values (v_org, p_process_id, p_template, v_email, 'client', coalesce(v_locale, 'pt-PT'), coalesce(p_payload, '{}'::jsonb));
end
$$;

-- Documento recusado
create or replace function private.document_requests_notify_rejected() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'rejected' and old.status is distinct from 'rejected' then
    perform private.queue_client_notice(new.process_id, 'client_document_rejected', jsonb_build_object(
      'document', coalesce(new.custom_label,
        (select coalesce(t.label ->> 'pt-PT', t.key) from public.document_types t where t.id = new.document_type_id)),
      'person', (select pe.full_name from public.people pe where pe.id = new.person_id),
      'reason', new.rejection_reason
    ));
  end if;
  return null;
end
$$;
create trigger after_reject_notify_client after update of status on public.document_requests
  for each row execute function private.document_requests_notify_rejected();

-- Documento novo da equipa, visível para o cliente
create or replace function private.documents_notify_issued() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'issued' and new.visible_to_client and new.purged_at is null
     and (tg_op = 'INSERT' or not old.visible_to_client) then
    perform private.queue_client_notice(new.process_id, 'client_document_issued', jsonb_build_object(
      'document', coalesce(new.title,
        (select coalesce(t.label ->> 'pt-PT', t.key) from public.document_types t where t.id = new.document_type_id)),
      'person', (select pe.full_name from public.people pe where pe.id = new.person_id)
    ));
  end if;
  return null;
end
$$;
create trigger after_issue_notify_client after insert or update of visible_to_client on public.documents
  for each row execute function private.documents_notify_issued();

-- Reserva e registo (só para a Edge Function, service_role) -----------------------------------

-- Dados do destinatário e da organização para compor o email.
create or replace function private.client_notice_context(p_process_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'process_id', p.id,
    'client_name', c.full_name,
    'organization', private.org_email_branding(p.organization_id)
  )
  from public.processes p join public.clients c on c.id = p.client_id
  where p.id = p_process_id
$$;

-- Reserva os avisos em fila (cada um fica reservado 10 minutos; até 5 tentativas; 7 dias).
create or replace function private.claim_client_notices(p_process_id uuid, p_min_age interval)
returns jsonb
language sql security definer set search_path = '' as $$
  with claimed as (
    update public.email_outbox e
    set attempts = e.attempts + 1,
        last_error = 'claimed:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    where e.id in (
      select e2.id from public.email_outbox e2
      where e2.to_kind = 'client' and e2.status = 'queued'
        and (p_process_id is null or e2.process_id = p_process_id)
        and e2.process_id is not null
        and e2.attempts < 5 and e2.created_at > now() - interval '7 days'
        and e2.created_at <= now() - p_min_age
        and (e2.last_error is null or e2.last_error not like 'claimed:%'
             or substring(e2.last_error from 9)::timestamptz < now() - interval '10 minutes')
      order by e2.id
      limit 200
      for update skip locked
    )
    returning e.id, e.process_id, e.template, e.to_email, e.locale, e.payload, e.created_at
  ),
  by_process as (
    select c.process_id,
      jsonb_agg(jsonb_build_object('id', c.id, 'template', c.template, 'to_email', c.to_email,
        'locale', c.locale, 'payload', c.payload) order by c.id) as emails
    from claimed c group by c.process_id
  )
  select coalesce(jsonb_agg(private.client_notice_context(b.process_id) || jsonb_build_object('emails', b.emails)), '[]'::jsonb)
  from by_process b
$$;

-- Depois de uma ação da equipa: avisos desse processo (quem chama tem de ser da equipa).
create or replace function public.admin_claim_client_notices(p_process_id uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_proc public.processes;
begin
  select p.* into v_proc from public.processes p where p.id = p_process_id;
  if v_proc.id is null or p_actor is null or not exists (
    select 1 from public.memberships m
    where m.user_id = p_actor and m.organization_id = v_proc.organization_id and m.is_active and m.role = 'admin'
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return private.claim_client_notices(v_proc.id, interval '0');
end
$$;

-- Tarefa diária: avisos que ficaram na fila (por exemplo, se a chamada do portal falhou).
create or replace function public.admin_claim_due_client_notices() returns jsonb
language sql security definer set search_path = '' as $$
  select private.claim_client_notices(null, interval '5 minutes')
$$;

create or replace function public.admin_mark_client_notice(p_id bigint, p_ok boolean, p_error text default null,
  p_provider_id text default null) returns void
language sql security definer set search_path = '' as $$
  update public.email_outbox
  set status = case when p_ok then 'sent'::public.email_status
                    when attempts >= 5 then 'failed'::public.email_status
                    else 'queued'::public.email_status end,
      sent_at = case when p_ok then now() else sent_at end,
      provider_message_id = coalesce(p_provider_id, provider_message_id),
      last_error = case when p_ok then null else left(coalesce(p_error, 'error'), 300) end
  where id = p_id and to_kind = 'client'
$$;

-- Lembrete semanal -----------------------------------------------------------------------------

-- O que falta da parte do cliente num processo (vazio se nada).
create or replace function private.client_pending_items(p_process_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with p as (
    select pr.*, exists (select 1 from public.proposals x where x.process_id = pr.id and x.status = 'accepted') as accepted
    from public.processes pr where pr.id = p_process_id
  ),
  items as (
    select 'accept_proposal' as kind, 0 as n from p
    where not p.accepted and exists (
      select 1 from public.proposals x where x.process_id = p.id and x.status = 'sent'
        and (x.valid_until is null or x.valid_until >= private.org_today(p.organization_id)))
    union all
    select 'fix_documents', count(*)::int from p join public.document_requests r on r.process_id = p.id
    where p.accepted and r.status = 'rejected' having count(*) > 0
    union all
    select 'send_documents', count(*)::int from p join public.document_requests r on r.process_id = p.id
    where p.accepted and r.status = 'pending' having count(*) > 0
    union all
    select 'company_names', 0 from p where p.accepted and cardinality(p.company_name_options) < 3
    union all
    select 'visa_details', 0 from p
    where p.accepted
      and exists (select 1 from public.payments pay where pay.process_id = p.id and pay.amount_paid_aed > 0)
      and private.visa_details_missing(p.id)
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'count', n)), '[]'::jsonb) from items
$$;

-- Cria (no máximo um por processo a cada 6 dias) e reserva os lembretes da semana.
create or replace function public.admin_queue_weekly_client_reminders() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_proc record;
  v_items jsonb;
begin
  for v_proc in
    select p.id from public.processes p
    where p.completed_at is null and p.cancelled_at is null
      and not exists (
        select 1 from public.email_outbox e
        where e.process_id = p.id and e.template = 'client_weekly_reminder' and e.created_at > now() - interval '6 days'
      )
  loop
    v_items := private.client_pending_items(v_proc.id);
    if jsonb_array_length(v_items) > 0 then
      perform private.queue_client_notice(v_proc.id, 'client_weekly_reminder', jsonb_build_object('items', v_items));
    end if;
  end loop;
  return private.claim_client_notices(null, interval '0');
end
$$;

revoke execute on function
  public.admin_claim_client_notices(uuid, uuid),
  public.admin_claim_due_client_notices(),
  public.admin_mark_client_notice(bigint, boolean, text, text),
  public.admin_queue_weekly_client_reminders()
from public, anon, authenticated;
grant execute on function
  public.admin_claim_client_notices(uuid, uuid),
  public.admin_claim_due_client_notices(),
  public.admin_mark_client_notice(bigint, boolean, text, text),
  public.admin_queue_weekly_client_reminders()
to service_role;
revoke execute on function
  private.queue_client_notice(uuid, text, jsonb),
  private.document_requests_notify_rejected(),
  private.documents_notify_issued(),
  private.client_notice_context(uuid),
  private.claim_client_notices(uuid, interval),
  private.client_pending_items(uuid)
from public, anon, authenticated;
