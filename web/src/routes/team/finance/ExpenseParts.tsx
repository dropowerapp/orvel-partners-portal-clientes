// Partes partilhadas do Financeiro: formulário de custo, confirmação do valor real e lista de custos.
// Usadas no ecrã Financeiro → Custos e no separador Interno de cada processo.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { Alert, Badge, type BadgeTone, Button, Card, CheckboxField, SelectField, TextAreaField, TextField } from "../../../components/ui";
import { openDownload } from "../../../lib/download";
import { errorKey } from "../../../lib/errors";
import { type CategoryRow, type Currency, type ExpenseRow, type ExpenseStatus, expenseReceiptPath } from "../../../lib/finance";
import { type ProcessLabel, useInvalidateFinance } from "../../../lib/financeData";
import { useOrg } from "../../../lib/OrgProvider";
import { supabase } from "../../../lib/supabase";
import { todayIn } from "../../../lib/team";
import { useFormat } from "../../../lib/teamData";

export const STATUS_TONES: Record<ExpenseStatus, BadgeTone> = { estimated: "warning", confirmed: "info", paid: "success" };
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES = ["application/pdf", "image/jpeg", "image/png"];

async function uploadReceipt(orgId: string, expenseId: string, file: File) {
  if (!RECEIPT_TYPES.includes(file.type)) throw new Error("finance.errors.receipt_type");
  if (file.size > MAX_RECEIPT_BYTES) throw new Error("finance.errors.receipt_size");
  const path = expenseReceiptPath(orgId, expenseId, file.name);
  const upload = await supabase.storage.from("documents").upload(path, file, { contentType: file.type, upsert: true });
  if (upload.error) throw new Error("finance.errors.receipt_upload");
  const { error } = await supabase.from("expenses").update({ receipt_path: path, receipt_name: file.name }).eq("id", expenseId);
  if (error) throw error;
}

const messageOf = (t: (k: string) => string, e: Error) => (e.message.startsWith("finance.errors.") ? t(e.message) : t(errorKey(e)));

interface FormValues {
  scope: "company" | "process";
  process_id: string;
  category_id: string;
  description: string;
  supplier: string;
  status: ExpenseStatus;
  expense_on: string;
  paid_on: string;
  currency: Currency;
  amount: string;
  fx_rate: string;
  recurring: boolean;
  notes: string;
}

