-- Tipos de documento da empresa: UBO, E-Legal e Resolution.
begin;
select no_plan();
select tests.seed_fixtures();

select is((select count(*) from public.document_types
  where organization_id = tests.id('org_x') and direction = 'issued'
    and key in ('ubo', 'e_legal', 'shareholder_resolution'))::int, 3,
  'a organização tem os três tipos novos para carregar');
select is((select label ->> 'pt-PT' from public.document_types
  where organization_id = tests.id('org_x') and key = 'e_legal'),
  'E-Legal (SHAREHOLDER RESOLUTIONS)', 'nome do E-Legal');
select ok((select position from public.document_types where organization_id = tests.id('org_x') and key = 'moa' and direction = 'issued')
  < (select position from public.document_types where organization_id = tests.id('org_x') and key = 'ubo')
  and (select position from public.document_types where organization_id = tests.id('org_x') and key = 'shareholder_resolution')
  < (select position from public.document_types where organization_id = tests.id('org_x') and key = 'office_contract' and direction = 'issued'),
  'aparecem logo a seguir aos Estatutos');

-- Correr de novo não duplica.
select lives_ok($$ select private.install_company_document_types(tests.id('org_x')) $$, 'pode correr de novo');
select is((select count(*) from public.document_types
  where organization_id = tests.id('org_x') and key in ('ubo', 'e_legal', 'shareholder_resolution'))::int, 3, 'sem duplicados');

-- Organização nova recebe os três.
insert into public.organizations (name, slug, hostnames, email_from_name, email_from_address, team_notification_email, proposal_ref_prefix)
values ('Org Fictícia Nova', 'org-ficticia-nova', '{nova.exemplo.test}', 'Nova', 'hello@nova.exemplo.test', 'equipa@nova.exemplo.test', 'TSN');
select is((select count(*) from public.document_types t join public.organizations o on o.id = t.organization_id
  where o.slug = 'org-ficticia-nova' and t.key in ('ubo', 'e_legal', 'shareholder_resolution'))::int, 3,
  'organização nova recebe os três tipos');

select * from finish();
rollback;
