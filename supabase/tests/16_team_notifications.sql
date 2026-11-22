-- Avisos à equipa (aceitação e pedido de fatura) e pedido de fatura pelo cliente.
begin;
select no_plan();
select tests.seed_fixtures();

-- Antes de aceitar: não pede fatura ------------------------------------------------------------
select tests.login('client_a');
select throws_ok($$ select public.request_invoice(tests.id('proc_a')) $$, 'P0002', 'not_found',
  'sem proposta aceite o processo ainda não está aberto ao cliente');

-- Aceitar põe um aviso na fila para o email da equipa -------------------------------------------
select lives_ok($$ select public.accept_proposal(tests.id('proposal_a'), 'Completo', 'Teste') $$, 'cliente aceita');
select tests.logout();
select is((select count(*) from public.email_outbox where template = 'team_proposal_accepted' and process_id = tests.id('proc_a'))::int, 1,
  'aceitar põe um aviso na fila');
select is((select (to_email, to_kind, status::text) from public.email_outbox where template = 'team_proposal_accepted'),
  row('equipa@x.exemplo.test'::text, 'team'::text, 'queued'::text), 'aviso para o email da equipa da organização');
select is((select payload ->> 'reference' || '|' || (payload ->> 'plan') || '|' || (payload ->> 'price_aed') || '|' || (payload ->> 'client_name')
  from public.email_outbox where template = 'team_proposal_accepted'),
  'TSX-2026-001|Completo|32000|Rui Fictício', 'aviso leva proposta, plano, valor e cliente');

-- Pedido de fatura -------------------------------------------------------------------------------
select tests.login('client_a');
select isnt(public.request_invoice(tests.id('proc_a')), null, 'cliente pede a fatura');
select isnt(public.request_invoice(tests.id('proc_a')), null, 'pedir outra vez não dá erro');
select is((select count(*) from public.invoice_requests)::int, 1, 'cliente vê o seu pedido (só um)');
select throws_ok($$ insert into public.invoice_requests (organization_id, process_id, proposal_id) values (tests.id('org_x'), tests.id('proc_a'), tests.id('proposal_a')) $$,
  '42501', null, 'cliente não escreve diretamente');
select throws_ok($$ select public.request_invoice(tests.id('proc_b')) $$, 'P0002', 'not_found', 'não pede fatura de outro processo');
select throws_ok($$ select public.admin_claim_team_notices(tests.id('proc_a'), tests.id('client_a')) $$,
  '42501', null, 'cliente não chama a função da equipa');

select tests.login('client_b');
select is_empty($$ select 1 from public.invoice_requests $$, 'outro cliente não vê o pedido');

select tests.logout();
select is((select count(*) from public.email_outbox where template = 'team_invoice_requested')::int, 1,
  'um só aviso de fatura, mesmo pedindo duas vezes');
select is((select count(*) from public.activity_log where action = 'invoice.requested' and process_id = tests.id('proc_a'))::int, 1,
  'pedido fica na atividade do processo');

select tests.login('staff_x', 'aal2');
select is((select count(*) from public.invoice_requests)::int, 1, 'equipa vê o pedido');
select tests.login('staff_y', 'aal2');
select is_empty($$ select 1 from public.invoice_requests $$, 'equipa de outra organização não vê');

-- Reserva e marcação pelos avisos (service_role) -----------------------------------------------
select tests.logout();
select throws_ok($$ select public.admin_claim_team_notices(tests.id('proc_a'), tests.id('client_b')) $$,
  'P0002', 'not_found', 'quem não pertence ao processo não reserva avisos');
select throws_ok($$ select public.admin_claim_team_notices(tests.id('proc_a'), tests.id('staff_y')) $$,
  'P0002', 'not_found', 'equipa de outra organização não reserva avisos');
select is(jsonb_array_length(public.admin_claim_team_notices(tests.id('proc_a'), tests.id('client_a')) -> 'emails'), 2,
  'o cliente do processo reserva os dois avisos');
select is(jsonb_array_length(public.admin_claim_team_notices(tests.id('proc_a'), tests.id('staff_x')) -> 'emails'), 0,
  'avisos reservados não são entregues duas vezes');
select lives_ok($$ select public.admin_mark_team_notice(e.id, true, null, 'msg-1') from public.email_outbox e where e.template = 'team_proposal_accepted' $$,
  'marca como enviado');
select lives_ok($$ select public.admin_mark_team_notice(e.id, false, 'falhou', null) from public.email_outbox e where e.template = 'team_invoice_requested' $$,
  'marca a falha');
select is((select status::text from public.email_outbox where template = 'team_proposal_accepted'), 'sent', 'enviado fica sent');
select is((select (status::text, last_error) from public.email_outbox where template = 'team_invoice_requested'),
  row('queued'::text, 'falhou'::text), 'falha volta à fila para nova tentativa');
select is(jsonb_array_length(public.admin_claim_team_notices(tests.id('proc_a'), tests.id('staff_x')) -> 'emails'), 1,
  'a equipa volta a reservar o aviso que falhou');

select * from finish();
rollback;
