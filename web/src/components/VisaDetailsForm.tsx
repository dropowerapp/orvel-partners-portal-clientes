// Formulário dos dados para o visto de uma pessoa (usado pelo cliente e pela equipa).
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import type { Relationship } from "../lib/team";
import { MARITAL_STATUSES, parseSalary, type VisaDetailsRow, type VisaDetailsValues, visaDefaults } from "../lib/visa";
import { Alert, Button, SelectField, TextField } from "./ui";

export interface VisaSave {
  father_name: string;
  mother_name: string;
  marital_status: string;
  religion: string;
  monthly_salary_aed: number | null;
}

export function VisaDetailsForm({
  relationship,
  row,
  readOnly = false,
  submitLabel,
  onSave,
  onCancel,
}: {
  relationship: Relationship;
  row: VisaDetailsRow | undefined;
  readOnly?: boolean;
  submitLabel?: string;
  onSave: (values: VisaSave) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const holder = relationship === "holder";
  const { register, handleSubmit, formState } = useForm<VisaDetailsValues>({ defaultValues: visaDefaults(row) });
  const required = (v: string) => v.trim() !== "" || t("validation.required");

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={handleSubmit(async (v) => {
        setError(null);
        const salary = holder ? parseSalary(v.monthly_salary_aed) : null;
        setBusy(true);
        try {
          await onSave({
            father_name: v.father_name.trim(),
            mother_name: v.mother_name.trim(),
            marital_status: v.marital_status,
            religion: v.religion.trim(),
            monthly_salary_aed: salary,
          });
        } catch (e) {
          setError(e instanceof Error && e.message ? e.message : t("errors.generic"));
        } finally {
          setBusy(false);
        }
      })}
    >
      {error && <Alert>{error}</Alert>}
      <fieldset disabled={readOnly} className="grid gap-3 sm:grid-cols-2">
        <TextField label={t("visa.father_name")} autoComplete="off" maxLength={200} error={formState.errors.father_name?.message}
          {...register("father_name", { validate: required })} />
        <TextField label={t("visa.mother_name")} autoComplete="off" maxLength={200} error={formState.errors.mother_name?.message}
          {...register("mother_name", { validate: required })} />
        <SelectField
          label={t("visa.marital_status")}
          options={[{ value: "", label: t("visa.choose") }, ...MARITAL_STATUSES.map((m) => ({ value: m, label: t(`visa.marital.${m}`) }))]}
          error={formState.errors.marital_status?.message}
          {...register("marital_status", { validate: required })}
        />
        <TextField label={t("visa.religion")} autoComplete="off" maxLength={80} error={formState.errors.religion?.message}
          {...register("religion", { validate: required })} />
        {holder && (
          <TextField
            label={t("visa.salary")}
            inputMode="decimal"
            autoComplete="off"
            hint={t("visa.salary_hint")}
            error={formState.errors.monthly_salary_aed?.message}
            {...register("monthly_salary_aed", { validate: (v) => parseSalary(v) !== null || t("visa.salary_invalid") })}
          />
        )}
      </fieldset>
      {!readOnly && (
        <div className="flex gap-2">
          <Button type="submit" busy={busy}>
            {submitLabel ?? t("actions.save")}
          </Button>
          {onCancel && (
            <Button type="button" variant="link" onClick={onCancel}>
              {t("actions.cancel")}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
