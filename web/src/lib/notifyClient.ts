// Pede à Edge Function notify-client que envie já os avisos ao cliente deste processo (documento
// recusado, documento novo). Os avisos já ficaram na fila da base de dados: se este pedido falhar,
// a tarefa diária envia-os. Nunca bloqueia a equipa.
import { supabase } from "./supabase";

export function notifyClient(processId: string | undefined): void {
  if (!processId) return;
  supabase.functions.invoke("notify-client", { body: { process_id: processId } }).catch(() => {
    // fica na fila
  });
}
