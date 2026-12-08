// Financeiro (só equipa): tipos, períodos, totais do dashboard, margem por processo e exportação.
// Funções puras, testadas à parte. Todos os totais são em AED (os custos em EUR já vêm convertidos
// pela base de dados em amount_aed, com a taxa registada em cada custo).

export type ExpenseStatus = "estimated" | "confirmed" | "paid";
export type Currency = "AED" | "EUR";
export type RuleBasis = "process" | "visa";

export interface ExpenseRow {
  id: string;
  process_id: string | null;
  category_id: string;
  description: string;
  supplier: string | null;
  status: ExpenseStatus;
  currency: Currency;
  amount: number;
  estimated_amount: number | null;
  fx_rate: number;
  amount_aed: number;
  estimated_amount_aed: number | null;
  expense_on: string;
  paid_on: string | null;
  receipt_path: string | null;
  receipt_name: string | null;
  recurring: boolean;
  recurring_parent_id: string | null;
  rule_id: string | null;
  notes: string | null;
}

export const EXPENSE_COLUMNS =
  "id, process_id, category_id, description, supplier, status, currency, amount, estimated_amount, fx_rate, amount_aed, estimated_amount_aed, expense_on, paid_on, receipt_path, receipt_name, recurring, recurring_parent_id, rule_id, notes";

export interface CategoryRow {
  id: string;
  name: string;
  position: number;
  is_active: boolean;
}

export interface RuleRow {
  id: string;
  category_id: string;
  description: string;
  amount: number;
  currency: Currency;
  fx_rate: number;
  basis: RuleBasis;
  /** Dias depois da aceitação da proposta em que se espera pagar o custo. */
  due_days: number;
  is_active: boolean;
}

/** Sugestões de regras para as taxas habituais (o valor é sempre indicado pela equipa). */
export const RULE_SUGGESTIONS: { key: string; category: string; basis: RuleBasis; due_days: number }[] = [
  { key: "medical", category: "Exames médicos", basis: "visa", due_days: 30 },
  { key: "emirates_id", category: "Vistos e Emirates ID", basis: "visa", due_days: 45 },
  { key: "residence_visa", category: "Vistos e Emirates ID", basis: "visa", due_days: 30 },
  { key: "license", category: "Licença e zona franca", basis: "process", due_days: 7 },
  { key: "partner", category: "Parceiro", basis: "process", due_days: 7 },
];

export interface PaymentLite {
  process_id: string;
  amount_aed: number;
  amount_paid_aed: number;
  status: "pending" | "partial" | "paid";
  due_on: string | null;
  paid_on: string | null;
}

/** Venda = proposta aceite, com o valor do plano escolhido. */
export interface SaleLite {
  process_id: string;
  reference: string;
  accepted_on: string;
  price_aed: number;
}

export type PeriodKind = "month" | "quarter" | "year";

export interface Period {
  kind: PeriodKind;
  /** Primeiro dia (AAAA-MM-DD). */
  from: string;
  /** Último dia (AAAA-MM-DD). */
  to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Período (mês, trimestre ou ano) que contém o dia indicado. */
export function periodFor(kind: PeriodKind, day: string): Period {
  const [y, m] = day.split("-").map(Number);
  if (kind === "month") return { kind, from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)) };
  if (kind === "quarter") {
    const first = Math.floor((m - 1) / 3) * 3 + 1;
    return { kind, from: iso(y, first, 1), to: iso(y, first + 2, lastDay(y, first + 2)) };
  }
  return { kind, from: iso(y, 1, 1), to: iso(y, 12, 31) };
}

/** Período anterior (-1) ou seguinte (+1). */
export function shiftPeriod(period: Period, step: -1 | 1): Period {
  const [y, m] = period.from.split("-").map(Number);
  const months = period.kind === "month" ? 1 : period.kind === "quarter" ? 3 : 12;
  const total = y * 12 + (m - 1) + step * months;
  return periodFor(period.kind, iso(Math.floor(total / 12), (total % 12) + 1, 1));
}

export const inPeriod = (day: string | null | undefined, p: Period) => !!day && day.slice(0, 10) >= p.from && day.slice(0, 10) <= p.to;

