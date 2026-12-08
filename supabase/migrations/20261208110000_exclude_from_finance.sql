-- Processos de teste: a equipa pode marcar um processo para não contar no Financeiro (vendas,
-- recebimentos e custos ficam fora do resumo, das listas e das exportações). Só a equipa vê a marca.
alter table public.process_internal
  add column exclude_from_finance boolean not null default false;
