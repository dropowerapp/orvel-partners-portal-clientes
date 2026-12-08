// Ficha · Interno (só equipa; o cliente e o parceiro nunca veem): responsável, parceiro, preço de
// venda, entidade que emite a fatura, custos do processo (do Financeiro, previstos e reais), margem
// e notas internas.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { Alert, Button, Card, CheckboxField, DataList, SelectField, Spinner, TextAreaField, TextField } from "../../../components/ui";
import { errorKey } from "../../../lib/errors";
import { useOrg } from "../../../lib/OrgProvider";
import { supabase } from "../../../lib/supabase";
import { processMargin } from "../../../lib/finance";
import { useCategories, useExpenses, useFinanceSources } from "../../../lib/financeData";
import type { ExpenseRow } from "../../../lib/finance";
import { ExpenseForm, ExpenseList } from "../finance/ExpenseParts";
import { useFormat, useStaffNames } from "../../../lib/teamData";
import { useProcess } from "./ProcessLayout";

interface InternalRow {
  manager_user_id: string | null;
  partner_id: string | null;
  sale_price_aed: number | null;
  invoice_issuer: string | null;
  exclude_from_finance: boolean;
}

interface InternalValues {
  manager_user_id: string;
  partner_id: string;
  sale_price_aed: string;
  invoice_issuer: string;
  exclude_from_finance: boolean;
}

type Message = { tone: "success" | "error"; text: string } | null;

const toNumber = (value: string) => (value.trim() === "" ? null : Number(value));

