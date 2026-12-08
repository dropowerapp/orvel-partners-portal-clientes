// Avisos ao cliente por email (documento recusado, documento novo, lembrete semanal).
//
// Duas formas de chamar (POST):
// 1. Pelo portal da equipa, logo a seguir à ação: { process_id } com o token da sessão. A base de
//    dados confirma que quem chama é da equipa da organização (admin_claim_client_notices).
// 2. Pela tarefa agendada (pg_cron + pg_net), com o segredo dedicado CLIENT_NOTICES_SECRET:
//    { mode: "flush" } envia o que ficou na fila; { mode: "weekly" } cria e envia os lembretes.
// Os avisos do mesmo tipo e processo seguem num só email. O que falhar fica na fila.
import { timingSafeEqual } from "node:crypto";
import {
  buildClientEmail,
  CLIENT_NOTICE_TEMPLATES,
  type ClientNoticePayload,
  type ClientNoticeTemplate,
  type EmailMessage,
  type OrgBranding,
  portalUrl,
} from "../_shared/email.ts";
import { corsHeaders, dbErrorCode, errorResponse, isUuid, json } from "../_shared/http.ts";

export interface NotifyClientEnv {
  PUBLIC_SITE_URL?: string;
  ALLOWED_ORIGINS?: string;
  SUPABASE_URL?: string;
  CLIENT_NOTICES_SECRET?: string;
}

type RpcResult<T> = { data: T | null; error: { message: string } | null };

export interface NotifyClientDeps {
  env: NotifyClientEnv;
  getActor(authorization: string): Promise<{ id: string } | null>;
  adminRpc<T>(fn: string, args: Record<string, unknown>): Promise<RpcResult<T>>;
  sendEmail(message: EmailMessage): Promise<void>;
}

interface QueuedNotice {
  id: number;
  template: string;
  to_email: string;
  locale: string | null;
  payload: ClientNoticePayload;
}

export interface ProcessNotices {
  process_id: string;
  client_name: string | null;
  organization: OrgBranding;
  emails: QueuedNotice[];
}

function isCronCall(authorization: string, secret: string | undefined): boolean {
  if (!secret || secret.length < 32) return false;
  const supplied = new TextEncoder().encode(authorization);
  const expected = new TextEncoder().encode(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** Envia os avisos reservados: um email por processo e tipo; regista o resultado de cada aviso. */
export async function sendClaimed(groups: ProcessNotices[], deps: NotifyClientDeps): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const group of groups) {
    const byTemplate = new Map<string, QueuedNotice[]>();
    for (const notice of group.emails) byTemplate.set(notice.template, [...(byTemplate.get(notice.template) ?? []), notice]);
    for (const [template, notices] of byTemplate) {
      const ids = notices.map((n) => n.id);
      try {
        if (!CLIENT_NOTICE_TEMPLATES.includes(template as ClientNoticeTemplate)) throw new Error(`unknown_template:${template}`);
        const first = notices[0];
        const message = buildClientEmail({
          template: template as ClientNoticeTemplate,
          org: group.organization,
          locale: first.locale,
          to: { email: first.to_email, name: group.client_name },
          payloads: notices.map((n) => n.payload),
          portal: portalUrl(group.organization, deps.env),
          supabaseUrl: deps.env.SUPABASE_URL,
        });
        await deps.sendEmail(message);
        for (const id of ids) await deps.adminRpc("admin_mark_client_notice", { p_id: id, p_ok: true });
        sent++;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error("notify-client: envio falhou", reason);
        for (const id of ids) await deps.adminRpc("admin_mark_client_notice", { p_id: id, p_ok: false, p_error: reason });
        failed++;
      }
    }
  }
  return { sent, failed };
}

export async function handleNotifyClient(req: Request, deps: NotifyClientDeps): Promise<Response> {
  const cors = corsHeaders(req.headers.get("origin"), deps.env.ALLOWED_ORIGINS);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return errorResponse("method_not_allowed", 405, cors);

  const authorization = req.headers.get("authorization") ?? "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) return errorResponse("not_authenticated", 401, cors);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    body = parsed as Record<string, unknown>;
  } catch {
    return errorResponse("invalid_request", 400, cors);
  }

  let claim: RpcResult<ProcessNotices[]>;
  if (isCronCall(authorization, deps.env.CLIENT_NOTICES_SECRET)) {
    if (body.mode === "flush") claim = await deps.adminRpc<ProcessNotices[]>("admin_claim_due_client_notices", {});
    else if (body.mode === "weekly") claim = await deps.adminRpc<ProcessNotices[]>("admin_queue_weekly_client_reminders", {});
    else return errorResponse("invalid_request", 400, cors);
  } else {
    if (!isUuid(body.process_id)) return errorResponse("invalid_request", 400, cors);
    const actor = await deps.getActor(authorization);
    if (!actor) return errorResponse("not_authenticated", 401, cors);
    claim = await deps.adminRpc<ProcessNotices[]>("admin_claim_client_notices", {
      p_process_id: body.process_id,
      p_actor: actor.id,
    });
  }
  if (claim.error || !claim.data) {
    const { code, status } = dbErrorCode(claim.error?.message ?? "not_found");
    return errorResponse(code, status, cors);
  }

  const { sent, failed } = await sendClaimed(claim.data, deps);
  return json({ ok: failed === 0, sent, failed }, 200, cors);
}
