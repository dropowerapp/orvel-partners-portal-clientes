// Testes da função notify-team com dependências simuladas (dados fictícios).
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildTeamEmail, type EmailMessage, formatAed, type OrgBranding } from "../_shared/email.ts";
import { handleNotify, type NotifyDeps } from "../notify-team/handler.ts";

const ORG: OrgBranding = {
  id: "00000000-0000-0000-0000-0000000000aa",
  name: "Orvel Partners",
  slug: "orvel",
  hostname: "portal.orvelpartners.com",
  logo_path: null,
  theme: null,
  email_from_name: "Orvel Partners",
  email_from_address: "hello@orvelpartners.com",
  email_reply_to: "hello@orvelpartners.com",
  contact_email: "hello@orvelpartners.com",
  contact_whatsapp: null,
  default_locale: "pt-PT",
};
const PROCESS_ID = "33333333-3333-4333-8333-333333333333";
const PAYLOAD = {
  client_name: "Rui Fictício",
  client_email: "rui.ficticio@exemplo.test",
  reference: "ORV-2026-012-B",
  plan: "Foundation",
  price_aed: 34450,
};

function setup(options: { claimError?: string; failSend?: boolean; actor?: boolean } = {}) {
  const sent: EmailMessage[] = [];
  const marks: Record<string, unknown>[] = [];
  const deps: NotifyDeps = {
    env: { ALLOWED_ORIGINS: "https://portal.orvelpartners.com" },
    getActor: () => Promise.resolve(options.actor === false ? null : { id: "actor" }),
    adminRpc: <T>(fn: string, args: Record<string, unknown>) => {
      if (fn === "admin_claim_team_notices") {
        if (options.claimError) return Promise.resolve({ data: null, error: { message: options.claimError } });
        return Promise.resolve({
          data: {
            process_id: PROCESS_ID,
            organization: ORG,
            emails: [
              { id: 1, template: "team_proposal_accepted", to_email: "hello@orvelpartners.com", payload: PAYLOAD },
              { id: 2, template: "team_invoice_requested", to_email: "hello@orvelpartners.com", payload: PAYLOAD },
            ],
          } as T,
          error: null,
        });
      }
      marks.push({ fn, ...args });
      return Promise.resolve({ data: null, error: null });
    },
    sendEmail: (message) => {
      if (options.failSend) return Promise.reject(new Error("email_send_failed:500"));
      sent.push(message);
      return Promise.resolve();
    },
  };
  return { deps, sent, marks };
}

function request(body: unknown, auth = "Bearer token") {
  return new Request("https://x.supabase.co/functions/v1/notify-team", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json", origin: "https://portal.orvelpartners.com" },
    body: JSON.stringify(body),
  });
}

Deno.test("envia os avisos em fila e marca-os como enviados", async () => {
  const { deps, sent, marks } = setup();
  const res = await handleNotify(request({ process_id: PROCESS_ID }), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, sent: 2, failed: 0 });
  assertEquals(sent.length, 2);
  assertEquals(sent[0].to.email, "hello@orvelpartners.com");
  assertEquals(sent[0].replyTo.email, "rui.ficticio@exemplo.test");
  assertStringIncludes(sent[0].subject, "ORV-2026-012-B");
  assertStringIncludes(sent[1].subject, "Pedido de fatura");
  assertStringIncludes(sent[0].text, `https://portal.orvelpartners.com/equipa/processos/${PROCESS_ID}`);
  assertEquals(marks.map((m) => [m.p_id, m.p_ok]), [[1, true], [2, true]]);
});

Deno.test("falha no envio fica registada para nova tentativa", async () => {
  const { deps, marks } = setup({ failSend: true });
  const res = await handleNotify(request({ process_id: PROCESS_ID }), deps);
  assertEquals(await res.json(), { ok: false, sent: 0, failed: 2 });
  assertEquals(marks.map((m) => m.p_ok), [false, false]);
});

Deno.test("recusa sem sessão, sem processo válido ou fora do processo", async () => {
  assertEquals((await handleNotify(request({ process_id: PROCESS_ID }, ""), setup().deps)).status, 401);
  assertEquals((await handleNotify(request({ process_id: "x" }), setup().deps)).status, 400);
  assertEquals((await handleNotify(request({ process_id: PROCESS_ID }), setup({ actor: false }).deps)).status, 401);
  const res = await handleNotify(request({ process_id: PROCESS_ID }), setup({ claimError: "not_found" }).deps);
  assertEquals(res.status, 404);
});

Deno.test("email da equipa escapa o HTML e mostra o valor em AED", () => {
  const message = buildTeamEmail({
    template: "team_proposal_accepted",
    org: ORG,
    to: "hello@orvelpartners.com",
    processUrl: "https://portal.orvelpartners.com/equipa/processos/1",
    payload: { ...PAYLOAD, client_name: "<b>Rui</b>" },
  });
  assertStringIncludes(message.html, "&lt;b&gt;Rui&lt;/b&gt;");
  assertStringIncludes(message.text, formatAed(34450));
  assertEquals(formatAed(null), "—");
});
