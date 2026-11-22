-- Avisos à equipa por email e pedido de fatura pelo cliente.
--
-- 1. Quando o cliente aceita uma proposta, fica na fila (email_outbox) um aviso para o email de
--    contacto da organização.
-- 2. Depois de aceitar, o cliente pode pedir a fatura para pagamento (request_invoice): fica
--    registado (invoice_requests, um por proposta) e entra outro aviso na fila.
-- 3. A Edge Function notify-team envia os avisos em fila de um processo. É chamada pelo portal logo
--    a seguir; a base de dados confirma que quem chama pertence ao processo.
--    Os avisos vão para organizations.team_notification_email.

-- Pedidos de fatura ----------------------------------------------------------------------------

create table public.invoice_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  process_id uuid not null,
  proposal_id uuid not null unique references public.proposals (id) on delete cascade,
  requested_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (process_id, organization_id) references public.processes (id, organization_id) on delete cascade
);
create index invoice_requests_process_idx on public.invoice_requests (process_id);

alter table public.invoice_requests enable row level security;
revoke all on public.invoice_requests from anon;
revoke insert, update, delete on public.invoice_requests from authenticated;
grant select on public.invoice_requests to authenticated;

create policy staff_select on public.invoice_requests for select to authenticated
  using (public.is_staff_of(organization_id));
create policy client_select on public.invoice_requests for select to authenticated
  using (process_id in (select private.client_process_ids()));

-- Fila de avisos à equipa ----------------------------------------------------------------------

-- Dados comuns dos avisos: cliente, proposta aceite, plano e valor.
create or replace function private.team_notice_payload(p_proposal public.proposals) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client_name', c.full_name,
    'client_email', lower(c.email),
    'reference', p_proposal.reference,
    'plan', p_proposal.chosen_plan,
    'price_aed', (
      select (pl ->> 'price_aed')::numeric
      from jsonb_array_elements(p_proposal.plans) pl
      where pl ->> 'name' = p_proposal.chosen_plan
      limit 1
    )
  )
  from public.processes pr
  join public.clients c on c.id = pr.client_id
  where pr.id = p_proposal.process_id
$$;

create or replace function private.queue_team_notice(p_org uuid, p_process uuid, p_template text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_to text;
begin
  select o.team_notification_email into v_to from public.organizations o where o.id = p_org;
  if v_to is null then
    return;
  end if;
  insert into public.email_outbox (organization_id, process_id, template, to_email, to_kind, payload)
  values (p_org, p_process, p_template, lower(v_to), 'team', coalesce(p_payload, '{}'::jsonb));
end
$$;

create or replace function private.proposals_notify_accepted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    perform private.queue_team_notice(new.organization_id, new.process_id, 'team_proposal_accepted',
      private.team_notice_payload(new) || jsonb_build_object('accepted_at', new.accepted_at));
  end if;
  return null;
end
$$;

create trigger after_accept_notify after update of status on public.proposals
  for each row execute function private.proposals_notify_accepted();

-- Pedido de fatura (cliente) -------------------------------------------------------------------

create or replace function public.request_invoice(p_process_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_proc public.processes;
  v_proposal public.proposals;
  v_created timestamptz;
begin
  v_proc := private.assert_client_process(p_process_id);
  select pr.* into v_proposal
  from public.proposals pr
  where pr.process_id = v_proc.id and pr.status = 'accepted';
  if v_proposal.id is null then
    raise exception 'proposal_not_accepted' using errcode = 'P0001';
  end if;

  insert into public.invoice_requests (organization_id, process_id, proposal_id, requested_by)
  values (v_proc.organization_id, v_proc.id, v_proposal.id, auth.uid())
  on conflict (proposal_id) do nothing
  returning created_at into v_created;

  if v_created is null then
    -- Já pedida antes: não repete o aviso.
    select ir.created_at into v_created from public.invoice_requests ir where ir.proposal_id = v_proposal.id;
    return v_created;
  end if;

  perform private.queue_team_notice(v_proc.organization_id, v_proc.id, 'team_invoice_requested',
    private.team_notice_payload(v_proposal) || jsonb_build_object('requested_at', v_created));
  perform private.log_activity(v_proc.organization_id, v_proc.id, 'invoice.requested', 'proposal', v_proposal.id,
    jsonb_build_object('reference', v_proposal.reference));
  return v_created;
end
$$;

revoke execute on function public.request_invoice(uuid) from public, anon;
grant execute on function public.request_invoice(uuid) to authenticated;

-- Para a Edge Function notify-team (só service_role) --------------------------------------------

-- Reserva os avisos em fila de um processo para quem pertence a ele (cliente do processo ou equipa
-- da organização). Cada aviso fica reservado 10 minutos, para duas chamadas seguidas não o
-- enviarem duas vezes; depois de 5 tentativas deixa de ser tentado.
create or replace function public.admin_claim_team_notices(p_process_id uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_proc public.processes;
  v_emails jsonb;
begin
  select p.* into v_proc from public.processes p where p.id = p_process_id;
  if v_proc.id is null or p_actor is null or not exists (
    select 1 from public.memberships m
    where m.user_id = p_actor and m.organization_id = v_proc.organization_id and m.is_active
      and (m.role = 'admin' or (m.role = 'client' and m.client_id = v_proc.client_id))
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  with claimed as (
    update public.email_outbox e
    set attempts = e.attempts + 1,
        last_error = 'claimed:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    where e.id in (
      select e2.id from public.email_outbox e2
      where e2.process_id = v_proc.id and e2.to_kind = 'team' and e2.status = 'queued'
        and e2.attempts < 5 and e2.created_at > now() - interval '7 days'
        and (e2.last_error is null or e2.last_error not like 'claimed:%'
             or substring(e2.last_error from 9)::timestamptz < now() - interval '10 minutes')
      order by e2.id
      for update skip locked
    )
    returning e.id, e.template, e.to_email, e.locale, e.payload, e.created_at
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.id), '[]'::jsonb) into v_emails from claimed;

  return jsonb_build_object(
    'process_id', v_proc.id,
    'organization', private.org_email_branding(v_proc.organization_id),
    'emails', v_emails
  );
end
$$;

create or replace function public.admin_mark_team_notice(p_id bigint, p_ok boolean, p_error text default null,
  p_provider_id text default null) returns void
language sql security definer set search_path = '' as $$
  update public.email_outbox
  set status = case when p_ok then 'sent'::public.email_status
                    when attempts >= 5 then 'failed'::public.email_status
                    else 'queued'::public.email_status end,
      sent_at = case when p_ok then now() else sent_at end,
      provider_message_id = coalesce(p_provider_id, provider_message_id),
      last_error = case when p_ok then null else left(coalesce(p_error, 'error'), 300) end
  where id = p_id and to_kind = 'team'
$$;

revoke execute on function
  public.admin_claim_team_notices(uuid, uuid),
  public.admin_mark_team_notice(bigint, boolean, text, text)
from public, anon, authenticated;
grant execute on function
  public.admin_claim_team_notices(uuid, uuid),
  public.admin_mark_team_notice(bigint, boolean, text, text)
to service_role;
revoke execute on function
  private.team_notice_payload(public.proposals),
  private.queue_team_notice(uuid, uuid, text, jsonb),
  private.proposals_notify_accepted()
from public, anon, authenticated;
