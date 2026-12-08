-- Financeiro: categorias, custos (previstos/confirmados/pagos), regras automáticas e custos mensais.
begin;
select no_plan();
select tests.seed_fixtures();

-- Categorias iniciais em cada organização
select is((select count(*) from public.expense_categories where organization_id = tests.id('org_x'))::int, 14,
  'organização recebe as 14 categorias iniciais');

-- Acesso: só equipa com MFA da própria organização ---------------------------------------------
insert into public.expenses (id, organization_id, process_id, category_id, description, status, amount)
select tests.id('exp_a'), tests.id('org_x'), tests.id('proc_a'), c.id, 'Exames médicos (teste)', 'estimated', 750
from public.expense_categories c where c.organization_id = tests.id('org_x') and c.name = 'Exames médicos';

select tests.login('staff_x', 'aal1');
select is_empty($$ select 1 from public.expenses $$, 'equipa sem MFA não vê custos');
select tests.login('client_a');
select is_empty($$ select 1 from public.expenses $$, 'cliente não vê custos, nem os do seu processo');
select is_empty($$ select 1 from public.expense_categories $$, 'cliente não vê categorias');
select tests.login('partner_p');
select is_empty($$ select 1 from public.expenses $$, 'parceiro não vê custos');
select tests.login('staff_y', 'aal2');
select is_empty($$ select 1 from public.expenses $$, 'equipa de outra organização não vê custos');
select is(tests.affected($$ update public.expenses set amount = 1 $$), 0, 'nem os altera');

select tests.login('staff_x', 'aal2');
select is((select count(*) from public.expenses)::int, 1, 'equipa com MFA vê os custos da organização');

-- Custos da empresa e conversão de moeda ---------------------------------------------------------
select lives_ok($$ insert into public.expenses (organization_id, category_id, description, status, currency, amount, fx_rate, expense_on)
  select tests.id('org_x'), c.id, 'Software (teste)', 'confirmed', 'EUR', 100, 4.1, date '2026-12-01'
  from public.expense_categories c where c.organization_id = tests.id('org_x') and c.name = 'Software' $$,
  'regista custo da empresa em EUR');
select is((select amount_aed from public.expenses where description = 'Software (teste)'), 410.00::numeric(12,2),
  'converte para AED com a taxa indicada');
select throws_ok($$ insert into public.expenses (organization_id, category_id, status, currency, amount, fx_rate)
  select tests.id('org_x'), c.id, 'confirmed', 'AED', 10, 2 from public.expense_categories c where c.organization_id = tests.id('org_x') limit 1 $$,
  '23514', null, 'em AED a taxa é sempre 1');
select throws_ok($$ insert into public.expenses (organization_id, category_id, status, amount)
  select tests.id('org_x'), c.id, 'paid', 10 from public.expense_categories c where c.organization_id = tests.id('org_x') limit 1 $$,
  '23514', null, 'pago exige data de pagamento');
select throws_ok($$ insert into public.expenses (organization_id, category_id, status, amount, receipt_path)
  select tests.id('org_x'), c.id, 'confirmed', 10, tests.id('org_y') || '/financeiro/custos/x/f.pdf'
  from public.expense_categories c where c.organization_id = tests.id('org_x') limit 1 $$,
  '23514', null, 'comprovativo só na pasta do próprio custo');
select throws_ok($$ insert into public.expenses (organization_id, process_id, category_id, status, amount)
  select tests.id('org_x'), tests.id('proc_c'), c.id, 'confirmed', 10 from public.expense_categories c where c.organization_id = tests.id('org_x') limit 1 $$,
  '23503', null, 'não liga custo a processo de outra organização');

-- Confirmar o valor real de uma estimativa
select lives_ok($$ update public.expenses set estimated_amount = amount, amount = 820, status = 'confirmed' where id = tests.id('exp_a') $$,
  'confirma o valor real');
