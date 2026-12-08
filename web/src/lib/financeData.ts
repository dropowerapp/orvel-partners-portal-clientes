// Leitura dos dados do Financeiro (a RLS só os mostra à equipa com MFA).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useOrg } from "./OrgProvider";
import { supabase } from "./supabase";
import {
  acceptedPrice,
  type CategoryRow,
  EXPENSE_COLUMNS,
  type ExpenseRow,
  type PaymentLite,
  type RuleRow,
  type SaleLite,
} from "./finance";

export const financeKeys = {
  categories: (org: string) => ["finance-categories", org],
  rules: (org: string) => ["finance-rules", org],
  expenses: (org: string, processId?: string) => ["finance-expenses", org, processId ?? "all"],
  sources: (org: string) => ["finance-sources", org],
};

export function useCategories() {
  const org = useOrg();
  return useQuery({
    queryKey: financeKeys.categories(org.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("expense_categories")
        .select("id, name, position, is_active")
        .eq("organization_id", org.id)
        .order("position")
        .order("name");
      if (error) throw error;
      return (data ?? []) as CategoryRow[];
    },
  });
}

export function useRules() {
  const org = useOrg();
  return useQuery({
    queryKey: financeKeys.rules(org.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("expense_rules")
        .select("id, category_id, description, amount, currency, fx_rate, basis, due_days, is_active")
        .eq("organization_id", org.id)
        .order("created_at");
      if (error) throw error;
      return (data ?? []).map((r) => ({ ...r, amount: Number(r.amount), fx_rate: Number(r.fx_rate), due_days: Number(r.due_days ?? 0) })) as RuleRow[];
    },
  });
}

const numberFields = ["amount", "estimated_amount", "fx_rate", "amount_aed", "estimated_amount_aed"] as const;
function normalize(row: Record<string, unknown>): ExpenseRow {
  const out = { ...row } as Record<string, unknown>;
  for (const f of numberFields) out[f] = out[f] === null || out[f] === undefined ? null : Number(out[f]);
  return out as unknown as ExpenseRow;
}

/** Custos da organização, ou só de um processo. */
export function useExpenses(processId?: string) {
  const org = useOrg();
  return useQuery({
    queryKey: financeKeys.expenses(org.id, processId),
    queryFn: async () => {
      let query = supabase.from("expenses").select(EXPENSE_COLUMNS).eq("organization_id", org.id);
      if (processId) query = query.eq("process_id", processId);
      const { data, error } = await query.order("expense_on", { ascending: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => normalize(r as Record<string, unknown>));
    },
  });
}

export interface ProcessLabel {
  id: string;
  client_name: string;
  plan_name: string | null;
  sale_price_aed: number | null;
  /** Processo de teste: não conta no Financeiro. */
  excluded: boolean;
}

/** Receitas (pagamentos), vendas (propostas aceites) e nomes dos processos, para o dashboard.
 * Os processos marcados como teste (process_internal.exclude_from_finance) ficam de fora das
 * vendas e dos pagamentos; `excluded` serve para tirar também os custos deles. */
export function useFinanceSources() {
  const org = useOrg();
  return useQuery({
    queryKey: financeKeys.sources(org.id),
    queryFn: async () => {
      const [payments, proposals, processes, internal] = await Promise.all([
        supabase.from("payments").select("process_id, amount_aed, amount_paid_aed, status, due_on, paid_on").eq("organization_id", org.id),
        supabase.from("proposals").select("process_id, reference, plans, chosen_plan, accepted_at").eq("organization_id", org.id)
          .eq("status", "accepted"),
        supabase.from("processes").select("id, plan_name, client:clients(full_name)").eq("organization_id", org.id),
        supabase.from("process_internal").select("process_id, sale_price_aed, exclude_from_finance").eq("organization_id", org.id),
      ]);
      for (const r of [payments, proposals, processes, internal]) if (r.error) throw r.error;
      const salePrice = new Map<string, number | null>(
        (internal.data ?? []).map((r) => [r.process_id as string, r.sale_price_aed === null ? null : Number(r.sale_price_aed)]),
      );
      const excluded = new Set((internal.data ?? []).filter((r) => r.exclude_from_finance).map((r) => r.process_id as string));
      const sales: SaleLite[] = (proposals.data ?? []).filter((p) => !excluded.has(p.process_id as string)).map((p) => ({
        process_id: p.process_id as string,
        reference: p.reference as string,
        accepted_on: String(p.accepted_at ?? "").slice(0, 10),
        price_aed: salePrice.get(p.process_id as string) ?? acceptedPrice((p.plans ?? []) as { name: string; price_aed: number }[], p.chosen_plan as string | null),
      }));
      const processList: ProcessLabel[] = (processes.data ?? []).map((p) => {
        const client = p.client as unknown as { full_name: string } | { full_name: string }[] | null;
        const name = Array.isArray(client) ? client[0]?.full_name : client?.full_name;
        const sale = sales.find((s) => s.process_id === p.id);
        return { id: p.id as string, client_name: name ?? "—", plan_name: p.plan_name as string | null, sale_price_aed: sale?.price_aed ?? salePrice.get(p.id as string) ?? null, excluded: excluded.has(p.id as string) };
      });
      return {
        excluded,
        payments: (payments.data ?? []).filter((p) => !excluded.has(p.process_id as string)).map((p) => ({
          ...p,
          amount_aed: Number(p.amount_aed),
          amount_paid_aed: Number(p.amount_paid_aed),
        })) as PaymentLite[],
        sales,
        processes: processList,
      };
    },
  });
}

/** Depois de gravar custos: refresca listas, dashboard e o processo. */
export function useInvalidateFinance() {
  const org = useOrg();
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["finance-expenses", org.id] }),
      client.invalidateQueries({ queryKey: financeKeys.sources(org.id) }),
    ]);
}
