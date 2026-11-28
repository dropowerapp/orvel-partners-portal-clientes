-- Nomes pretendidos para a empresa: o cliente indica sempre 3 nomes diferentes, por ordem de
-- preferência (o 1.º é o preferido). Antes eram 1 a 3, com repetidos removidos em silêncio.

create or replace function public.set_company_names(p_process_id uuid, p_names text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_proc public.processes := private.assert_client_process(p_process_id);
  v_names text[];
begin
  select coalesce(array_agg(private.clean_text(x, 120) order by ord), '{}') into v_names
  from unnest(p_names) with ordinality as u (x, ord)
  where private.clean_text(x, 120) is not null;

  if cardinality(v_names) <> 3 then
    raise exception 'company_names_count' using errcode = 'P0001';
  end if;
  if (select count(distinct lower(n)) from unnest(v_names) n) <> 3 then
    raise exception 'company_names_duplicate' using errcode = 'P0001';
  end if;

  update public.processes set company_name_options = v_names where id = v_proc.id;
  perform private.log_activity(v_proc.organization_id, v_proc.id, 'process.company_names_updated', 'process', v_proc.id);
end
$$;
