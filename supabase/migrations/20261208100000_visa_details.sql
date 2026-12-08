-- Dados para a emissão do visto: por cada pessoa do processo, o nome dos pais, o estado civil e a
-- religião; do titular, também o salário mensal pago pela empresa dos Emirados (AED). Ficam numa
-- tabela própria: o cliente e a equipa leem, os parceiros não. O cliente preenche-os depois do
-- primeiro pagamento (obrigatório no portal); a equipa pode corrigi-los. São apagados com os
-- documentos sensíveis, quando termina o prazo de retenção do processo.
-- Acrescenta também o pedido da foto da capa do passaporte a cada pessoa.

create table public.person_visa_details (
  person_id uuid primary key,
  organization_id uuid not null,
  process_id uuid not null,
  father_name text check (length(father_name) <= 200),
  mother_name text check (length(mother_name) <= 200),
  marital_status text check (marital_status in ('single', 'married', 'divorced', 'widowed')),
  religion text check (length(religion) <= 80),
  monthly_salary_aed numeric(12, 2) check (monthly_salary_aed > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (person_id, process_id) references public.people (id, process_id) on delete cascade,
  foreign key (process_id, organization_id) references public.processes (id, organization_id) on delete cascade
);
create index person_visa_details_process_idx on public.person_visa_details (process_id);

create trigger touch_updated_at before update on public.person_visa_details
  for each row execute function private.touch_updated_at();

alter table public.person_visa_details enable row level security;
revoke all on public.person_visa_details from anon;
grant select, insert, update, delete on public.person_visa_details to authenticated;
create policy staff_all on public.person_visa_details for all to authenticated
  using (organization_id in (select private.staff_org_ids()))
  with check (organization_id in (select private.staff_org_ids()));
create policy client_select on public.person_visa_details for select to authenticated
  using (
    organization_id in (select private.client_org_ids())
    and process_id in (select private.client_process_ids())
  );

-- O salário só se guarda no titular.
create or replace function private.visa_details_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.monthly_salary_aed is not null and not exists (
    select 1 from public.people where id = new.person_id and relationship = 'holder'
  ) then
    raise exception 'salary_only_holder' using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger before_write before insert or update on public.person_visa_details
  for each row execute function private.visa_details_before_write();

-- Faltam dados do visto? (alguma pessoa sem os 4 campos, ou titular sem salário)
create or replace function private.visa_details_missing(p_process_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.people pe
    left join public.person_visa_details v on v.person_id = pe.id
    where pe.process_id = p_process_id
      and (
        v.person_id is null or v.father_name is null or v.mother_name is null
        or v.marital_status is null or v.religion is null
        or (pe.relationship = 'holder' and v.monthly_salary_aed is null)
      )
  )
$$;

-- Gravação pelo cliente: todos os campos obrigatórios (o salário só no titular).
create or replace function public.save_visa_details(
  p_person_id uuid,
  p_father_name text,
  p_mother_name text,
  p_marital_status text,
  p_religion text,
  p_monthly_salary_aed numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_person public.people;
  v_proc public.processes;
begin
  select pe.* into v_person from public.people pe where pe.id = p_person_id;
  if v_person.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_proc := private.assert_client_process(v_person.process_id);

  if private.clean_text(p_father_name) is null or private.clean_text(p_mother_name) is null
     or private.clean_text(p_religion, 80) is null then
    raise exception 'visa_details_required' using errcode = 'P0001';
  end if;
  if p_marital_status is null or p_marital_status not in ('single', 'married', 'divorced', 'widowed') then
    raise exception 'visa_details_required' using errcode = 'P0001';
  end if;
  if v_person.relationship = 'holder' and (p_monthly_salary_aed is null or p_monthly_salary_aed <= 0) then
    raise exception 'visa_salary_required' using errcode = 'P0001';
  end if;

  insert into public.person_visa_details as v (
    person_id, organization_id, process_id, father_name, mother_name, marital_status, religion, monthly_salary_aed
  ) values (
    v_person.id, v_proc.organization_id, v_proc.id,
    private.clean_text(p_father_name), private.clean_text(p_mother_name), p_marital_status,
    private.clean_text(p_religion, 80),
    case when v_person.relationship = 'holder' then round(p_monthly_salary_aed, 2) end
  )
  on conflict (person_id) do update set
    father_name = excluded.father_name,
    mother_name = excluded.mother_name,
    marital_status = excluded.marital_status,
    religion = excluded.religion,
    monthly_salary_aed = excluded.monthly_salary_aed;

  perform private.log_activity(v_proc.organization_id, v_proc.id, 'person.visa_details_updated', 'person', v_person.id);
end
$$;
revoke all on function public.save_visa_details(uuid, text, text, text, text, numeric) from public, anon;
grant execute on function public.save_visa_details(uuid, text, text, text, text, numeric) to authenticated;

-- O portal do cliente passa a saber se já houve pagamento e se faltam dados do visto ----------

drop function public.get_client_processes(uuid);
create function public.get_client_processes(p_org uuid)
returns table (
  id uuid, status public.process_status, plan_name text, includes_bank_account boolean,
  company_name_options text[], bank_account_id uuid, bank_details_released_at timestamptz,
  completed_at timestamptz, cancelled_at timestamptz, created_at timestamptz, proposal_accepted boolean,
  payment_received boolean, visa_details_missing boolean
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
    access.accepted and private.visa_details_missing(p.id)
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

-- Foto da capa do passaporte: novo documento pedido a cada pessoa ------------------------------

create or replace function private.install_passport_cover(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_type uuid;
begin
  insert into public.document_types (organization_id, key, direction, is_sensitive, position, label)
  values (p_org, 'passport_cover', 'upload', true, 15,
    '{"pt-PT": "Foto da capa do passaporte (fechado, a cores, sem cantos cortados)", "en": "Photo of the passport cover (closed, in colour, no corners cut off)"}')
  on conflict (organization_id, key, direction) do nothing;
  select id into v_type from public.document_types
  where organization_id = p_org and key = 'passport_cover' and direction = 'upload';

  insert into public.document_request_templates (organization_id, document_type_id, applies_to, position)
  values (p_org, v_type, 'each_person', 15)
  on conflict (organization_id, document_type_id, applies_to) do nothing;
end
$$;

-- Organizações novas recebem o mesmo pedido.
create or replace function private.organizations_passport_cover() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.install_passport_cover(new.id);
  return new;
end
$$;
create trigger install_passport_cover after insert on public.organizations
  for each row execute function private.organizations_passport_cover();

select private.install_passport_cover(o.id) from public.organizations o;

-- Processos em curso: cada pessoa recebe já o pedido da capa do passaporte.
insert into public.document_requests (organization_id, process_id, person_id, document_type_id)
select pe.organization_id, pe.process_id, pe.id, t.id
from public.people pe
join public.processes p on p.id = pe.process_id
join public.document_types t on t.organization_id = pe.organization_id and t.key = 'passport_cover' and t.direction = 'upload'
where p.completed_at is null and p.cancelled_at is null
  and not exists (
    select 1 from public.document_requests r where r.person_id = pe.id and r.document_type_id = t.id
  );

-- Retenção: os dados do visto são apagados com os documentos sensíveis ------------------------

create or replace function public.admin_claim_document_purges(p_org uuid, p_limit integer default 25)
returns table(document_id uuid, process_id uuid, organization_id uuid, storage_path text, lease_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_proc record; v_doc record; v_lease uuid; v_count integer := 0;
begin
  if p_org is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  delete from public.person_visa_details v
  using public.processes p
  where v.process_id = p.id and p.organization_id = p_org
    and (p.completed_at is not null or p.cancelled_at is not null)
    and p.sensitive_purge_on <= private.org_today(p_org);
  for v_proc in select p.* from public.processes p
    where p.organization_id = p_org and (p.completed_at is not null or p.cancelled_at is not null)
      and p.sensitive_purge_on <= private.org_today(p_org)
      and exists(select 1 from public.documents d left join private.document_purge_jobs j on j.document_id = d.id
        where d.process_id = p.id and d.is_sensitive and d.purged_at is null
          and (j.document_id is null or (j.completed_at is null and j.leased_until <= now())))
    order by p.sensitive_purge_on, p.id for update of p skip locked
  loop
    for v_doc in select d.* from public.documents d left join private.document_purge_jobs j on j.document_id = d.id
      where d.process_id = v_proc.id and d.is_sensitive and d.purged_at is null
        and (j.document_id is null or (j.completed_at is null and j.leased_until <= now()))
      order by d.id for update of d skip locked
    loop
      v_lease := gen_random_uuid();
      insert into private.document_purge_jobs as job(document_id, process_id, organization_id, storage_path, lease_id, leased_until)
        values(v_doc.id, v_doc.process_id, v_doc.organization_id, v_doc.storage_path, v_lease, now() + interval '5 minutes')
        on conflict on constraint document_purge_jobs_pkey do update set
          lease_id = excluded.lease_id, leased_until = excluded.leased_until, attempts = job.attempts + 1, last_error = null;
      document_id := v_doc.id; process_id := v_doc.process_id; organization_id := v_doc.organization_id;
      storage_path := v_doc.storage_path; lease_id := v_lease;
      return next;
      v_count := v_count + 1;
      if v_count >= p_limit then return; end if;
    end loop;
  end loop;
end $$;
revoke all on function public.admin_claim_document_purges(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_claim_document_purges(uuid, integer) to service_role;

revoke execute on function
  private.visa_details_before_write(),
  private.visa_details_missing(uuid),
  private.install_passport_cover(uuid),
  private.organizations_passport_cover()
from public, anon, authenticated;
