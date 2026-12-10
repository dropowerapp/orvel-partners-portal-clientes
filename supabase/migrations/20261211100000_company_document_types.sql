-- Novos documentos que a equipa carrega: UBO, E-Legal e Resolution (resoluções dos sócios).
-- Ficam logo a seguir aos Estatutos (MOA). Vale para as organizações existentes e para as novas.

create or replace function private.install_company_document_types(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.document_types (organization_id, key, direction, is_sensitive, position, label) values
    (p_org, 'ubo',                    'issued', false, 32, '{"pt-PT": "UBO", "en": "UBO"}'),
    (p_org, 'e_legal',                'issued', false, 34, '{"pt-PT": "E-Legal (SHAREHOLDER RESOLUTIONS)", "en": "E-Legal (SHAREHOLDER RESOLUTIONS)"}'),
    (p_org, 'shareholder_resolution', 'issued', false, 36, '{"pt-PT": "Resolution (SHAREHOLDER RESOLUTIONS)", "en": "Resolution (SHAREHOLDER RESOLUTIONS)"}')
  on conflict (organization_id, key, direction) do nothing;
end
$$;
revoke all on function private.install_company_document_types(uuid) from public, anon, authenticated;

create or replace function private.organizations_company_document_types() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.install_company_document_types(new.id);
  return new;
end
$$;
revoke all on function private.organizations_company_document_types() from public, anon, authenticated;

create trigger install_company_document_types after insert on public.organizations
  for each row execute function private.organizations_company_document_types();

select private.install_company_document_types(o.id) from public.organizations o;