export default function ProcessInternal() {
  const { t } = useTranslation();
  const { process } = useProcess();
  const internal = useQuery({
    queryKey: ["team-internal", process.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("process_internal")
        .select("manager_user_id, partner_id, sale_price_aed, invoice_issuer, exclude_from_finance")
        .eq("process_id", process.id)
        .maybeSingle();
      if (error) throw error;
      return data as InternalRow | null;
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info">{t("internal.private_notice")}</Alert>
      {internal.isPending && <Spinner />}
      {internal.isError && <Alert>{t("internal.load_error")}</Alert>}
      {internal.isSuccess && (
        <InternalForm key={JSON.stringify(internal.data)} data={internal.data} onSaved={() => void internal.refetch()} />
      )}
      {internal.isSuccess && (
        <ProcessExpensesCard salePrice={internal.data?.sale_price_aed ?? null} excluded={!!internal.data?.exclude_from_finance} />
      )}
      <NotesCard />
    </div>
  );
}

function InternalForm({ data, onSaved }: { data: InternalRow | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const org = useOrg();
  const staff = useStaffNames();
  const { process, closed } = useProcess();
  const [message, setMessage] = useState<Message>(null);

  const partners = useQuery({
    queryKey: ["team-partners", org.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("partners").select("id, name").eq("organization_id", org.id).order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string }[];
    },
  });

  const { register, handleSubmit, formState, reset } = useForm<InternalValues>({
    defaultValues: {
      manager_user_id: data?.manager_user_id ?? "",
      partner_id: data?.partner_id ?? "",
      sale_price_aed: data?.sale_price_aed === null || data?.sale_price_aed === undefined ? "" : String(data.sale_price_aed),
      invoice_issuer: data?.invoice_issuer ?? "",
      exclude_from_finance: !!data?.exclude_from_finance,
    },
  });

  const save = useMutation({
    mutationFn: async (v: InternalValues) => {
      const sale = toNumber(v.sale_price_aed);
      if (sale !== null && (Number.isNaN(sale) || sale < 0)) throw new Error("internal.errors.amount");
      // Os custos passaram para o Financeiro (expenses): os campos antigos ficam vazios.
      const row = {
        manager_user_id: v.manager_user_id || null,
        partner_id: v.partner_id || null,
        partner_cost_aed: null,
        sale_price_aed: sale,
        invoice_issuer: v.invoice_issuer.trim() || null,
        exclude_from_finance: v.exclude_from_finance,
        other_costs: [],
      };
      const { error } = data
        ? await supabase.from("process_internal").update(row).eq("process_id", process.id)
        : await supabase.from("process_internal").insert({ ...row, process_id: process.id, organization_id: org.id });
      if (error) throw error;
      return v;
    },
    onSuccess: (v) => {
      reset(v);
      setMessage({ tone: "success", text: t("internal.saved") });
      onSaved();
    },
    onError: (e) => setMessage({ tone: "error", text: e.message.startsWith("internal.errors.") ? t(e.message) : t(errorKey(e)) }),
  });

  const staffOptions = [
    { value: "", label: t("internal.none") },
    ...staff.list.map((m) => ({ value: m.user_id, label: m.display_name || t("internal.unnamed") })),
  ];
  const partnerOptions = [{ value: "", label: t("internal.none") }, ...(partners.data ?? []).map((p) => ({ value: p.id, label: p.name }))];

  return (
    <Card title={t("internal.title")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => {
          setMessage(null);
          save.mutate(v);
        })}
      >
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <fieldset disabled={closed} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label={t("internal.manager")} options={staffOptions} {...register("manager_user_id")} />
            <SelectField label={t("internal.partner")} options={partnerOptions} {...register("partner_id")} />
            <TextField
              label={t("internal.sale_price")}
              hint={t("internal.sale_price_hint")}
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              {...register("sale_price_aed")}
            />
            <TextField label={t("internal.invoice_issuer")} {...register("invoice_issuer")} />
          </div>
          <CheckboxField label={t("internal.exclude_from_finance")} hint={t("internal.exclude_from_finance_hint")} {...register("exclude_from_finance")} />
        </fieldset>
        {!closed && (
          <div>
            <Button type="submit" variant="secondary" busy={save.isPending} disabled={!formState.isDirty}>
              {t("actions.save")}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

/** Custos deste processo (Financeiro): previstos e reais, com a margem. */
function ProcessExpensesCard({ salePrice, excluded }: { salePrice: number | null; excluded: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { process, closed } = useProcess();
  const expenses = useExpenses(process.id);
  const categories = useCategories();
  const sources = useFinanceSources();
  const [editing, setEditing] = useState<ExpenseRow | "new" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  if (expenses.isPending || categories.isPending || sources.isPending) return <Spinner />;
  if (expenses.isError || categories.isError || sources.isError) return <Alert>{t("finance.load_error")}</Alert>;
  const accepted = sources.data.sales.some((x) => x.process_id === process.id);
  const sale = salePrice ?? sources.data.processes.find((p) => p.id === process.id)?.sale_price_aed ?? null;
  const margin = processMargin(sale, expenses.data);
  return (
    <Card
      title={t("internal.costs_title")}
      actions={!closed && editing === null && (
        <Button type="button" variant="secondary" onClick={() => { setMessage(null); setEditing("new"); }}>{t("finance.new")}</Button>
      )}
    >
      <div className="flex flex-col gap-4">
        {excluded && <Alert tone="info">{t("internal.excluded_notice")}</Alert>}
        {!excluded && !accepted && <Alert tone="info">{t("internal.pending_notice")}</Alert>}
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <DataList
          items={[
            { label: t("finance.sale"), value: format.aed(sale) },
            { label: t("finance.kpi.costs_real"), value: format.aed(margin.costsReal) },
            { label: t("finance.kpi.costs_estimated"), value: format.aed(margin.costsEstimated) },
            { label: t("finance.margin_real"), value: format.aed(margin.marginReal) },
            { label: t("finance.margin_forecast"), value: format.aed(margin.marginForecast) },
          ]}
        />
        {editing && (
          <ExpenseForm
            key={editing === "new" ? "new" : editing.id}
            expense={editing === "new" ? undefined : editing}
            processId={process.id}
            categories={categories.data}
            processes={sources.data.processes}
            onDone={(text) => {
              setEditing(null);
              if (text) setMessage({ tone: "success", text });
            }}
          />
        )}
        <ExpenseList
          expenses={expenses.data}
          categories={categories.data}
          processes={sources.data.processes}
          showProcess={false}
          readOnly={closed}
          onEdit={(e) => { setMessage(null); setEditing(e); }}
          onMessage={setMessage}
        />
      </div>
    </Card>
  );
}

interface NoteRow {
  id: string;
  author_id: string | null;
  body: string;
  created_at: string;
}

function NotesCard() {
  const { t } = useTranslation();
  const org = useOrg();
  const format = useFormat();
  const staff = useStaffNames();
  const { process } = useProcess();
  const [message, setMessage] = useState<Message>(null);
  const { register, handleSubmit, reset, formState } = useForm<{ body: string }>({ defaultValues: { body: "" } });

  const notes = useQuery({
    queryKey: ["team-notes", process.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("internal_notes")
        .select("id, author_id, body, created_at")
        .eq("process_id", process.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as NoteRow[];
    },
  });

  const add = useMutation({
    mutationFn: async ({ body }: { body: string }) => {
      const { error } = await supabase.from("internal_notes").insert({ organization_id: org.id, process_id: process.id, body: body.trim() });
      if (error) throw error;
    },
    onSuccess: async () => {
      reset({ body: "" });
      setMessage(null);
      await notes.refetch();
    },
    onError: (e) => setMessage({ tone: "error", text: t(errorKey(e)) }),
  });

  const remove = useMutation({
    mutationFn: async (note: NoteRow) => {
      const { error } = await supabase.from("internal_notes").delete().eq("id", note.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage({ tone: "success", text: t("internal.note_removed") });
      await notes.refetch();
    },
    onError: (e) => setMessage({ tone: "error", text: t(errorKey(e)) }),
  });

  return (
    <Card title={t("internal.notes_title")}>
      <div className="flex flex-col gap-4">
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <form noValidate className="flex flex-col gap-3" onSubmit={handleSubmit((v) => add.mutate(v))}>
          <TextAreaField
            label={t("internal.new_note")}
            error={formState.errors.body?.message}
            {...register("body", { validate: (v) => v.trim() !== "" || t("validation.required") })}
          />
          <div>
            <Button type="submit" variant="secondary" busy={add.isPending}>
              {t("internal.add_note")}
            </Button>
          </div>
        </form>
        {notes.isPending && <Spinner />}
        {notes.isSuccess && notes.data.length === 0 && <p className="text-sm text-muted">{t("internal.no_notes")}</p>}
        <ul className="divide-y divide-line">
          {(notes.data ?? []).map((note) => (
            <li key={note.id} className="py-3">
              <p className="text-sm whitespace-pre-line text-primary">{note.body}</p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  {[staff.nameOf(note.author_id) ?? t("internal.unnamed"), format.dateTime(note.created_at)].join(" · ")}
                </p>
                <ConfirmButton
                  variant="link"
                  label={t("actions.remove")}
                  confirmLabel={t("internal.note_remove_confirm")}
                  question={t("internal.note_remove_question")}
                  busy={remove.isPending && remove.variables?.id === note.id}
                  onConfirm={() => remove.mutate(note)}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
