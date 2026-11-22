-- Referência da proposta escrita pela equipa, igual à do PDF (ex.: ORV-2026-012-B).
-- Formato: PREFIXO-AAAA-NNN, com uma letra opcional no fim (-A a -Z) para versões revistas.
-- A referência só muda enquanto a proposta é rascunho: depois de enviada é a que o cliente vê e aceita.

create or replace function private.proposals_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_prefix text;
begin
  select o.proposal_ref_prefix into v_prefix from public.organizations o where o.id = new.organization_id;
  if new.reference !~ ('^' || v_prefix || '-[0-9]{4}-[0-9]{3,}(-[A-Z])?$') then
    raise exception 'proposal_reference_invalid' using errcode = 'P0001';
  end if;

  -- Uma proposta aceite é um registo jurídico: não muda.
  if tg_op = 'UPDATE' and old.status = 'accepted' then
    if (new.status, new.reference, new.pdf_path, new.plans, new.chosen_plan, new.accepted_at,
        new.accepted_by, new.accepted_ip, new.accepted_user_agent, new.accepted_text, new.process_id)
       is distinct from
       (old.status, old.reference, old.pdf_path, old.plans, old.chosen_plan, old.accepted_at,
        old.accepted_by, old.accepted_ip, old.accepted_user_agent, old.accepted_text, old.process_id) then
      raise exception 'proposal_accepted_is_locked' using errcode = 'P0001';
    end if;
  end if;

  -- A referência só se corrige em rascunho.
  if tg_op = 'UPDATE' and new.reference is distinct from old.reference and old.status <> 'draft' then
    raise exception 'proposal_reference_locked' using errcode = 'P0001';
  end if;

  -- Só a função de aceitação (chamada pelo cliente) pode marcar como aceite.
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted')
     and coalesce(current_setting('app.accepting_proposal', true), '') <> 'on' then
    raise exception 'proposal_accept_only_by_client' using errcode = 'P0001';
  end if;

  if new.status = 'sent' and (tg_op = 'INSERT' or old.status <> 'sent') then
    if new.pdf_path is null or jsonb_array_length(new.plans) = 0 then
      raise exception 'proposal_requires_pdf_and_plans' using errcode = 'P0001';
    end if;
    new.sent_at := coalesce(new.sent_at, now());
  end if;

  if new.status = 'declined' and new.declined_at is null then
    new.declined_at := now();
  end if;

  return new;
end
$$;

-- Sugestão da próxima referência: ignora a letra final ao contar (012-B conta como 12).
create or replace function public.next_proposal_reference(p_org uuid) returns text
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_prefix text;
  v_year text;
  v_next int;
begin
  if not public.is_staff_of(p_org) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select o.proposal_ref_prefix, to_char((now() at time zone o.timezone)::date, 'YYYY')
  into v_prefix, v_year
  from public.organizations o where o.id = p_org;

  select coalesce(max(substring(p.reference from '^[A-Z]+-[0-9]{4}-([0-9]+)(-[A-Z])?$')::int), 0) + 1 into v_next
  from public.proposals p
  where p.organization_id = p_org and p.reference like v_prefix || '-' || v_year || '-%';

  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 3, '0');
end
$$;
