// Dados para a emissão do visto (tabela person_visa_details): nome dos pais, estado civil e religião
// de cada pessoa; salário mensal pago pela empresa dos Emirados (AED), só do titular.
import { MARITAL_STATUSES, type MaritalStatus } from "./client";
import type { Relationship } from "./team";

export interface VisaDetailsRow {
  person_id: string;
  father_name: string | null;
  mother_name: string | null;
  marital_status: MaritalStatus | null;
  religion: string | null;
  monthly_salary_aed: number | null;
}

export interface VisaDetailsValues {
  father_name: string;
  mother_name: string;
  marital_status: MaritalStatus | "";
  religion: string;
  monthly_salary_aed: string;
}

export const VISA_DETAILS_COLUMNS = "person_id, father_name, mother_name, marital_status, religion, monthly_salary_aed";

export function normalizeVisaRow(row: Record<string, unknown>): VisaDetailsRow {
  const salary = row.monthly_salary_aed;
  return { ...(row as unknown as VisaDetailsRow), monthly_salary_aed: salary === null || salary === undefined ? null : Number(salary) };
}

/** Todos os campos preenchidos (o salário só conta no titular). */
export function visaComplete(row: VisaDetailsRow | undefined, relationship: Relationship): boolean {
  if (!row) return false;
  const filled = [row.father_name, row.mother_name, row.marital_status, row.religion].every((v) => !!v && String(v).trim() !== "");
  return filled && (relationship !== "holder" || (row.monthly_salary_aed !== null && row.monthly_salary_aed > 0));
}

/** "25 000,50" ou "25000.5" → 25000.5; vazio ou inválido → null. */
export function parseSalary(input: string): number | null {
  const clean = input.replace(/[\s ]/g, "");
  if (!clean) return null;
  // Com vírgula e ponto, o último é o separador decimal; só com vírgula, é decimal.
  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  let normalized = clean;
  if (lastComma >= 0 && lastDot >= 0) {
    normalized = lastComma > lastDot ? clean.replace(/\./g, "").replace(",", ".") : clean.replace(/,/g, "");
  } else if (lastComma >= 0) {
    normalized = clean.replace(",", ".");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  return value > 0 ? value : null;
}

export function visaDefaults(row: VisaDetailsRow | undefined): VisaDetailsValues {
  return {
    father_name: row?.father_name ?? "",
    mother_name: row?.mother_name ?? "",
    marital_status: row?.marital_status ?? "",
    religion: row?.religion ?? "",
    monthly_salary_aed: row?.monthly_salary_aed ? String(row.monthly_salary_aed).replace(".", ",") : "",
  };
}

export { MARITAL_STATUSES };
