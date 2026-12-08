-- Financeiro (só equipa): custos da empresa e de cada cliente, com estimativas.
--
-- * expense_categories: categorias por organização (lista inicial editável).
-- * expenses: um custo, de um processo (process_id) ou da empresa (sem processo).
--     estado: previsto (estimativa) → confirmado (valor real conhecido) → pago (com data e comprovativo).
--     moeda AED ou EUR; fx_rate = AED por 1 unidade da moeda; amount_aed calculado.
--     estimated_amount guarda a estimativa original quando o valor real é confirmado.
--     recurring = custo mensal: generate_recurring_expenses cria os meses seguintes como previstos.
-- * expense_rules: custos previstos automáticos, criados quando o cliente aceita a proposta
--     (por processo, ou por cada visto do processo).
-- Os comprovativos ficam no bucket privado "documents", em {org}/financeiro/custos/{id}/...;
-- o download passa pela Edge Function sign-download (kind "expense").

create type public.expense_status as enum ('estimated', 'confirmed', 'paid');

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  position int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id)
);

create table public.expense_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  category_id uuid not null,
  description text not null check (length(trim(description)) between 1 and 200),
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'AED' check (currency in ('AED', 'EUR')),
  fx_rate numeric(12, 6) not null default 1 check (fx_rate > 0),
  basis text not null default 'process' check (basis in ('process', 'visa')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (category_id, organization_id) references public.expense_categories (id, organization_id),
  check (currency <> 'AED' or fx_rate = 1)
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  process_id uuid,
  category_id uuid not null,
  description text not null default '' check (length(description) <= 300),
  supplier text check (length(supplier) <= 200),
  status public.expense_status not null default 'confirmed',
  currency text not null default 'AED' check (currency in ('AED', 'EUR')),
  amount numeric(12, 2) not null check (amount >= 0),
  estimated_amount numeric(12, 2) check (estimated_amount >= 0),
  fx_rate numeric(12, 6) not null default 1 check (fx_rate > 0),
  amount_aed numeric(12, 2) generated always as (round(amount * fx_rate, 2)) stored,
  estimated_amount_aed numeric(12, 2) generated always as (round(estimated_amount * fx_rate, 2)) stored,
  expense_on date not null default current_date,
  paid_on date,
  receipt_path text,
  receipt_name text,
  recurring boolean not null default false,
  recurring_parent_id uuid references public.expenses (id) on delete set null,
  rule_id uuid references public.expense_rules (id) on delete set null,
  notes text check (length(notes) <= 1000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (process_id, organization_id) references public.processes (id, organization_id) on delete cascade,
  foreign key (category_id, organization_id) references public.expense_categories (id, organization_id),
  check (currency <> 'AED' or fx_rate = 1),
  check ((status = 'paid') = (paid_on is not null)),
  check (receipt_path is null or (
    receipt_path like organization_id::text || '/financeiro/custos/' || id::text || '/%'
    and position('..' in receipt_path) = 0
  ))
);
create index expenses_org_date_idx on public.expenses (organization_id, expense_on);
create index expenses_process_idx on public.expenses (process_id);
create unique index expenses_recurring_month_idx
  on public.expenses (recurring_parent_id, date_trunc('month', expense_on::timestamp))
  where recurring_parent_id is not null;
create unique index expenses_rule_process_idx on public.expenses (rule_id, process_id)
  where rule_id is not null and process_id is not null;

create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end
$$;
create trigger touch_updated_at before update on public.expenses
  for each row execute function private.touch_updated_at();
create trigger touch_updated_at before update on public.expense_rules
  for each row execute function private.touch_updated_at();

-- Acesso: só a equipa da organização (com MFA), como os dados internos.
alter table public.expense_categories enable row level security;
alter table public.expense_rules enable row level security;
alter table public.expenses enable row level security;
revoke all on public.expense_categories, public.expense_rules, public.expenses from anon;
grant select, insert, update, delete on public.expense_categories, public.expense_rules, public.expenses to authenticated;
create policy staff_all on public.expense_categories for all to authenticated
  using (organization_id in (select private.staff_org_ids()))
  with check (organization_id in (select private.staff_org_ids()));
create policy staff_all on public.expense_rules for all to authenticated
  using (organization_id in (select private.staff_org_ids()))
  with check (organization_id in (select private.staff_org_ids()));
create policy staff_all on public.expenses for all to authenticated
  using (organization_id in (select private.staff_org_ids()))
  with check (organization_id in (select private.staff_org_ids()));

-- Categorias iniciais ---------------------------------------------------------------------------

create or replace function private.install_finance_defaults(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.expense_categories (organization_id, name, position)
  select p_org, c.name, c.pos
  from unnest(array[
    'Exames médicos', 'Vistos e Emirates ID', 'Licença e zona franca', 'Parceiro', 'Banco', 'Comissões',
    'Marketing', 'Software', 'Contabilidade e jurídico', 'Escritório', 'Viagens', 'Salários',
    'Impostos e taxas', 'Outros'
  ]) with ordinality as c (name, pos)
  on conflict (organization_id, name) do nothing
$$;

create or replace function private.organizations_finance_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.install_finance_defaults(new.id);
  return null;
end
$$;
create trigger install_finance_defaults after insert on public.organizations
  for each row execute function private.organizations_finance_defaults();

select private.install_finance_defaults(o.id) from public.organizations o;

-- Custos que já estavam no separador Interno passam a ser custos do processo (confirmados).
insert into public.expenses (organization_id, process_id, category_id, description, status, amount, expense_on)
select pi.organization_id, pi.process_id, c.id, 'Custo do parceiro', 'confirmed', pi.partner_cost_aed, pi.created_at::date
from public.process_internal pi
join public.expense_categories c on c.organization_id = pi.organization_id and c.name = 'Parceiro'
where coalesce(pi.partner_cost_aed, 0) > 0;

insert into public.expenses (organization_id, process_id, category_id, description, status, amount, expense_on)
select pi.organization_id, pi.process_id, c.id, coalesce(nullif(trim(item ->> 'label'), ''), 'Outro custo'), 'confirmed',
  (item ->> 'amount_aed')::numeric, pi.created_at::date
from public.process_internal pi
cross join lateral jsonb_array_elements(pi.other_costs) item
join public.expense_categories c on c.organization_id = pi.organization_id and c.name = 'Outros'
where coalesce((item ->> 'amount_aed')::numeric, 0) > 0;

-- Custos previstos automáticos na aceitação ------------------------------------------------------

create or replace function private.proposals_create_estimated_expenses() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_visas int;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    select coalesce(p.visa_count, 0) into v_visas from public.processes p where p.id = new.process_id;
    insert into public.expenses (organization_id, process_id, category_id, description, status,
      currency, amount, estimated_amount, fx_rate, expense_on, rule_id)
    select r.organization_id, new.process_id, r.category_id,
      r.description || case when r.basis = 'visa' then ' (' || v_visas || ' × ' || r.amount || ' ' || r.currency || ')' else '' end,
      'estimated', r.currency,
      r.amount * case when r.basis = 'visa' then v_visas else 1 end,
      r.amount * case when r.basis = 'visa' then v_visas else 1 end,
      r.fx_rate, coalesce(new.accepted_at, now())::date, r.id
    from public.expense_rules r
    where r.organization_id = new.organization_id and r.is_active
      and (r.basis = 'process' or v_visas > 0)
    on conflict do nothing;
  end if;
  return null;
end
$$;
create trigger after_accept_estimated_expenses after update of status on public.proposals
  for each row execute function private.proposals_create_estimated_expenses();

-- Custos mensais: cria, como previstos, os meses em falta até ao mês atual -------------------------

create or replace function public.generate_recurring_expenses(p_org uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_root public.expenses;
  v_last public.expenses;
  v_next date;
  v_month date := date_trunc('month', now() at time zone coalesce(
    (select o.timezone from public.organizations o where o.id = p_org), 'UTC'))::date;
  v_count int := 0;
begin
  if not public.is_staff_of(p_org) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  for v_root in
    select * from public.expenses e where e.organization_id = p_org and e.recurring and e.recurring_parent_id is null
  loop
    select * into v_last from public.expenses e
    where e.id = v_root.id or e.recurring_parent_id = v_root.id
    order by e.expense_on desc limit 1;
    v_next := (v_last.expense_on + interval '1 month')::date;
    while date_trunc('month', v_next)::date <= v_month loop
      insert into public.expenses (organization_id, process_id, category_id, description, supplier, status,
        currency, amount, estimated_amount, fx_rate, expense_on, recurring_parent_id, created_by)
      values (v_root.organization_id, v_root.process_id, v_root.category_id, v_root.description, v_root.supplier,
        'estimated', v_last.currency, v_last.amount, v_last.amount, v_last.fx_rate, v_next, v_root.id, auth.uid())
      on conflict do nothing;
      v_count := v_count + 1;
      v_next := (v_next + interval '1 month')::date;
    end loop;
  end loop;
  return v_count;
end
$$;

revoke execute on function public.generate_recurring_expenses(uuid) from public, anon;
grant execute on function public.generate_recurring_expenses(uuid) to authenticated;
revoke execute on function
  private.install_finance_defaults(uuid),
  private.organizations_finance_defaults(),
  private.proposals_create_estimated_expenses(),
  private.touch_updated_at()
from public, anon, authenticated;
