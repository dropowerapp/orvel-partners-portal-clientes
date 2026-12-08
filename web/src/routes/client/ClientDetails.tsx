// Os meus dados: dados pessoais e de contacto, pessoas do processo (dependentes), os 3 nomes
// pretendidos para a empresa, por ordem de preferência (obrigatórios depois de aceitar a proposta), e
// os dados para o visto de cada pessoa (obrigatórios depois do primeiro pagamento). As escritas passam
// pelas funções do cliente (update_my_details, save_person, delete_person, set_company_names,
// save_visa_details), que validam e registam a atividade.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ConfirmButton } from "../../components/ConfirmButton";
import { Alert, Badge, Button, Card, PageTitle, SelectField, Spinner, TextField } from "../../components/ui";
import { useAuth } from "../../lib/AuthProvider";
import { VisaDetailsForm, type VisaSave } from "../../components/VisaDetailsForm";
import { type ClientPortalProcess, type ClientProcess, COMPANY_NAMES_REQUIRED, needsCompanyNames, needsVisaDetails } from "../../lib/client";
import { useClientProcesses } from "../../lib/clientData";
import { errorKey } from "../../lib/errors";
import { useOrg } from "../../lib/OrgProvider";
import { supabase } from "../../lib/supabase";
import type { Relationship } from "../../lib/team";
import { useFormat } from "../../lib/teamData";
import { normalizeVisaRow, VISA_DETAILS_COLUMNS, visaComplete, type VisaDetailsRow } from "../../lib/visa";
import { CLIENT_PATHS } from "./ClientLayout";

type Message = { tone: "success" | "error"; text: string } | null;

export default function ClientDetails() {
  const { t } = useTranslation();
  const { current } = useClientProcesses();
  const closed = !!current && (!!current.completed_at || !!current.cancelled_at);
  const namesFirst = !!current && needsCompanyNames(current);
  const visaFirst = !!current && !namesFirst && needsVisaDetails(current);
  const showVisa = !!current && current.proposal_accepted && current.payment_received;
  return (
    <>
      <PageTitle eyebrow={t("auth_layout.eyebrow_client")} title={t("client_details.title")}>
        {t("client_details.intro")}
      </PageTitle>
      <div className="flex flex-col gap-6">
        {/* Enquanto faltarem os nomes, o formulário aparece primeiro. */}
        {current && namesFirst && (
          <CompanyNames key={current.id + current.company_name_options.join("|")} process={current} readOnly={closed} required />
        )}
        {current && visaFirst && <VisaDetails process={current} readOnly={closed} required />}
        <MyDetails />
        {current && !needsCompanyNames(current) && (
          <CompanyNames key={current.id + current.company_name_options.join("|")} process={current} readOnly={closed} />
        )}
        {current && <People processId={current.id} readOnly={closed} />}
        {current && showVisa && !visaFirst && <VisaDetails process={current} readOnly={closed} />}
      </div>
    </>
  );
}

interface DetailsValues {
  full_name: string;
  phone: string;
  country: string;
  address_line: string;
  city: string;
  postal_code: string;
  address_country: string;
}

function MyDetails() {
  const { t } = useTranslation();
  const { context } = useAuth();
  const clientId = context?.client_id ?? null;
  const query = useQuery({
    queryKey: ["my-details", clientId],
    enabled: !!clientId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clients")
        .select("full_name, email, phone, country, address_line, city, postal_code, address_country")
        .eq("id", clientId!)
        .single();
      if (error) throw error;
      return data as DetailsValues & { email: string };
    },
  });
  if (query.isPending) return <Spinner />;
  if (!query.data) return <Alert>{t("client_details.load_error")}</Alert>;
  return <MyDetailsForm key={JSON.stringify(query.data)} clientId={clientId!} data={query.data} />;
}

