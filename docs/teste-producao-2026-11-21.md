# Teste completo em produção — 2026-11-20/21

Projeto: `orvel-portal-producao` (`ilwkiruybzxplnhwcwrs`), portal em `https://portal.orvelpartners.com`.
Cliente fictício `teste.producao@exemplo.test`, processo «TESTE PRODUÇÃO 20-11». Ações da equipa feitas no
portal com a conta hello@; ações do cliente por script (sessão criada sem email, com a chave de serviço).

## Resultado: 19/19 verificações

**Cliente (12)**: liga a conta; o portal pede o aviso de privacidade v2; nada visível antes de o confirmar;
confirma o aviso; vê a proposta mas não o processo; descarrega o PDF da proposta (link de 60 s, igual ao
original; sem sessão → 401); aceita a proposta; não vê dados internos nem o processo de outro cliente; vê
pedidos, percurso e prazos; ficheiros proibidos recusados (texto, >10 MB, pasta de emitidos, outro processo);
envia v1 e o pedido passa a enviado; não lê o ficheiro diretamente nem se aprova a si próprio.

**Equipa → cliente (7)**: «Pedir correção» com motivo → o cliente vê o motivo; reenvia v2; a equipa aprova
→ o cliente descarrega v2 (igual ao enviado); documento emitido «Visível ao cliente» → o cliente descarrega-o
(igual ao original); documento «Só equipa» não aparece ao cliente; a data de validade do documento emitido criou
o prazo automaticamente (21/11/2027) e o cliente vê-o.

## Limpeza

Os ficheiros e documentos foram apagados pelo script. A proposta aceite não pode ser apagada
(`proposal_accepted_is_locked` — proteção do registo jurídico, funcionou). Com autorização, numa só transação
com guardas: proteção desligada só para apagar a proposta de teste e religada logo; processo, cliente, conta e
atividade do processo apagados. Verificação final: tudo a 0, proteção ativa, processo de teste antigo intacto.

Efeito secundário: a referência ORV-2026-002 foi usada pelo teste; a próxima proposta real será ORV-2026-003.

## Pendente

- ~~Limite de emails de autenticação 2/hora~~ — subido para 30/hora em 21/11 com OK da responsável
  (`rate_limit_email_sent` 2 → 30, verificado). Os emails seguem pelo Send Email Hook → Resend, por isso
  `smtp_host` vazio é o esperado.
- Plano Free do Supabase pausa o projeto após inatividade.
