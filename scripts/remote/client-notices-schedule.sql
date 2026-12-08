-- Agendamento dos avisos ao cliente (não faz parte das migrações; corre uma vez por projeto,
-- depois do deploy de notify-client e de definir CLIENT_NOTICES_SECRET na Edge Function).
-- Requer dois segredos no Vault (criados pelo runner, nunca no Git):
--   client_notices_url    = https://<projeto>.supabase.co/functions/v1/notify-client
--   client_notices_secret = mesmo valor de CLIENT_NOTICES_SECRET (>= 32 caracteres)
-- Pode correr de novo: substitui os agendamentos com o mesmo nome.
create extension if not exists pg_cron;
create extension if not exists pg_net;

begin;
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name = 'client_notices_url'
    and decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/notify-client$')
    or not exists(select 1 from vault.decrypted_secrets where name = 'client_notices_secret' and length(decrypted_secret) >= 32) then
    raise exception 'client_notices_vault_not_configured';
  end if;
end $$;

-- Avisos que ficaram na fila (por exemplo, se a chamada do portal falhou): todos os dias às
-- 05:00 UTC (09:00 no Dubai).
select cron.schedule('orvel-client-notices-flush', '0 5 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'client_notices_url'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'client_notices_secret')),
    body := '{"mode":"flush"}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);

-- Lembrete semanal: segunda-feira às 05:00 UTC (09:00 no Dubai).
select cron.schedule('orvel-client-weekly-reminder', '0 5 * * 1', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'client_notices_url'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'client_notices_secret')),
    body := '{"mode":"weekly"}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
commit;

select jobname, schedule, active from cron.job where jobname like 'orvel-client-%' order by jobname;
