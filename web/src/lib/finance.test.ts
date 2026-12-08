import { describe, expect, it } from "vitest";
import {
  acceptedPrice,
  change,
  daysBetween,
  samePeriodLastYear,
  upcomingExpenses,
  type ExpenseRow,
  expenseReceiptPath,
  monthsOf,
  type PaymentLite,
  periodFor,
  processMargin,
  shiftPeriod,
  summarize,
  toAed,
  toCsv,
} from "./finance";

function expense(over: Partial<ExpenseRow>): ExpenseRow {
  return {
    id: "e",
    process_id: null,
    category_id: "cat-a",
    description: "",
    supplier: null,
    status: "confirmed",
    currency: "AED",
    amount: 0,
    estimated_amount: null,
    fx_rate: 1,
    amount_aed: 0,
    estimated_amount_aed: null,
    expense_on: "2026-12-05",
    paid_on: null,
    receipt_path: null,
    receipt_name: null,
    recurring: false,
    recurring_parent_id: null,
    rule_id: null,
    notes: null,
    ...over,
  };
}

const pay = (over: Partial<PaymentLite>): PaymentLite => ({
  process_id: "p1",
  amount_aed: 0,
  amount_paid_aed: 0,
  status: "pending",
  due_on: null,
  paid_on: null,
  ...over,
});

describe("períodos", () => {
  it("mês, trimestre e ano que contêm o dia", () => {
    expect(periodFor("month", "2026-02-14")).toEqual({ kind: "month", from: "2026-02-01", to: "2026-02-28" });
    expect(periodFor("quarter", "2026-11-30")).toEqual({ kind: "quarter", from: "2026-10-01", to: "2026-12-31" });
    expect(periodFor("year", "2026-06-01")).toEqual({ kind: "year", from: "2026-01-01", to: "2026-12-31" });
  });
  it("anterior e seguinte, a mudar de ano", () => {
    expect(shiftPeriod(periodFor("month", "2026-12-07"), 1).from).toBe("2027-01-01");
    expect(shiftPeriod(periodFor("month", "2026-01-07"), -1).from).toBe("2025-12-01");
    expect(shiftPeriod(periodFor("quarter", "2026-01-07"), -1)).toEqual({ kind: "quarter", from: "2025-10-01", to: "2025-12-31" });
  });
  it("meses de um trimestre", () => {
    expect(monthsOf(periodFor("quarter", "2026-12-07"))).toEqual(["2026-10", "2026-11", "2026-12"]);
  });
});

describe("totais do dashboard", () => {
  const period = periodFor("month", "2026-12-07");
  const result = summarize({
    period,
    sales: [
      { process_id: "p1", reference: "ORV-1", accepted_on: "2026-12-02", price_aed: 30000 },
      { process_id: "p2", reference: "ORV-2", accepted_on: "2026-11-30", price_aed: 20000 },
    ],
    payments: [
      pay({ amount_aed: 30000, amount_paid_aed: 10000, status: "partial", due_on: "2026-12-10", paid_on: "2026-12-03" }),
      pay({ amount_aed: 5000, amount_paid_aed: 5000, status: "paid", due_on: "2026-11-01", paid_on: "2026-11-02" }),
    ],
    expenses: [
      expense({ status: "paid", amount_aed: 2000, paid_on: "2026-12-04", category_id: "cat-a" }),
      expense({ status: "confirmed", amount_aed: 500, category_id: "cat-b" }),
      expense({ status: "estimated", amount_aed: 1500, category_id: "cat-a" }),
      expense({ status: "paid", amount_aed: 9999, expense_on: "2026-11-15", paid_on: "2026-11-15" }),
    ],
  });
  it("vendas, faturado, recebido e por receber", () => {
    expect([result.sales, result.salesCount, result.invoiced, result.received, result.outstanding]).toEqual([30000, 1, 30000, 10000, 20000]);
  });
  it("custos reais e previstos só do período", () => {
    expect([result.costsReal, result.costsPaid, result.costsEstimated]).toEqual([2500, 2000, 1500]);
  });
  it("resultado real e previsto", () => {
    expect(result.resultReal).toBe(7500);
    expect(result.resultForecast).toBe(26000);
  });
  it("por categoria, da maior para a menor", () => {
    expect(result.byCategory).toEqual([
      { category_id: "cat-a", real: 2000, estimated: 1500 },
      { category_id: "cat-b", real: 500, estimated: 0 },
    ]);
  });
});

describe("margem do processo", () => {
  it("real e prevista", () => {
    expect(processMargin(30000, [
      { status: "paid", amount_aed: 2000 },
      { status: "estimated", amount_aed: 1500 },
    ])).toEqual({ costsReal: 2000, costsEstimated: 1500, marginReal: 28000, marginForecast: 26500 });
  });
  it("sem valor de venda não calcula margem", () => {
    expect(processMargin(null, []).marginReal).toBeNull();
  });
});

describe("utilitários", () => {
  it("converte EUR para AED com a taxa", () => {
    expect(toAed(100, "EUR", 4.1)).toBe(410);
    expect(toAed(100, "AED", 4.1)).toBe(100);
  });
  it("preço do plano aceite", () => {
    expect(acceptedPrice([{ name: "A", price_aed: 10 }, { name: "B", price_aed: 20 }], "B")).toBe(20);
    expect(acceptedPrice([], null)).toBe(0);
  });
  it("caminho do comprovativo sem acentos nem pastas", () => {
    expect(expenseReceiptPath("org", "exp", "Fatura Clínica Março.PDF")).toBe("org/financeiro/custos/exp/Fatura-Clinica-Marco.pdf");
    expect(expenseReceiptPath("org", "exp", "../../x")).toBe("org/financeiro/custos/exp/comprovativo.x");
  });
  it("CSV com ; e aspas quando é preciso", () => {
    expect(toCsv([["Nome", "Valor"], ['Exames; "A"', 1500.5]])).toBe('﻿Nome;Valor\r\n"Exames; ""A""";1500,5');
  });
});

describe("custos a pagar em breve", () => {
  const list = [
    expense({ id: "atraso", status: "confirmed", expense_on: "2026-12-01" }),
    expense({ id: "breve", status: "estimated", expense_on: "2026-12-15" }),
    expense({ id: "longe", status: "estimated", expense_on: "2027-01-30" }),
    expense({ id: "pago", status: "paid", expense_on: "2026-12-09", paid_on: "2026-12-09" }),
  ];
  it("inclui os em atraso e os próximos 14 dias, sem os pagos", () => {
    const out = upcomingExpenses(list, "2026-12-08");
    expect(out.map((u) => [u.expense.id, u.days])).toEqual([["atraso", -7], ["breve", 7]]);
  });
  it("conta os dias entre datas", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-03-01", "2026-02-28")).toBe(-1);
  });
});

describe("comparação de períodos", () => {
  it("mesmo período do ano anterior", () => {
    expect(samePeriodLastYear(periodFor("month", "2026-02-10"))).toEqual({ kind: "month", from: "2025-02-01", to: "2025-02-28" });
    expect(samePeriodLastYear(periodFor("quarter", "2026-11-01")).from).toBe("2025-10-01");
  });
  it("variação em percentagem, sem dividir por zero", () => {
    expect(change(150, 100)).toBe(50);
    expect(change(50, -100)).toBe(150);
    expect(change(10, 0)).toBeNull();
  });
});
