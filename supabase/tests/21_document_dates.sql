-- Editar as datas de um documento emitido: o prazo ligado acompanha a validade.
begin;
select no_plan();
select tests.seed_fixtures();

create temporary table dd as select
 (select id from public.document_types where organization_id = tests.id('org_x') and key = 'trade_licence' and direction = 'issued') as licence_type,
 (select id from public.document_types where organization_id = tests.id('org_x') and key = 'moa' and direction = 'issued') as moa_type,
 tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/licenca.pdf' as licence_path,
 tests.id('org_x') || '/' || tests.id('proc_a') || '/issued/estatutos.pdf' as moa_path,
 null::uuid as licence_id, null::uuid as moa_id;
grant select, update on dd to authenticated;
select tests.put_object(licence_path) from dd;
select tests.put_object(moa_path) from dd;

select tests.login('staff_x', 'aal2');
update dd set licence_id = public.register_issued_document(tests.id('proc_a'), licence_type, licence_path, 'licenca.pdf',
  p_issued_on := current_date, p_expires_on := current_date);
update dd set moa_id = public.register_issued_document(tests.id('proc_a'), moa_type, moa_path, 'estatutos.pdf');
select is((select due_on from public.deadlines where document_id = (select licence_id from dd)), current_date, 'prazo inicial = validade errada');

-- Corrigir a validade para daqui a um ano.
select lives_ok($$ select public.update_document_dates((select licence_id from dd), current_date - 1, current_date + 364) $$,
  'equipa corrige as datas');
select is((select expires_on from public.documents where id = (select licence_id from dd)), current_date + 364, 'validade nova gravada');
select is((select issued_on from public.documents where id = (select licence_id from dd)), current_date - 1, 'emissão nova gravada');
select is((select due_on from public.deadlines where document_id = (select licence_id from dd)), current_date + 364, 'o prazo acompanha a validade');
select is((select status::text from public.deadlines where document_id = (select licence_id from dd)), 'open', 'prazo continua em aberto');
select is((select count(*)::int from public.deadlines where document_id = (select licence_id from dd)), 1, 'sem prazos duplicados');
select ok(exists (select 1 from public.activity_log where entity_id = (select licence_id from dd) and action = 'document.dates_changed'),
  'fica registado na atividade');

-- Datas inválidas.
select throws_ok($$ select public.update_document_dates((select licence_id from dd), current_date, current_date - 1) $$,
  'P0001', 'document_dates_invalid', 'validade antes da emissão é recusada');

-- Documento sem prazo: só grava a data.
select lives_ok($$ select public.update_document_dates((select moa_id from dd), current_date, current_date + 30) $$,
  'estatutos aceitam datas');
select is((select count(*)::int from public.deadlines where document_id = (select moa_id from dd)), 0, 'tipo sem prazo não cria prazo');

-- Tirar a validade dispensa o prazo; voltar a pô-la reabre-o.
select lives_ok($$ select public.update_document_dates((select licence_id from dd), null, null) $$, 'pode tirar as datas');
select is((select status::text from public.deadlines where document_id = (select licence_id from dd)), 'dismissed', 'sem validade, prazo dispensado');
select lives_ok($$ select public.update_document_dates((select licence_id from dd), null, current_date + 364) $$, 'volta a pôr a validade');
select is((select status::text from public.deadlines where document_id = (select licence_id from dd)), 'open', 'prazo reaberto');

-- Documentos recebidos do cliente não são editáveis por aqui.
select throws_ok($$ select public.update_document_dates(tests.id('doc_a_passport'), null, current_date) $$,
  'P0002', 'not_found', 'só documentos emitidos');

-- Outras pessoas não podem.
select tests.login('staff_y', 'aal2');
select throws_ok($$ select public.update_document_dates((select licence_id from dd), null, current_date + 10) $$,
  'P0002', 'not_found', 'outra organização não edita');
select tests.login('client_a');
select throws_ok($$ select public.update_document_dates((select licence_id from dd), null, current_date + 10) $$,
  'P0002', 'not_found', 'cliente não edita');
select tests.logout();

select * from finish();
rollback;
