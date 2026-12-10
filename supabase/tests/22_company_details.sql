-- Empresa constituída: nome registado, licença e data, guardados no processo pela equipa.
begin;
select no_plan();
select tests.seed_fixtures();

-- Antes de aceitar, o cliente não recebe o nome da empresa.
select tests.login('staff_x', 'aal2');
select lives_ok($$ update public.processes set company_legal_name = 'Empresa Fictícia - FZCO',
  company_licence_number = '12345', company_incorporated_on = current_date where id = tests.id('proc_a') $$,
  'equipa guarda o nome registado da empresa');
select is((select company_legal_name from public.processes where id = tests.id('proc_a')), 'Empresa Fictícia - FZCO', 'nome gravado');
select ok(exists (select 1 from public.activity_log where process_id = tests.id('proc_a') and action = 'process.company_updated'),
  'fica registado na atividade');
select throws_ok($$ update public.processes set company_legal_name = '   ' where id = tests.id('proc_a') $$,
  '23514', null, 'nome vazio é recusado');
select throws_ok($$ update public.processes set company_legal_name = repeat('x', 201) where id = tests.id('proc_a') $$,
  '23514', null, 'nome demasiado longo é recusado');

select tests.login('client_a');
select is((select company_legal_name from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')), null,
  'antes da aceitação, o cliente não vê o nome');
select public.accept_proposal(tests.id('proposal_a'), 'Completo', 'fixture de teste');
select is((select company_legal_name from public.get_client_processes(tests.id('org_x')) where id = tests.id('proc_a')),
  'Empresa Fictícia - FZCO', 'depois da aceitação, o cliente vê o nome da empresa');

-- O cliente não muda o nome registado.
update public.processes set company_legal_name = 'Outra' where id = tests.id('proc_a');
select tests.login('staff_x', 'aal2');
select is((select company_legal_name from public.processes where id = tests.id('proc_a')), 'Empresa Fictícia - FZCO',
  'cliente não altera o nome registado');

-- Outra organização não vê nem altera.
select tests.login('staff_y', 'aal2');
select is_empty($$ select 1 from public.processes where id = tests.id('proc_a') $$, 'outra organização não vê');
select tests.logout();

select * from finish();
rollback;
