// Testes da função notify-client com dependências simuladas (dados fictícios).
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildClientEmail, type EmailMessage, type OrgBranding } from "../_shared/email.ts";
import { handleNotifyClient, type NotifyClientDeps, type ProcessNotices } from "../notify-client/handler.ts";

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
const SECRET = "s".repeat(40);
const CLIENT = "rui.ficticio@exemplo.test";

function groups(): ProcessNotices[] {
  return [{
    process_id: PROCESS_ID,
    client_name: "Rui Fictício",
    organization: ORG,
    emails: [
      {
        id: 1,
        template: "client_document_rejected",
        to_email: CLIENT,
        locale: "pt-PT",
        payload: { document: "Passaporte", person: "Rui Fictício", reason: "Fotografia desfocada." },
      },
      {
        id: 2,
        template: "client_document_rejected",
        to_email: CLIENT,
        locale: "pt-PT",
        payload: { document: "Fotografia", person: "Ana Fictícia", reason: "Fundo escuro." },
      },
      {
        id: 3,
        template: "client_document_issued",
        to_email: CLIENT,
        locale: "pt-PT",
        payload: { document: "Estatutos da empresa", person: null },
      },
    ],
  }];
}

function setup(options: { claimError?: string; failSend?: boolean; actor?: boolean } = {}) {
  const sent: EmailMessage[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const deps: NotifyClientDeps = {
    env: { ALLOWED_ORIGINS: "https://portal.orvelpartners.com", CLIENT_NOTICES_SECRET: SECRET },
    getActor: () => Promise.resolve(options.actor === false ? null : { id: "actor" }),
    adminRpc: <T>(fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn.startsWith("admin_claim") || fn === "admin_queue_weekly_client_reminders") {
        if (options.claimError) return Promise.resolve({ data: null, error: { message: options.claimError } });
        return Promise.resolve({ data: groups() as T, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    sendEmail: (message) => {
      if (options.failSend) return Promise.reject(new Error("email_send_failed:500"));
      sent.push(message);
      return Promise.resolve();
    },
  };
  const marks = () => calls.filter((c) => c.fn === "admin_mark_client_notice").map((c) => [c.args.p_id, c.args.p_ok]);
  return { deps, sent, calls, marks };
}

function request(body: unknown, auth = "Bearer token") {
  return new Request("https://x.supabase.co/functions/v1/notify-client", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json", origin: "https://portal.orvelpartners.com" },
    body: JSON.stringify(body),
  });
}

Deno.test("equipa: junta os avisos do mesmo tipo num só email e marca-os", async () => {
  const { deps, sent, calls, marks } = setup();
  const res = await handleNotifyClient(request({ process_id: PROCESS_ID }), deps);
  assertEquals(await res.json(), { ok: true, sent: 2, failed: 0 });
  assertEquals(calls[0], { fn: "admin_claim_client_notices", args: { p_process_id: PROCESS_ID, p_actor: "actor" } });
  assertEquals(sent.length, 2);
  assertEquals(sent[0].to.email, CLIENT);
  assertEquals(sent[0].subject, "Precisamos que envie de novo 2 documentos");
  assertStringIncludes(sent[0].text, "Fotografia desfocada.");
  assertStringIncludes(sent[0].text, "https://portal.orvelpartners.com");
  assertEquals(sent[1].subject, "Tem um documento novo no portal");
  assertEquals(marks(), [[1, true], [2, true], [3, true]]);
});

Deno.test("falha no envio fica na fila para nova tentativa", async () => {
  const { deps, marks } = setup({ failSend: true });
  const res = await handleNotifyClient(request({ process_id: PROCESS_ID }), deps);
  assertEquals(await res.json(), { ok: false, sent: 0, failed: 2 });
  assertEquals(marks(), [[1, false], [2, false], [3, false]]);
});

Deno.test("tarefa agendada: segredo certo escolhe o modo", async () => {
  const flush = setup();
  assertEquals((await handleNotifyClient(request({ mode: "flush" }, `Bearer ${SECRET}`), flush.deps)).status, 200);
  assertEquals(flush.calls[0].fn, "admin_claim_due_client_notices");
  const weekly = setup();
  assertEquals((await handleNotifyClient(request({ mode: "weekly" }, `Bearer ${SECRET}`), weekly.deps)).status, 200);
  assertEquals(weekly.calls[0].fn, "admin_queue_weekly_client_reminders");
  assertEquals((await handleNotifyClient(request({ mode: "outro" }, `Bearer ${SECRET}`), setup().deps)).status, 400);
});

Deno.test("sem o segredo certo, o modo agendado não corre", async () => {
  const wrong = setup();
  const res = await handleNotifyClient(request({ mode: "weekly" }, `Bearer ${"x".repeat(40)}`), wrong.deps);
  assertEquals(res.status, 400);
  assert(!wrong.calls.some((c) => c.fn === "admin_queue_weekly_client_reminders"));
  const short = setup();
  short.deps.env.CLIENT_NOTICES_SECRET = "curto";
  assertEquals((await handleNotifyClient(request({ mode: "weekly" }, "Bearer curto"), short.deps)).status, 400);
});

Deno.test("recusa sem sessão, sem processo válido ou fora da equipa", async () => {
  assertEquals((await handleNotifyClient(request({ process_id: PROCESS_ID }, ""), setup().deps)).status, 401);
  assertEquals((await handleNotifyClient(request({ process_id: "x" }), setup().deps)).status, 400);
  assertEquals((await handleNotifyClient(request({ process_id: PROCESS_ID }), setup({ actor: false }).deps)).status, 401);
  assertEquals(
    (await handleNotifyClient(request({ process_id: PROCESS_ID }), setup({ claimError: "not_found" }).deps)).status,
    404,
  );
});

Deno.test("lembrete semanal lista os passos e escapa o HTML", () => {
  const message = buildClientEmail({
    template: "client_weekly_reminder",
    org: ORG,
    locale: "pt-PT",
    to: { email: CLIENT, name: "<b>Rui</b>" },
    payloads: [{ items: [{ kind: "send_documents", count: 3 }, { kind: "visa_details", count: 0 }] }],
    portal: "https://portal.orvelpartners.com",
  });
  assertEquals(message.subject, "Faltam 2 passos da sua parte");
  assertStringIncludes(message.text, "Enviar 3 documentos");
  assertStringIncludes(message.html, "&lt;b&gt;Rui&lt;/b&gt;");
});
