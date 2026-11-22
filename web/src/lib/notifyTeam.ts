// Pede à Edge Function notify-team que envie os avisos à equipa deste processo (proposta aceite,
// pedido de fatura). Os avisos já ficaram na fila da base de dados: se este pedido falhar, ficam
// lá e são enviados na próxima chamada. Nunca bloqueia o cliente.
import { supabase } from "./supabase";

export async function notifyTeam(processId: string | undefined): Promise<void> {
  if (!processId) return;
  try {
    await supabase.functions.invoke("notify-team", { body: { process_id: processId } });
  } catch {
    // fica na fila
  }
}
