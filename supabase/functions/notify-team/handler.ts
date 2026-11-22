// Avisos à equipa por email (proposta aceite, pedido de fatura).
// Chamada pelo portal logo a seguir à ação do cliente: POST { process_id } com o token da sessão.
//
// 1. Confirma quem chama (token).
// 2. A base de dados reserva os avisos em fila desse processo, só se quem chama for o cliente do
//    processo ou da equipa da organização (admin_claim_team_notices).
// 3. Envia cada aviso para o email da equipa e regista o resultado. O que falhar fica na fila e é
//    tentado na próxima chamada.
import { buildTeamEmail, type EmailMessage, type OrgBranding, portalUrl, type TeamNoticeTemplate } from "../_shared/email.ts";
import { corsHeaders, dbErrorCode, errorResponse, isUuid, json } from "../_shared/http.ts";

export interface NotifyEnv {
  PUBLIC_SITE_URL?: string;
  ALLOWED_ORIGINS?: string;
  SUPABASE_URL?: string;
}

type RpcResult<T> = { data: T | null; error: { message: string } | null };

export interface NotifyDeps {
  env: NotifyEnv;
  getActor(authorization: string): Promise<{ id: string } | null>;
  adminRpc<T>(fn: string, args: Record<string, unknown>): Promise<RpcResult<T>>;
  sendEmail(message: EmailMessage): Promise<void>;
}

interface ClaimedNotice {
  id: number;
  template: string;
  to_email: string;
  payload: Record<string, unknown>;
}

interface Claim {
  process_id: string;
  organization: OrgBranding;
  emails: ClaimedNotice[];
}

const TEMPLATES: TeamNoticeTemplate[] = ["team_proposal_accepted", "team_invoice_requested"];

export async function handleNotify(req: Request, deps: NotifyDeps): Promise<Response> {
  const cors = corsHeaders(req.headers.get("origin"), deps.env.ALLOWED_ORIGINS);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return errorResponse("method_not_allowed", 405, cors);

  const authorization = req.headers.get("authorization") ?? "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) return errorResponse("not_authenticated", 401, cors);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("invalid_request", 400, cors);
  }
  const processId = (body as { process_id?: unknown })?.process_id;
  if (!isUuid(processId)) return errorResponse("invalid_request", 400, cors);

  const actor = await deps.getActor(authorization);
  if (!actor) return errorResponse("not_authenticated", 401, cors);

  const claim = await deps.adminRpc<Claim>("admin_claim_team_notices", { p_process_id: processId, p_actor: actor.id });
  if (claim.error || !claim.data) {
    const { code, status } = dbErrorCode(claim.error?.message ?? "not_found");
    return errorResponse(code, status, cors);
  }

  const { organization, emails } = claim.data;
  let sent = 0;
  let failed = 0;
  for (const notice of emails) {
    try {
      if (!TEMPLATES.includes(notice.template as TeamNoticeTemplate)) throw new Error(`unknown_template:${notice.template}`);
      const processUrl = new URL(`/equipa/processos/${processId}`, portalUrl(organization, deps.env)).toString();
      const message = buildTeamEmail({
        template: notice.template as TeamNoticeTemplate,
        org: organization,
        to: notice.to_email,
        processUrl,
        payload: notice.payload as Parameters<typeof buildTeamEmail>[0]["payload"],
        supabaseUrl: deps.env.SUPABASE_URL,
      });
      await deps.sendEmail(message);
      await deps.adminRpc("admin_mark_team_notice", { p_id: notice.id, p_ok: true });
      sent++;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error("notify-team: envio falhou", reason);
      await deps.adminRpc("admin_mark_team_notice", { p_id: notice.id, p_ok: false, p_error: reason });
      failed++;
    }
  }

  return json({ ok: failed === 0, sent, failed }, 200, cors);
}
