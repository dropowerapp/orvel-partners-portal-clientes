// Edge Function notify-team (ver handler.ts). verify_jwt fica ligado (config.toml).
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { sendEmail } from "../_shared/email.ts";
import { handleNotify } from "./handler.ts";

const env = Deno.env.toObject();
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve((req) =>
  handleNotify(req, {
    env,
    async getActor(authorization) {
      const token = authorization.replace(/^Bearer\s+/i, "");
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : { id: data.user.id };
    },
    async adminRpc(fn, args) {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error };
    },
    sendEmail: (message) => sendEmail(message, env),
  })
);