/** Meses (AAAA-MM) do período, por ordem. */
export function monthsOf(p: Period): string[] {
  const out: string[] = [];
  let [y, m] = p.from.split("-").map(Number);
  while (iso(y, m, 1) <= p.to) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
const sum = (values: number[]) => round(values.reduce((a, b) => a + (Number(b) || 0), 0));
const isReal = (e: Pick<ExpenseRow, "status">) => e.status !== "estimated";

/** Valor em AED de um valor numa moeda, com a taxa (AED por 1 unidade). */
export const toAed = (amount: number, currency: Currency, fxRate: number) => round(currency === "AED" ? amount : amount * fxRate);

export interface FinanceSummary {
  sales: number;
  salesCount: number;
  invoiced: number;
  received: number;
  outstanding: number;
  costsReal: number;
  costsPaid: number;
  costsEstimated: number;
  resultReal: number;
  resultForecast: number;
  months: { month: string; received: number; costsReal: number; costsEstimated: number }[];
  byCategory: { category_id: string; real: number; estimated: number }[];
}

/**
 * Totais do período.
 * - Vendas: propostas aceites no período. Faturado: pagamentos com vencimento no período.
 * - Recebido: pagamentos com data de pagamento no período. Por receber: tudo o que falta receber (hoje).
 * - Custos pela data do custo: reais (confirmados e pagos) e previstos.
 * - Resultado real = recebido − custos reais. Resultado previsto = vendas − custos reais − previstos.
 */
export function summarize(input: { expenses: ExpenseRow[]; payments: PaymentLite[]; sales: SaleLite[]; period: Period }): FinanceSummary {
  const { expenses, payments, sales, period } = input;
  const costs = expenses.filter((e) => inPeriod(e.expense_on, period));
  const sold = sales.filter((s) => inPeriod(s.accepted_on, period));
  const received = sum(payments.filter((p) => inPeriod(p.paid_on, period)).map((p) => p.amount_paid_aed));
  const costsReal = sum(costs.filter(isReal).map((e) => e.amount_aed));
  const costsEstimated = sum(costs.filter((e) => !isReal(e)).map((e) => e.amount_aed));
  const salesTotal = sum(sold.map((s) => s.price_aed));

  const months = monthsOf(period).map((month) => ({
    month,
    received: sum(payments.filter((p) => p.paid_on?.startsWith(month)).map((p) => p.amount_paid_aed)),
    costsReal: sum(costs.filter((e) => isReal(e) && e.expense_on.startsWith(month)).map((e) => e.amount_aed)),
    costsEstimated: sum(costs.filter((e) => !isReal(e) && e.expense_on.startsWith(month)).map((e) => e.amount_aed)),
  }));

  const byCat = new Map<string, { real: number; estimated: number }>();
  for (const e of costs) {
    const row = byCat.get(e.category_id) ?? { real: 0, estimated: 0 };
    if (isReal(e)) row.real = round(row.real + e.amount_aed);
    else row.estimated = round(row.estimated + e.amount_aed);
    byCat.set(e.category_id, row);
  }

  return {
    sales: salesTotal,
    salesCount: sold.length,
    invoiced: sum(payments.filter((p) => inPeriod(p.due_on, period)).map((p) => p.amount_aed)),
    received,
    outstanding: sum(payments.filter((p) => p.status !== "paid").map((p) => p.amount_aed - p.amount_paid_aed)),
    costsReal,
    costsPaid: sum(costs.filter((e) => e.status === "paid").map((e) => e.amount_aed)),
    costsEstimated,
    resultReal: round(received - costsReal),
    resultForecast: round(salesTotal - costsReal - costsEstimated),
    months,
    byCategory: [...byCat.entries()]
      .map(([category_id, v]) => ({ category_id, ...v }))
      .sort((a, b) => b.real + b.estimated - (a.real + a.estimated)),
  };
}

export interface ProcessMargin {
  costsReal: number;
  costsEstimated: number;
  /** Venda − custos reais (null sem valor de venda). */
  marginReal: number | null;
  /** Venda − custos reais − previstos (null sem valor de venda). */
  marginForecast: number | null;
}

export function processMargin(salePrice: number | null | undefined, expenses: Pick<ExpenseRow, "status" | "amount_aed">[]): ProcessMargin {
  const costsReal = sum(expenses.filter(isReal).map((e) => e.amount_aed));
  const costsEstimated = sum(expenses.filter((e) => !isReal(e)).map((e) => e.amount_aed));
  const sale = salePrice === null || salePrice === undefined ? null : Number(salePrice);
  return {
    costsReal,
    costsEstimated,
    marginReal: sale === null ? null : round(sale - costsReal),
    marginForecast: sale === null ? null : round(sale - costsReal - costsEstimated),
  };
}

/** Preço do plano escolhido numa proposta aceite. */
export function acceptedPrice(plans: { name: string; price_aed: number }[], chosen: string | null): number {
  return Number(plans.find((p) => p.name === chosen)?.price_aed ?? 0);
}

/** Caminho do comprovativo no Storage: {org}/financeiro/custos/{id}/{ficheiro}. */
export function expenseReceiptPath(orgId: string, expenseId: string, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) : "";
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^[-]+|[-]+$/g, "")
    .slice(0, 60) || "comprovativo";
  return `${orgId}/financeiro/custos/${expenseId}/${ext ? `${base}.${ext}` : base}`;
}

/** CSV para Excel (separador ";", com BOM para os acentos abrirem bem). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
}

export function downloadCsv(fileName: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DAY = 86_400_000;
/** Dias entre duas datas AAAA-MM-DD (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY);

export interface UpcomingExpense {
  expense: ExpenseRow;
  /** Dias até à data do custo (negativo = em atraso). */
  days: number;
}

/** Custos por pagar com data até daqui a `horizon` dias (inclui os em atraso), do mais antigo ao mais recente. */
export function upcomingExpenses(expenses: ExpenseRow[], today: string, horizon = 14): UpcomingExpense[] {
  return expenses
    .filter((e) => e.status !== "paid")
    .map((expense) => ({ expense, days: daysBetween(today, expense.expense_on) }))
    .filter((u) => u.days <= horizon)
    .sort((a, b) => a.days - b.days || a.expense.description.localeCompare(b.expense.description));
}

/** Mesmo período, um ano antes. */
export function samePeriodLastYear(period: Period): Period {
  const [y, m] = period.from.split("-").map(Number);
  return periodFor(period.kind, iso(y - 1, m, 1));
}

export const COMPARE_METRICS = ["sales", "received", "costsReal", "costsEstimated", "resultReal", "resultForecast"] as const;
export type CompareMetric = (typeof COMPARE_METRICS)[number];

/** Variação em percentagem (null quando o valor de referência é zero). */
export function change(current: number, reference: number): number | null {
  if (!reference) return null;
  return Math.round(((current - reference) / Math.abs(reference)) * 1000) / 10;
}
