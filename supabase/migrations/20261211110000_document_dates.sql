-- Editar as datas (emissão e validade) de um documento emitido. O prazo ligado acompanha a validade.

-- Sincronização do prazo: ao mudar a validade, um prazo já «renovado» mantém-se renovado; e um prazo
-- novo só dá como renovados os prazos anteriores que terminam antes (ou no mesmo dia).
create or replace function private.sync_document_deadline(p_doc public.documents) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_deadline_type public.deadline_type;
begin
  select t.deadline_type into v_deadline_type from public.document_types t where t.id = p_doc.document_type_id;

  if p_doc.direction <> 'issued' or v_deadline_type is null then
    return;
  end if;

  if p_doc.expires_on is null then
    update public.deadlines set status = 'dismissed'
    where document_id = p_doc.id and status in ('open', 'renewing');
    return;
  end if;

  if exists (select 1 from public.deadlines where document_id = p_doc.id) then
    update public.deadlines
    set due_on = p_doc.expires_on, reminders_sent = '{}',
      status = case when status = 'renewed' then status else 'open' end
    where document_id = p_doc.id
      and (due_on is distinct from p_doc.expires_on or status = 'dismissed');
    return;
  end if;

  -- Novo documento do mesmo tipo e pessoa: o prazo anterior fica "renovado".
  update public.deadlines
  set status = 'renewed'
  where process_id = p_doc.process_id
    and deadline_type = v_deadline_type
    and person_id is not distinct from p_doc.person_id
    and status in ('open', 'renewing')
    and due_on <= p_doc.expires_on;

  insert into public.deadlines (organization_id, process_id, person_id, document_id, deadline_type, due_on)
  values (p_doc.organization_id, p_doc.process_id, p_doc.person_id, p_doc.id, v_deadline_type, p_doc.expires_on);
end
$$;
revoke all on function private.sync_document_deadline(public.documents) from public, anon, authenticated;


create or replace function public.update_document_dates(p_document_id uuid, p_issued_on date, p_expires_on date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_doc public.documents; v_proc public.processes;
begin
  select * into v_doc from public.documents where id = p_document_id;
  v_proc := private.assert_staff_process(v_doc.process_id);
  if v_doc.direction <> 'issued' or v_doc.purged_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_expires_on < p_issued_on then raise exception 'document_dates_invalid' using errcode = 'P0001'; end if;
  if v_doc.issued_on is not distinct from p_issued_on and v_doc.expires_on is not distinct from p_expires_on then
    return;
  end if;
  update public.documents set issued_on = p_issued_on, expires_on = p_expires_on where id = p_document_id;
  perform private.log_activity(v_proc.organization_id, v_proc.id, 'document.dates_changed', 'document', p_document_id,
    jsonb_build_object('issued_on', p_issued_on, 'expires_on', p_expires_on,
      'previous_issued_on', v_doc.issued_on, 'previous_expires_on', v_doc.expires_on));
end $$;
revoke all on function public.update_document_dates(uuid, date, date) from public, anon;
grant execute on function public.update_document_dates(uuid, date, date) to authenticated;
