-- Regras de custos previstos com data: cada regra diz quantos dias depois da aceitação da proposta
-- se espera pagar o custo (ex.: exames médicos 30 dias, Emirates ID 45 dias). A data entra no custo
-- previsto e alimenta os alertas de custos a pagar no Resumo do Financeiro.
alter table public.expense_rules
  add column due_days int not null default 0 check (due_days between 0 and 365);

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
      r.fx_rate, coalesce(new.accepted_at, now())::date + r.due_days, r.id
    from public.expense_rules r
    where r.organization_id = new.organization_id and r.is_active
      and (r.basis = 'process' or v_visas > 0)
    on conflict do nothing;
  end if;
  return null;
end
$$;
revoke execute on function private.proposals_create_estimated_expenses() from public, anon, authenticated;
