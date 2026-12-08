import { describe, expect, it } from "vitest";
import { needsVisaDetails, pendingForClient } from "./client";
import { parseSalary, visaComplete, type VisaDetailsRow } from "./visa";

const row: VisaDetailsRow = {
  person_id: "p1", father_name: "José", mother_name: "Maria", marital_status: "married", religion: "Católica", monthly_salary_aed: 25000,
};

describe("dados para o visto", () => {
  it("lê o salário com vírgula, ponto ou espaços", () => {
    expect(parseSalary("25000")).toBe(25000);
    expect(parseSalary("25 000,50")).toBe(25000.5);
    expect(parseSalary("25.000,50")).toBe(25000.5);
    expect(parseSalary("25,000.50")).toBe(25000.5);
    expect(parseSalary("")).toBeNull();
    expect(parseSalary("0")).toBeNull();
    expect(parseSalary("abc")).toBeNull();
    expect(parseSalary("10,123")).toBeNull();
  });

  it("completo: 4 campos em cada pessoa e salário no titular", () => {
    expect(visaComplete(row, "holder")).toBe(true);
    expect(visaComplete({ ...row, monthly_salary_aed: null }, "holder")).toBe(false);
    expect(visaComplete({ ...row, monthly_salary_aed: null }, "spouse")).toBe(true);
    expect(visaComplete({ ...row, religion: " " }, "child")).toBe(false);
    expect(visaComplete(undefined, "spouse")).toBe(false);
  });

  it("obrigatório só depois do primeiro pagamento, com processo aberto", () => {
    const base = { proposal_accepted: true, payment_received: true, visa_details_missing: true, completed_at: null, cancelled_at: null };
    expect(needsVisaDetails(base)).toBe(true);
    expect(needsVisaDetails({ ...base, payment_received: false })).toBe(false);
    expect(needsVisaDetails({ ...base, visa_details_missing: false })).toBe(false);
    expect(needsVisaDetails({ ...base, cancelled_at: "2026-12-08" })).toBe(false);
    expect(needsVisaDetails(undefined)).toBe(false);
  });

  it("aparece nos pendentes do cliente", () => {
    const process = { status: "in_progress" as const, company_name_options: ["A", "B", "C"], completed_at: null, cancelled_at: null };
    const input = { proposals: [], payments: [], requests: [], today: "2026-12-08" };
    expect(pendingForClient({ ...input, process: { ...process, payment_received: true, visa_details_missing: true } }).map((i) => i.kind))
      .toContain("visa_details");
    expect(pendingForClient({ ...input, process: { ...process, payment_received: false, visa_details_missing: true } })).toEqual([]);
  });
});
