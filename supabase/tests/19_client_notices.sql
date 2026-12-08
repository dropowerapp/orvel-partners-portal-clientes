-- Avisos por email ao cliente: documento recusado, documento novo da equipa, lembrete semanal.
begin;
select no_plan();
select tests.seed_fixtures();

create temp table baseline as select coalesce(max(id), 0) as id from public.email_outbox;
grant select on baseline to authenticated;
create or replace function pg_temp.notices(p_template text, p_process text default 'proc_a') returns int language sql as $$
  select count(*)::int from public.email_outbox e
  where e.to_kind = 'client' and e.template = p_template and e.id > (select id from baseline)
    and e.process_id = tests.id(p_process)
$$;

-- Documento recusado
update public.document_requests set status = 'submitted' where id = tests.request_id('person_a_holder', 'passport');
select tests.login('client_a');
select public.accept_proposal(tests.id('proposal_a'), 'Completo', 'Teste');
select tests.login('staff_x', 'aal2');
select lives_ok($$ select public.review_document_request(tests.request_id('person_a_holder', 'passport'),
  tests.id('doc_a_passport'), 'rejected', 'A fotografia está desfocada.') $$, 'equipa recusa um documento');
select tests.logout();
select is(pg_temp.notices('client_document_rejected'), 1, 'recusa entra na fila do cliente');
select is((select (to_email, payload ->> 'reason', payload ->> 'person') from public.email_outbox
  where template = 'client_document_rejected' order by id desc limit 1),
  row('client_a@exemplo.test'::text, 'A fotografia está desfocada.'::text, 'Rui Fictício'::text),
  'aviso tem o email do cliente, o motivo e a pessoa');

-- Documento novo da equipa
select tests.put_object(tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/moa.pdf');
select tests.put_object(tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/interno.pdf');
select tests.login('staff_x', 'aal2');
select lives_ok($$ select public.register_issued_document(tests.id('proc_a'),
  (select id from public.document_types where organization_id = tests.id('org_x') and key = 'moa'),
  tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/moa.pdf', 'moa.pdf', null, 'Estatutos da empresa') $$,
  'equipa publica documento visível');
select lives_ok($$ select public.register_issued_document(tests.id('proc_a'),
  (select id from public.document_types where organization_id = tests.id('org_x') and key = 'other' and direction = 'issued'),
  tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/interno.pdf', 'interno.pdf', null, 'Nota interna', null, null, false) $$,
  'equipa guarda documento só interno');
select tests.logout();
select is(pg_temp.notices('client_document_issued'), 1, 'só o documento visível entra na fila');
select is((select payload ->> 'document' from public.email_outbox where template = 'client_document_issued' order by id desc limit 1),
  'Estatutos da empresa', 'aviso tem o título do documento');
select tests.login('staff_x', 'aal2');
select lives_ok($$ select public.set_document_visibility((select id from public.documents where title = 'Nota interna'), true) $$,
  'equipa torna o documento visível');
select tests.logout();
select is(pg_temp.notices('client_document_issued'), 2, 'ao ficar visível, entra na fila');

-- Cliente sem acesso ativo: não recebe
update public.memberships set is_active = false where client_id = tests.id('client_a');
update public.document_requests set status = 'submitted', rejection_reason = null
where id = tests.request_id('person_a_holder', 'passport');
select tests.login('staff_x', 'aal2');
select public.review_document_request(tests.request_id('person_a_holder', 'passport'), tests.id('doc_a_passport'), 'rejected', 'Outra vez.');
select tests.logout();
select is(pg_temp.notices('client_document_rejected'), 1, 'cliente sem acesso ativo não recebe avisos');
update public.memberships set is_active = true where client_id = tests.id('client_a');

-- Ninguém do lado do cliente lê a fila nem reserva avisos
select tests.login('client_a');
select is_empty($$ select 1 from public.email_outbox $$, 'cliente não lê a fila de emails');
select throws_ok($$ select public.admin_claim_client_notices(tests.id('proc_a'), tests.id('client_a')) $$,
  '42501', null, 'cliente não chama a reserva');
select tests.logout();

-- Reserva pela equipa (como a Edge Function, com service_role)
set local role service_role;
select throws_ok($$ select public.admin_claim_client_notices(tests.id('proc_a'), tests.id('client_a')) $$,
  'P0002', 'not_found', 'a reserva por processo exige alguém da equipa');
select throws_ok($$ select public.admin_claim_client_notices(tests.id('proc_a'), tests.id('staff_y')) $$,
  'P0002', 'not_found', 'nem equipa de outra organização');
select is((select jsonb_array_length(public.admin_claim_client_notices(tests.id('proc_a'), tests.id('staff_x')) -> 0 -> 'emails')),
  (select count(*)::int from public.email_outbox where to_kind = 'client' and process_id = tests.id('proc_a') and status = 'queued'),
  'equipa reserva os avisos do processo');
select is(jsonb_array_length(public.admin_claim_client_notices(tests.id('proc_a'), tests.id('staff_x'))), 0,
  'avisos reservados não são reservados de novo');
select lives_ok($$ select public.admin_mark_client_notice(e.id, true) from public.email_outbox e
  where e.to_kind = 'client' and e.process_id = tests.id('proc_a') $$, 'marca como enviados');
reset role;
select is((select count(*)::int from public.email_outbox where to_kind = 'client' and process_id = tests.id('proc_a') and status <> 'sent'), 0,
  'ficam enviados');

-- Lembrete semanal
update public.payments set status = 'partial', amount_paid_aed = 1000 where id = tests.id('payment_a');
set local role service_role;
select lives_ok($$ select public.admin_queue_weekly_client_reminders() $$, 'gera os lembretes');
reset role;
select is(pg_temp.notices('client_weekly_reminder'), 1, 'um lembrete para o cliente com pendentes');
select is(pg_temp.notices('client_weekly_reminder', 'proc_b'), 0, 'proposta em rascunho: sem lembrete');
select is((select payload -> 'items' from public.email_outbox where template = 'client_weekly_reminder' and process_id = tests.id('proc_c')),
  '[{"kind": "accept_proposal", "count": 0}]'::jsonb, 'proposta enviada por aceitar: lembrete para aceitar');
select ok((select payload -> 'items' from public.email_outbox where template = 'client_weekly_reminder' and process_id = tests.id('proc_a'))
  @> '[{"kind": "fix_documents"}, {"kind": "send_documents"}, {"kind": "company_names"}, {"kind": "visa_details"}]',
  'lembrete lista documentos a corrigir e por enviar, nomes da empresa e dados do visto');
set local role service_role;
select public.admin_queue_weekly_client_reminders();
reset role;
select is(pg_temp.notices('client_weekly_reminder'), 1, 'não repete o lembrete na mesma semana');

-- Processo concluído: sem lembretes
update public.email_outbox set created_at = now() - interval '8 days' where template = 'client_weekly_reminder';
update public.processes set completed_at = now() where id = tests.id('proc_a');
set local role service_role;
select public.admin_queue_weekly_client_reminders();
reset role;
select is(pg_temp.notices('client_weekly_reminder'), 1, 'processo concluído não recebe lembretes');

select * from finish();
rollback;