/** Novo custo ou edição. Com `processId`, o custo fica sempre ligado a esse processo. */
export function ExpenseForm({
  expense,
  processId,
  categories,
  processes,
  onDone,
}: {
  expense?: ExpenseRow;
  processId?: string;
  categories: CategoryRow[];
  processes: ProcessLabel[];
  onDone: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const org = useOrg();
  const invalidate = useInvalidateFinance();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const today = todayIn("Asia/Dubai");
  const fixed = !!processId;
  const { register, handleSubmit, watch } = useForm<FormValues>({
    defaultValues: {
      scope: (processId ?? expense?.process_id) ? "process" : "company",
      process_id: processId ?? expense?.process_id ?? "",
      category_id: expense?.category_id ?? categories.find((c) => c.is_active)?.id ?? "",
      description: expense?.description ?? "",
      supplier: expense?.supplier ?? "",
      status: expense?.status ?? (fixed ? "estimated" : "confirmed"),
      expense_on: expense?.expense_on ?? today,
      paid_on: expense?.paid_on ?? today,
      currency: expense?.currency ?? "AED",
      amount: expense ? String(expense.amount) : "",
      fx_rate: expense && expense.currency !== "AED" ? String(expense.fx_rate) : "",
      recurring: expense?.recurring ?? false,
      notes: expense?.notes ?? "",
    },
  });
  const v = watch();

  const save = useMutation({
    mutationFn: async (values: FormValues) => {
      const amount = Number(values.amount);
      if (values.amount.trim() === "" || Number.isNaN(amount) || amount < 0) throw new Error("finance.errors.amount");
      const fx = values.currency === "AED" ? 1 : Number(values.fx_rate);
      if (!(fx > 0)) throw new Error("finance.errors.fx_rate");
      if (!values.category_id) throw new Error("finance.errors.category");
      const process = fixed ? processId! : values.scope === "process" ? values.process_id : null;
      if (values.scope === "process" && !process) throw new Error("finance.errors.process");
      const id = expense?.id ?? crypto.randomUUID();
      const row = {
        process_id: process || null,
        category_id: values.category_id,
        description: values.description.trim(),
        supplier: values.supplier.trim() || null,
        status: values.status,
        currency: values.currency,
        amount,
        fx_rate: fx,
        estimated_amount: values.status === "estimated" ? amount : (expense?.estimated_amount ?? null),
        expense_on: values.expense_on || today,
        paid_on: values.status === "paid" ? values.paid_on || today : null,
        recurring: !process && !expense?.recurring_parent_id ? values.recurring : false,
        notes: values.notes.trim() || null,
      };
      const { error } = expense
        ? await supabase.from("expenses").update(row).eq("id", id)
        : await supabase.from("expenses").insert({ ...row, id, organization_id: org.id });
      if (error) throw error;
      if (file) await uploadReceipt(org.id, id, file);
    },
    onSuccess: async () => {
      await invalidate();
      onDone(expense ? t("finance.saved") : t("finance.created"));
    },
    onError: (e) => setError(messageOf(t, e as Error)),
  });

  const activeCategories = categories.filter((c) => c.is_active || c.id === expense?.category_id);
  return (
    <Card title={expense ? t("finance.edit_title") : t("finance.new_title")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((values) => {
          setError(null);
          save.mutate(values);
        })}
      >
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          {!fixed && (
            <SelectField
              label={t("finance.scope")}
              options={[
                { value: "company", label: t("finance.scope_company") },
                { value: "process", label: t("finance.scope_process") },
              ]}
              {...register("scope")}
            />
          )}
          {!fixed && v.scope === "process" && (
            <SelectField
              label={t("finance.client")}
              options={[{ value: "", label: t("finance.choose") }, ...processes.map((p) => ({
                value: p.id,
                label: [p.client_name, p.plan_name].filter(Boolean).join(" · "),
              }))]}
              {...register("process_id")}
            />
          )}
          <SelectField
            label={t("finance.category")}
            options={activeCategories.map((c) => ({ value: c.id, label: c.name }))}
            {...register("category_id")}
          />
          <SelectField
            label={t("finance.status")}
            options={(["estimated", "confirmed", "paid"] as const).map((s) => ({ value: s, label: t(`finance.statuses.${s}`) }))}
            {...register("status")}
          />
          <TextField label={t("finance.description")} className="sm:col-span-2" maxLength={300} {...register("description")} />
          <TextField label={t("finance.supplier")} maxLength={200} {...register("supplier")} />
          <TextField
            label={v.status === "estimated" ? t("finance.expected_on") : t("finance.expense_on")}
            type="date"
            {...register("expense_on")}
          />
          <SelectField
            label={t("finance.currency")}
            options={[{ value: "AED", label: "AED" }, { value: "EUR", label: "EUR" }]}
            {...register("currency")}
          />
          <TextField
            label={v.status === "estimated" ? t("finance.amount_estimated") : t("finance.amount")}
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            {...register("amount")}
          />
          {v.currency === "EUR" && (
            <TextField
              label={t("finance.fx_rate")}
              hint={t("finance.fx_rate_hint")}
              type="number"
              min={0}
              step="0.0001"
              inputMode="decimal"
              {...register("fx_rate")}
            />
          )}
          {v.status === "paid" && <TextField label={t("finance.paid_on")} type="date" {...register("paid_on")} />}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="expense-receipt" className="text-sm font-semibold text-primary">
              {expense?.receipt_path ? t("finance.replace_receipt") : t("finance.receipt")}
            </label>
            <input
              id="expense-receipt"
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-2 file:font-semibold file:text-primary"
            />
            <p className="text-sm text-muted">{t("finance.receipt_hint")}</p>
          </div>
          <TextAreaField label={t("finance.notes")} className="sm:col-span-2" maxLength={1000} {...register("notes")} />
          {!fixed && v.scope === "company" && !expense?.recurring_parent_id && (
            <CheckboxField className="sm:col-span-2" label={t("finance.recurring")} hint={t("finance.recurring_hint")} {...register("recurring")} />
          )}
        </div>
        <div className="flex gap-2">
          <Button type="submit" busy={save.isPending}>{t("actions.save")}</Button>
          <Button type="button" variant="link" onClick={() => onDone(null)}>{t("actions.cancel")}</Button>
        </div>
      </form>
    </Card>
  );
}

/** Passa um custo previsto (ou confirmado) para o valor real, e opcionalmente para pago. */
function SettleForm({ expense, mode, onDone }: { expense: ExpenseRow; mode: "confirm" | "pay"; onDone: (message: string | null) => void }) {
  const { t } = useTranslation();
  const org = useOrg();
  const invalidate = useInvalidateFinance();
  const today = todayIn("Asia/Dubai");
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const { register, handleSubmit, watch } = useForm({
    defaultValues: { amount: String(expense.amount), paid: mode === "pay", paid_on: today },
  });
  const paid = watch("paid");
  const save = useMutation({
    mutationFn: async (values: { amount: string; paid: boolean; paid_on: string }) => {
      const amount = Number(values.amount);
      if (values.amount.trim() === "" || Number.isNaN(amount) || amount < 0) throw new Error("finance.errors.amount");
      const { error } = await supabase.from("expenses").update({
        amount,
        estimated_amount: expense.estimated_amount ?? (expense.status === "estimated" ? expense.amount : null),
        status: values.paid ? "paid" : "confirmed",
        paid_on: values.paid ? values.paid_on || today : null,
      }).eq("id", expense.id);
      if (error) throw error;
      if (file) await uploadReceipt(org.id, expense.id, file);
    },
    onSuccess: async () => {
      await invalidate();
      onDone(t("finance.saved"));
    },
    onError: (e) => setError(messageOf(t, e as Error)),
  });
  return (
    <form
      noValidate
      className="mt-3 flex flex-col gap-3 rounded-md border border-line bg-background p-3"
      onSubmit={handleSubmit((values) => {
        setError(null);
        save.mutate(values);
      })}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <TextField
          label={t("finance.amount_real", { currency: expense.currency })}
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          {...register("amount")}
        />
        <CheckboxField className="sm:pb-3" label={t("finance.mark_paid")} {...register("paid")} />
        {paid && <TextField label={t("finance.paid_on")} type="date" {...register("paid_on")} />}
      </div>
      <label htmlFor={`settle-receipt-${expense.id}`} className="-mb-2 text-sm font-semibold text-primary">{t("finance.receipt")}</label>
      <input
        id={`settle-receipt-${expense.id}`}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-2 file:font-semibold file:text-primary"
      />
      <div className="flex gap-2">
        <Button type="submit" busy={save.isPending}>{t("finance.save_real")}</Button>
        <Button type="button" variant="link" onClick={() => onDone(null)}>{t("actions.cancel")}</Button>
      </div>
    </form>
  );
}

/** Lista de custos com ações (editar, confirmar valor real, marcar como pago, comprovativo, apagar). */
export function ExpenseList({
  expenses,
  categories,
  processes,
  showProcess,
  readOnly = false,
  dueLabel,
  onEdit,
  onMessage,
}: {
  expenses: ExpenseRow[];
  categories: CategoryRow[];
  processes: ProcessLabel[];
  showProcess: boolean;
  readOnly?: boolean;
  /** Texto do prazo (ex.: «em atraso há 3 dias»), mostrado junto à descrição. */
  dueLabel?: (expense: ExpenseRow) => string;
  onEdit: (expense: ExpenseRow) => void;
  onMessage: (message: { tone: "success" | "error"; text: string }) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const invalidate = useInvalidateFinance();
  const [settling, setSettling] = useState<{ id: string; mode: "confirm" | "pay" } | null>(null);
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name ?? "—";
  const processName = (id: string | null) => (id ? processes.find((p) => p.id === id)?.client_name ?? "—" : t("finance.scope_company"));
  const remove = useMutation({
    mutationFn: async (expense: ExpenseRow) => {
      const { error } = await supabase.from("expenses").delete().eq("id", expense.id);
      if (error) throw error;
      if (expense.receipt_path) await supabase.storage.from("documents").remove([expense.receipt_path]);
    },
    onSuccess: async () => {
      await invalidate();
      onMessage({ tone: "success", text: t("finance.removed") });
    },
    onError: (e) => onMessage({ tone: "error", text: t(errorKey(e)) }),
  });

  if (expenses.length === 0) return <p className="text-sm text-muted">{t("finance.empty")}</p>;
  return (
    <ul className="divide-y divide-line">
      {expenses.map((e) => (
        <li key={e.id} className="py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-primary">
                {e.description || categoryName(e.category_id)}
                {e.recurring && <span className="ml-2 text-xs font-normal text-muted">{t("finance.monthly")}</span>}
                {dueLabel && <span className="ml-2 text-xs font-semibold text-amber-800">{dueLabel(e)}</span>}
              </p>
              <p className="text-sm text-muted">
                {[
                  format.date(e.expense_on),
                  categoryName(e.category_id),
                  showProcess ? processName(e.process_id) : null,
                  e.supplier,
                ].filter(Boolean).join(" · ")}
              </p>
              {e.status !== "estimated" && e.estimated_amount_aed !== null && e.estimated_amount_aed !== e.amount_aed && (
                <p className="text-sm text-muted">
                  {t("finance.vs_estimate", {
                    estimate: format.aed(e.estimated_amount_aed),
                    diff: format.aed(e.amount_aed - e.estimated_amount_aed),
                  })}
                </p>
              )}
            </div>
            <div className="flex flex-col items-end gap-1">
              <p className="font-semibold text-primary">{format.aed(e.amount_aed)}</p>
              {e.currency !== "AED" && (
                <p className="text-xs text-muted">{`${e.amount.toLocaleString("pt-PT", { minimumFractionDigits: 2 })} ${e.currency} × ${e.fx_rate.toLocaleString("pt-PT", { maximumFractionDigits: 6 })}`}</p>
              )}
              <Badge tone={STATUS_TONES[e.status]}>
                {e.status === "paid" && e.paid_on ? t("finance.paid_at", { date: format.date(e.paid_on) }) : t(`finance.statuses.${e.status}`)}
              </Badge>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {e.receipt_path && (
              <Button
                type="button"
                variant="link"
                onClick={async () => {
                  const code = await openDownload("expense", e.id);
                  if (code) onMessage({ tone: "error", text: t(`errors.${code}`) });
                }}
              >
                {t("finance.open_receipt")}
              </Button>
            )}
            {!readOnly && (
              <>
                {e.status === "estimated" && (
                  <Button type="button" variant="secondary" onClick={() => setSettling({ id: e.id, mode: "confirm" })}>
                    {t("finance.confirm_real")}
                  </Button>
                )}
                {e.status === "confirmed" && (
                  <Button type="button" variant="secondary" onClick={() => setSettling({ id: e.id, mode: "pay" })}>
                    {t("finance.mark_paid")}
                  </Button>
                )}
                <Button type="button" variant="link" onClick={() => onEdit(e)}>{t("actions.edit")}</Button>
                <ConfirmButton
                  variant="link"
                  label={t("actions.remove")}
                  question={t("finance.remove_question")}
                  confirmLabel={t("finance.remove_confirm")}
                  busy={remove.isPending && remove.variables?.id === e.id}
                  onConfirm={() => remove.mutate(e)}
                />
              </>
            )}
          </div>
          {settling?.id === e.id && (
            <SettleForm
              expense={e}
              mode={settling.mode}
              onDone={(message) => {
                setSettling(null);
                if (message) onMessage({ tone: "success", text: message });
              }}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