select is((select (estimated_amount_aed, amount_aed) from public.expenses where id = tests.id('exp_a')),
  row(750.00::numeric(12,2), 820.00::numeric(12,2)), 'guarda a estimativa e o valor real');

-- Regras: custos previstos criados na aceitação ---------------------------------------------------
select lives_ok($$ insert into public.expense_rules (organization_id, category_id, description, amount, basis)
  select tests.id('org_x'), c.id, 'Exames médicos', 500, 'visa' from public.expense_categories c
  where c.organization_id = tests.id('org_x') and c.name = 'Exames médicos' $$, 'cria regra por visto');
update public.expense_rules set due_days = 30 where description = 'Exames médicos';
select throws_ok($$ update public.expense_rules set due_days = 400 where description = 'Exames médicos' $$,
  '23514', null, 'prazo da regra no máximo 365 dias');
select lives_ok($$ insert into public.expense_rules (organization_id, category_id, description, amount, basis)
  select tests.id('org_x'), c.id, 'Licença (estimativa)', 12000, 'process' from public.expense_categories c
  where c.organization_id = tests.id('org_x') and c.name = 'Licença e zona franca' $$, 'cria regra por processo');

select tests.logout();
update public.processes set visa_count = 3 where id = tests.id('proc_a');
select tests.login('client_a');
select lives_ok($$ select public.accept_proposal(tests.id('proposal_a'), 'Completo', 'Teste') $$, 'cliente aceita');
select tests.logout();
select is((select amount from public.expenses where process_id = tests.id('proc_a') and description like 'Exames médicos (3 ×%'),
  1500.00::numeric(12,2), 'regra por visto: 3 vistos × 500');
select is((select status::text from public.expenses where process_id = tests.id('proc_a') and description = 'Licença (estimativa)'),
  'estimated', 'regra por processo cria custo previsto');
select is((select expense_on - (select accepted_at::date from public.proposals where id = tests.id('proposal_a'))
  from public.expenses where process_id = tests.id('proc_a') and description like 'Exames médicos (3 ×%'),
  30, 'custo previsto fica com a data da aceitação + prazo da regra');
select is((select expense_on - (select accepted_at::date from public.proposals where id = tests.id('proposal_a'))
  from public.expenses where process_id = tests.id('proc_a') and description = 'Licença (estimativa)'),
  0, 'sem prazo, fica na data da aceitação');

-- Custos mensais ---------------------------------------------------------------------------------
insert into public.expenses (id, organization_id, category_id, description, status, amount, expense_on, paid_on, recurring)
select tests.id('exp_monthly'), tests.id('org_x'), c.id, 'Contabilista (mensal)', 'paid', 300,
  (date_trunc('month', now()) - interval '2 months')::date, (date_trunc('month', now()) - interval '2 months')::date, true
from public.expense_categories c where c.organization_id = tests.id('org_x') and c.name = 'Contabilidade e jurídico';

select tests.login('staff_x', 'aal2');
select is(public.generate_recurring_expenses(tests.id('org_x')), 2, 'cria os 2 meses em falta até ao mês atual');
select is(public.generate_recurring_expenses(tests.id('org_x')), 0, 'chamar outra vez não duplica');
select is((select count(*) from public.expenses where recurring_parent_id = tests.id('exp_monthly') and status = 'estimated')::int, 2,
  'os meses novos ficam como previstos');
select tests.login('staff_y', 'aal2');
select throws_ok($$ select public.generate_recurring_expenses(tests.id('org_x')) $$, 'P0002', 'not_found',
  'outra organização não gera custos');

-- Processo de teste: marca só visível à equipa
select tests.login('staff_x', 'aal2');
select lives_ok($$ update public.process_internal set exclude_from_finance = true where process_id = tests.id('proc_a') $$,
  'equipa marca o processo como teste (fora do Financeiro)');
select tests.login('client_a');
select is_empty($$ select 1 from public.process_internal $$, 'cliente não vê a marca');
select tests.logout();

select * from finish();
rollback;
