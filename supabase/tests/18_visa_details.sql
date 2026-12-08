-- Dados para o visto: nome dos pais, estado civil, religião (cada pessoa) e salário (titular);
-- obrigatórios no portal depois do primeiro pagamento; foto da capa do passaporte pedida a cada pessoa.
begin;
select no_plan();
select tests.seed_fixtures();

-- Capa do passaporte
select is((select count(*) from public.document_types where organization_id = tests.id('org_x') and key = 'passport_cover')::int, 1,
  'organização tem o tipo «capa do passaporte»');
select is((select count(*) from public.document_requests r join public.document_types t on t.id = r.document_type_id
  where r.process_id = tests.id('proc_a') and t.key = 'passport_cover')::int, 2,
  'cada pessoa do processo em curso recebe o pedido da capa do passaporte');
insert into public.people (organization_id, process_id, relationship, full_name)
values (tests.id('org_x'), tests.id('proc_a'), 'child', 'Filho Fictício');
select is((select count(*) from public.document_requests r join public.document_types t on t.id = r.document_type_id
  join public.people pe on pe.id = r.person_id
  where pe.full_name = 'Filho Fictício' and t.key = 'passport_cover')::int, 1, 'pessoa nova também recebe o pedido');
delete from public.people where full_name = 'Filho Fictício';

-- Antes de aceitar e de pagar
select tests.login('client_a');
select lives_ok($$ select public.accept_proposal(tests.id('proposal_a'), 'Completo', 'Teste') $$, 'cliente aceita');
select is((select (payment_received, visa_details_missing) from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')),
  row(false, true), 'sem pagamento recebido; dados do visto em falta');

select tests.logout();
update public.payments set status = 'partial', amount_paid_aed = 10000 where id = tests.id('payment_a');
select tests.login('client_a');
select is((select payment_received from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')),
  true, 'depois do primeiro pagamento, o portal sabe que já houve pagamento');

-- Gravação pelo cliente
select throws_ok($$ select public.save_visa_details(tests.id('person_a_holder'), 'Pai', 'Mãe', 'married', 'Católica', null) $$,
  'P0001', 'visa_salary_required', 'titular tem de indicar o salário');
select throws_ok($$ select public.save_visa_details(tests.id('person_a_holder'), 'Pai', '  ', 'married', 'Católica', 20000) $$,
  'P0001', 'visa_details_required', 'todos os campos são obrigatórios');
select throws_ok($$ select public.save_visa_details(tests.id('person_a_holder'), 'Pai', 'Mãe', 'outro', 'Católica', 20000) $$,
  'P0001', 'visa_details_required', 'estado civil só dos valores previstos');
select lives_ok($$ select public.save_visa_details(tests.id('person_a_holder'), ' José Fictício ', 'Maria Fictícia', 'married', 'Católica', 25000.456) $$,
  'grava os dados do titular');
select is((select (father_name, monthly_salary_aed) from public.person_visa_details where person_id = tests.id('person_a_holder')),
  row('José Fictício'::text, 25000.46::numeric(12,2)), 'limpa espaços e arredonda o salário');
select is((select visa_details_missing from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')),
  true, 'ainda falta o cônjuge');
select lives_ok($$ select public.save_visa_details(tests.id('person_a_spouse'), 'Pai Ana', 'Mãe Ana', 'married', 'Nenhuma', 9999) $$,
  'grava os dados do cônjuge');
select is((select monthly_salary_aed from public.person_visa_details where person_id = tests.id('person_a_spouse')),
  null, 'salário só é guardado no titular');
select is((select visa_details_missing from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')),
  false, 'dados do visto completos');
select is((select count(*) from public.person_visa_details)::int, 2, 'cliente lê os dados do seu processo');
select is(tests.affected($$ update public.person_visa_details set religion = 'x' $$), 0, 'cliente não altera diretamente');
select is((select count(*) from public.activity_log where action = 'person.visa_details_updated')::int, 0,
  'cliente não lê o registo de atividade');

-- Outros perfis
select tests.login('partner_p');
select is_empty($$ select 1 from public.person_visa_details $$, 'parceiro não vê os dados do visto');
select tests.login('client_c');
select is_empty($$ select 1 from public.person_visa_details $$, 'cliente de outra organização não vê');
select throws_ok($$ select public.save_visa_details(tests.id('person_a_holder'), 'A', 'B', 'single', 'C', 1) $$,
  'P0002', 'not_found', 'nem grava em pessoa de outro processo');
select tests.login('staff_x', 'aal1');
select is_empty($$ select 1 from public.person_visa_details $$, 'equipa sem MFA não vê');
select tests.login('staff_y', 'aal2');
select is_empty($$ select 1 from public.person_visa_details $$, 'equipa de outra organização não vê');
select tests.login('staff_x', 'aal2');
select lives_ok($$ update public.person_visa_details set monthly_salary_aed = 30000 where person_id = tests.id('person_a_holder') $$,
  'equipa corrige o salário');
select throws_ok($$ update public.person_visa_details set monthly_salary_aed = 100 where person_id = tests.id('person_a_spouse') $$,
  'P0001', 'salary_only_holder', 'nem a equipa põe salário fora do titular');
select is((select count(*) from public.activity_log where action = 'person.visa_details_updated')::int, 2,
  'gravações do cliente ficam registadas');

-- Retenção: apagados com os documentos sensíveis
select tests.logout();
update public.processes set completed_at = now() - interval '200 days', sensitive_purge_on = current_date - 1
where id = tests.id('proc_a');
select lives_ok($$ select * from public.admin_claim_document_purges(tests.id('org_x'), 10) $$, 'corre a retenção');
select is((select count(*) from public.person_visa_details where process_id = tests.id('proc_a'))::int, 0,
  'dados do visto apagados no fim do prazo de retenção');

select * from finish();
rollback;
