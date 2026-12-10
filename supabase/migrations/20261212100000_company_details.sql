-- Empresa constituída: o processo passa a ter o nome registado da empresa (e, opcionalmente, o
-- número da licença e a data de constituição). O titular continua a ser o cliente.

alter table public.processes
  add column company_legal_name text check (company_legal_name is null or length(trim(company_legal_name)) between 1 and 200),
  add column company_licence_number text check (company_licence_number is null or length(trim(company_licence_number)) between 1 and 100),
  add column company_incorporated_on date;

-- Guardar a empresa fica registado na atividade do processo.
create or replace function private.processes_log_company() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.company_legal_name is distinct from old.company_legal_name
     or new.company_licence_number is distinct from old.company_licence_number
     or new.company_incorporated_on is distinct from old.company_incorporated_on then
    perform private.log_activity(new.organization_id, new.id, 'process.company_updated', 'process', new.id,
      jsonb_build_object('company_legal_name', new.company_legal_name, 'company_licence_number', new.company_licence_number,
        'company_incorporated_on', new.company_incorporated_on));
  end if;
  return new;
end $$;
revoke all on function private.processes_log_company() from public, anon, authenticated;
create trigger log_company after update on public.processes
  for each row execute function private.processes_log_company();

-- O portal do cliente recebe o nome da empresa (só depois de a proposta ser aceite).
drop function public.get_client_processes(uuid);
create function public.get_client_processes(p_org uuid)
returns table (
  id uuid, status public.process_status, plan_name text, includes_bank_account boolean,
  company_name_options text[], bank_account_id uuid, bank_details_released_at timestamptz,
  completed_at timestamptz, cancelled_at timestamptz, created_at timestamptz, proposal_accepted boolean,
  payment_received boolean, visa_details_missing boolean, company_legal_name text
)
language sql stable security definer set search_path = '' as $$
  select p.id,
    case when access.accepted then p.status
      when p.cancelled_at is not null then 'cancelled'::public.process_status
      when p.completed_at is not null then 'completed'::public.process_status
      when exists (select 1 from public.proposals pr where pr.process_id = p.id and pr.status <> 'draft')
        then 'proposal_sent'::public.process_status
      else 'new'::public.process_status end,
    case when access.accepted then p.plan_name end,
    case when access.accepted then p.includes_bank_account else false end,
    case when access.accepted then p.company_name_options else '{}'::text[] end,
    case when access.accepted then p.bank_account_id end,
    case when access.accepted then p.bank_details_released_at end,
    p.completed_at, p.cancelled_at, p.created_at, access.accepted,
    access.accepted and exists (
      select 1 from public.payments pay where pay.process_id = p.id and pay.amount_paid_aed > 0
    ),
    access.accepted and private.visa_details_missing(p.id),
    case when access.accepted then p.company_legal_name end
  from public.processes p
  join public.memberships m on m.client_id = p.client_id and m.organization_id = p.organization_id
  cross join lateral (
    select exists (select 1 from public.proposals pr where pr.process_id = p.id and pr.status = 'accepted') as accepted
  ) access
  where (select auth.uid()) is not null
    and p.organization_id = p_org and m.user_id = (select auth.uid())
    and m.role = 'client' and m.is_active and private.has_current_consent(m.organization_id)
  order by p.created_at desc, p.id
$$;
revoke all on function public.get_client_processes(uuid) from public, anon, authenticated;
grant execute on function public.get_client_processes(uuid) to authenticated;