function MyDetailsForm({ clientId, data }: { clientId: string; data: DetailsValues & { email: string } }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<Message>(null);
  const empty = (v: string | null) => v ?? "";
  const { register, handleSubmit, formState, reset } = useForm<DetailsValues>({
    defaultValues: {
      full_name: data.full_name,
      phone: empty(data.phone),
      country: empty(data.country),
      address_line: empty(data.address_line),
      city: empty(data.city),
      postal_code: empty(data.postal_code),
      address_country: empty(data.address_country),
    },
  });
  const save = useMutation({
    mutationFn: async (v: DetailsValues) => {
      const { error } = await supabase.rpc("update_my_details", {
        p_client_id: clientId,
        p_full_name: v.full_name,
        p_phone: v.phone,
        p_country: v.country,
        p_address_line: v.address_line,
        p_city: v.city,
        p_postal_code: v.postal_code,
        p_address_country: v.address_country,
      });
      if (error) throw error;
      return v;
    },
    onSuccess: (v) => {
      reset(v);
      setMessage({ tone: "success", text: t("client_details.saved") });
      void queryClient.invalidateQueries({ queryKey: ["my-client"] });
    },
    onError: (e) => setMessage({ tone: "error", text: t(errorKey(e)) }),
  });
  return (
    <Card title={t("client_details.personal_title")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => {
          setMessage(null);
          save.mutate(v);
        })}
      >
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("fields.full_name")}
            autoComplete="name"
            error={formState.errors.full_name?.message}
            {...register("full_name", { validate: (v) => v.trim() !== "" || t("validation.required") })}
          />
          <TextField label={t("fields.email")} value={data.email} disabled readOnly hint={t("client_details.email_hint")} />
          <TextField label={t("fields.phone")} type="tel" autoComplete="tel" {...register("phone")} />
          <TextField label={t("fields.country")} autoComplete="country-name" {...register("country")} />
          <TextField label={t("fields.address_line")} className="sm:col-span-2" autoComplete="street-address" {...register("address_line")} />
          <TextField label={t("fields.city")} autoComplete="address-level2" {...register("city")} />
          <TextField label={t("fields.postal_code")} autoComplete="postal-code" {...register("postal_code")} />
          <TextField label={t("fields.address_country")} {...register("address_country")} />
        </div>
        <div>
          <Button type="submit" variant="secondary" busy={save.isPending} disabled={!formState.isDirty}>
            {t("actions.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function CompanyNames({ process, readOnly, required = false }: { process: ClientProcess; readOnly: boolean; required?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [message, setMessage] = useState<Message>(null);
  const names = process.company_name_options;
  const { register, handleSubmit, formState, reset } = useForm<{ name_1: string; name_2: string; name_3: string }>({
    defaultValues: { name_1: names[0] ?? "", name_2: names[1] ?? "", name_3: names[2] ?? "" },
  });
  const save = useMutation({
    mutationFn: async (v: { name_1: string; name_2: string; name_3: string }) => {
      const { error } = await supabase.rpc("set_company_names", { p_process_id: process.id, p_names: [v.name_1, v.name_2, v.name_3] });
      if (error) throw error;
      return v;
    },
    onSuccess: async (v) => {
      reset(v);
      setMessage({ tone: "success", text: t("client_details.names_saved") });
      await queryClient.invalidateQueries({ queryKey: ["client-processes"] });
      // Era o passo obrigatório: segue para o início do acompanhamento.
      if (required) navigate(CLIENT_PATHS.home, { replace: true });
    },
    onError: (e) => setMessage({ tone: "error", text: t(errorKey(e)) }),
  });
  return (
    <Card title={t("client_details.names_title")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => {
          setMessage(null);
          const list = [v.name_1, v.name_2, v.name_3].map((n) => n.trim().toLocaleLowerCase("pt"));
          if (list.some((n) => !n) || list.length !== COMPANY_NAMES_REQUIRED) {
            setMessage({ tone: "error", text: t("errors.company_names_count") });
            return;
          }
          if (new Set(list).size !== list.length) {
            setMessage({ tone: "error", text: t("errors.company_names_duplicate") });
            return;
          }
          save.mutate(v);
        })}
      >
        {required && !readOnly && <Alert tone="info">{t("client_details.names_required")}</Alert>}
        <p className="text-sm text-muted">{t("client_details.names_intro")}</p>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <fieldset disabled={readOnly} className="grid gap-3 sm:grid-cols-3">
          {([1, 2, 3] as const).map((n) => (
            <TextField
              key={n}
              label={t(n === 1 ? "client_details.name_first" : "client_details.name_preference", { n })}
              autoComplete="off"
              maxLength={120}
              {...register(`name_${n}`)}
            />
          ))}
        </fieldset>
        {!readOnly && (
          <div>
            <Button type="submit" variant={required ? "primary" : "secondary"} busy={save.isPending} disabled={!required && !formState.isDirty}>
              {required ? t("client_details.names_submit") : t("actions.save")}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

interface PersonRow {
  id: string;
  relationship: Relationship;
  full_name: string;
  nationality: string | null;
  date_of_birth: string | null;
}

function People({ processId, readOnly }: { processId: string; readOnly: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const people = useQuery({
    queryKey: ["client", "people", processId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("people")
        .select("id, relationship, full_name, nationality, date_of_birth")
        .eq("process_id", processId)
        .order("position");
      if (error) throw error;
      return (data ?? []) as PersonRow[];
    },
  });
  const remove = useMutation({
    mutationFn: async (person: PersonRow) => {
      const { error } = await supabase.rpc("delete_person", { p_person_id: person.id });
      if (error) throw error;
      return person;
    },
    onSuccess: (person) => {
      setMessage({ tone: "success", text: t("people.removed", { name: person.full_name }) });
      void queryClient.invalidateQueries({ queryKey: ["client"] });
    },
    onError: (e) => setMessage({ tone: "error", text: t(errorKey(e)) }),
  });
  const done = (text: string | null) => {
    setEditing(null);
    if (text) setMessage({ tone: "success", text });
    void queryClient.invalidateQueries({ queryKey: ["client"] });
  };

  return (
    <Card
      title={t("client_details.people_title")}
      actions={
        !readOnly && editing === null && (
          <Button type="button" variant="secondary" onClick={() => setEditing("new")}>
            {t("people.add")}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t("client_details.people_intro")}</p>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {people.isPending && <Spinner />}
        {editing === "new" && <PersonForm processId={processId} onDone={done} />}
        <ul className="divide-y divide-line">
          {(people.data ?? []).map((person) =>
            editing === person.id ? (
              <li key={person.id} className="py-3">
                <PersonForm processId={processId} person={person} onDone={done} />
              </li>
            ) : (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-primary">
                    {person.full_name}
                    <Badge>{t(`relationship.${person.relationship}`)}</Badge>
                  </p>
                  <p className="text-sm text-muted">
                    {[person.nationality, person.date_of_birth ? t("people.born_on", { date: format.date(person.date_of_birth) }) : null]
                      .filter(Boolean)
                      .join(" · ") || t("client_details.person_incomplete")}
                  </p>
                </div>
                {!readOnly && editing === null && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="secondary" onClick={() => setEditing(person.id)}>
                      {t("actions.edit")}
                    </Button>
                    {person.relationship !== "holder" && (
                      <ConfirmButton
                        variant="link"
                        label={t("actions.remove")}
                        confirmLabel={t("people.remove_confirm")}
                        question={t("client_details.remove_question")}
                        busy={remove.isPending && remove.variables?.id === person.id}
                        onConfirm={() => {
                          setMessage(null);
                          remove.mutate(person);
                        }}
                      />
                    )}
                  </div>
                )}
              </li>
            )
          )}
        </ul>
      </div>
    </Card>
  );
}

interface PersonValues {
  relationship: Relationship;
  full_name: string;
  nationality: string;
  date_of_birth: string;
}

function PersonForm({ processId, person, onDone }: { processId: string; person?: PersonRow; onDone: (message: string | null) => void }) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<PersonValues>({
    defaultValues: {
      relationship: person?.relationship ?? "spouse",
      full_name: person?.full_name ?? "",
      nationality: person?.nationality ?? "",
      date_of_birth: person?.date_of_birth ?? "",
    },
  });
  const save = useMutation({
    mutationFn: async (v: PersonValues) => {
      const { error } = await supabase.rpc("save_person", {
        p_process_id: processId,
        p_person_id: person?.id ?? null,
        p_relationship: person?.relationship === "holder" ? "holder" : v.relationship,
        p_full_name: v.full_name,
        p_nationality: v.nationality,
        p_date_of_birth: v.date_of_birth || null,
      });
      if (error) throw error;
      return v;
    },
    onSuccess: (v) => onDone(person ? t("people.updated", { name: v.full_name }) : t("people.added", { name: v.full_name })),
    onError: (e) => setError(t(errorKey(e))),
  });
  const options = (person?.relationship === "holder" ? (["holder"] as const) : (["spouse", "child", "other"] as const)).map(
    (r) => ({ value: r, label: t(`relationship.${r}`) }),
  );
  return (
    <form
      noValidate
      className="flex flex-col gap-3 rounded-md border border-line bg-background p-4"
      onSubmit={handleSubmit((v) => {
        setError(null);
        save.mutate(v);
      })}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_10rem_10rem]">
        <SelectField label={t("fields.relationship")} options={options} disabled={person?.relationship === "holder"} {...register("relationship")} />
        <TextField
          label={t("fields.full_name")}
          autoComplete="off"
          error={formState.errors.full_name?.message}
          {...register("full_name", { validate: (v) => v.trim() !== "" || t("validation.required") })}
        />
        <TextField label={t("fields.nationality")} autoComplete="off" {...register("nationality")} />
        <TextField label={t("fields.date_of_birth")} type="date" {...register("date_of_birth")} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" busy={save.isPending}>
          {t("actions.save")}
        </Button>
        <Button type="button" variant="link" onClick={() => onDone(null)}>
          {t("actions.cancel")}
        </Button>
      </div>
    </form>
  );
}

interface VisaPerson {
  id: string;
  relationship: Relationship;
  full_name: string;
}

/** Dados para o visto de cada pessoa do processo (nome dos pais, estado civil, religião; salário do titular). */
function VisaDetails({ process, readOnly, required = false }: { process: ClientPortalProcess; readOnly: boolean; required?: boolean }) {
  const { t } = useTranslation();
  const org = useOrg();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const people = useQuery({
    queryKey: ["client", "people", process.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("people")
        .select("id, relationship, full_name, nationality, date_of_birth")
        .eq("process_id", process.id)
        .order("position");
      if (error) throw error;
      return (data ?? []) as VisaPerson[];
    },
  });
  const details = useQuery({
    queryKey: ["client", "visa", process.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("person_visa_details").select(VISA_DETAILS_COLUMNS).eq("process_id", process.id);
      if (error) throw error;
      return new Map((data ?? []).map((r) => {
        const row = normalizeVisaRow(r as Record<string, unknown>);
        return [row.person_id, row] as const;
      }));
    },
  });

  const save = async (person: VisaPerson, v: VisaSave) => {
    const { error } = await supabase.rpc("save_visa_details", {
      p_person_id: person.id,
      p_father_name: v.father_name,
      p_mother_name: v.mother_name,
      p_marital_status: v.marital_status,
      p_religion: v.religion,
      p_monthly_salary_aed: person.relationship === "holder" ? v.monthly_salary_aed : null,
    });
    if (error) throw new Error(t(errorKey(error)));
    setEditing(null);
    setMessage({ tone: "success", text: t("visa.saved", { name: person.full_name }) });
    await queryClient.invalidateQueries({ queryKey: ["client", "visa", process.id] });
    await queryClient.refetchQueries({ queryKey: ["client-processes", org.id] });
    // Era o passo obrigatório e ficou completo: segue para o início do acompanhamento.
    const fresh = queryClient.getQueryData<ClientPortalProcess[]>(["client-processes", org.id])?.find((p) => p.id === process.id);
    if (required && fresh && !fresh.visa_details_missing) navigate(CLIENT_PATHS.home, { replace: true });
  };

  const list = people.data ?? [];
  return (
    <Card title={t("visa.title")}>
      <div className="flex flex-col gap-4">
        {required && !readOnly && <Alert tone="info">{t("visa.required")}</Alert>}
        <p className="text-sm text-muted">{t("visa.intro")}</p>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {(people.isPending || details.isPending) && <Spinner />}
        {(people.isError || details.isError) && <Alert>{t("visa.load_error")}</Alert>}
        {details.data && (
          <ul className="divide-y divide-line">
            {list.map((person) => {
              const row = details.data.get(person.id);
              const complete = visaComplete(row, person.relationship);
              // Enquanto falta, o formulário fica aberto; depois de completo, abre com «Editar».
              const open = !readOnly && (editing === person.id || !complete);
              return (
                <li key={person.id} className="flex flex-col gap-3 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-primary">
                      {person.full_name}
                      <Badge>{t(`relationship.${person.relationship}`)}</Badge>
                      <Badge tone={complete ? "success" : "warning"}>{t(complete ? "visa.complete" : "visa.missing")}</Badge>
                    </p>
                    {complete && !open && !readOnly && editing === null && (
                      <Button type="button" variant="secondary" onClick={() => setEditing(person.id)}>
                        {t("actions.edit")}
                      </Button>
                    )}
                  </div>
                  {open ? (
                    <VisaDetailsForm
                      key={person.id + JSON.stringify(row ?? null)}
                      relationship={person.relationship}
                      row={row}
                      submitLabel={t("visa.submit")}
                      onSave={(v) => save(person, v)}
                      onCancel={complete ? () => setEditing(null) : undefined}
                    />
                  ) : complete && row ? (
                    <VisaSummary row={row} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

function VisaSummary({ row }: { row: VisaDetailsRow }) {
  const { t } = useTranslation();
  const format = useFormat();
  const items: [string, string][] = [
    [t("visa.father_name"), row.father_name ?? ""],
    [t("visa.mother_name"), row.mother_name ?? ""],
    [t("visa.marital_status"), row.marital_status ? t(`visa.marital.${row.marital_status}`) : ""],
    [t("visa.religion"), row.religion ?? ""],
  ];
  if (row.monthly_salary_aed !== null) items.push([t("visa.salary"), format.aed(row.monthly_salary_aed)]);
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted">{label}</dt>
          <dd className="font-semibold text-primary">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
