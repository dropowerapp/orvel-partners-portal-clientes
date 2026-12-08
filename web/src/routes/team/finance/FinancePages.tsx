// Financeiro (só equipa): Resumo (dashboard), Custos e Regras/categorias.
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { Alert, Badge, Button, Card, PageTitle, SelectField, Spinner, TextField } from "../../../components/ui";
import { errorKey } from "../../../lib/errors";
import {
  type CategoryRow,
  change,
  COMPARE_METRICS,
  type CompareMetric,
  type FinanceSummary,
  samePeriodLastYear,
  upcomingExpenses,
  type Currency,
  downloadCsv,
  type ExpenseRow,
  inPeriod,
  type Period,
  type PeriodKind,
  periodFor,
  processMargin,
  RULE_SUGGESTIONS,
  type RuleBasis,
  type RuleRow,
  shiftPeriod,
  summarize,
  toCsv,
} from "../../../lib/finance";
import { useCategories, useExpenses, useFinanceSources, useRules } from "../../../lib/financeData";
import { useOrg } from "../../../lib/OrgProvider";
import { supabase } from "../../../lib/supabase";
import { useFormat, useTeamSettings } from "../../../lib/teamData";
import { ExpenseForm, ExpenseList } from "./ExpenseParts";

export const FINANCE_PATHS = {
  home: "/equipa/financeiro",
  expenses: "/equipa/financeiro/custos",
  rules: "/equipa/financeiro/regras",
} as const;

type Message = { tone: "success" | "error"; text: string } | null;

export function FinanceLayout() {
  const { t } = useTranslation();
  const tab = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-3 py-2 text-sm font-semibold ${isActive ? "bg-primary text-white" : "text-primary hover:bg-background"}`;
  return (
    <>
      <PageTitle eyebrow={t("auth_layout.eyebrow_team")} title={t("finance.title")}>
        {t("finance.intro")}
      </PageTitle>
      <nav aria-label={t("finance.title")} className="mb-6 flex flex-wrap gap-1">
        <NavLink to={FINANCE_PATHS.home} end className={tab}>{t("finance.tabs.summary")}</NavLink>
        <NavLink to={FINANCE_PATHS.expenses} className={tab}>{t("finance.tabs.expenses")}</NavLink>
        <NavLink to={FINANCE_PATHS.rules} className={tab}>{t("finance.tabs.rules")}</NavLink>
      </nav>
      <Outlet />
    </>
  );
}

/** Seletor de período: mês, trimestre ou ano, com anterior/seguinte. */
function PeriodPicker({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  const { t, i18n } = useTranslation();
  const label = useMemo(() => {
    const [y, m] = period.from.split("-").map(Number);
    if (period.kind === "year") return String(y);
    if (period.kind === "quarter") return t("finance.quarter_label", { q: Math.floor((m - 1) / 3) + 1, year: y });
    const text = new Intl.DateTimeFormat(i18n.language || "pt-PT", { month: "long", year: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(y, m - 1, 1)));
    return text.charAt(0).toLocaleUpperCase() + text.slice(1);
  }, [period, t, i18n.language]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label={t("finance.period")} className="flex gap-1">
        {(["month", "quarter", "year"] as PeriodKind[]).map((k) => (
          <Button key={k} type="button" variant={period.kind === k ? "primary" : "secondary"} onClick={() => onChange(periodFor(k, period.from))}>
            {t(`finance.periods.${k}`)}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Button type="button" variant="secondary" aria-label={t("finance.previous")} onClick={() => onChange(shiftPeriod(period, -1))}>‹</Button>
        <span className="min-w-36 text-center font-semibold text-primary">{label}</span>
        <Button type="button" variant="secondary" aria-label={t("finance.next")} onClick={() => onChange(shiftPeriod(period, 1))}>›</Button>
      </div>
    </div>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-green-800" : tone === "bad" ? "text-red-700" : "text-primary";
  return (
    <div className="portal-card p-4">
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className={`mt-1 text-2xl font-light ${color}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

// Resumo --------------------------------------------------------------------------------------------

export function FinanceDashboard() {
  const { t } = useTranslation();
  const format = useFormat();
  const { today } = useTeamSettings();
  const [period, setPeriod] = useState<Period>(() => periodFor("month", today));
  const expenses = useExpenses();
  const categories = useCategories();
  const sources = useFinanceSources();
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [message, setMessage] = useState<Message>(null);

  if (expenses.isPending || categories.isPending || sources.isPending) return <Spinner />;
  if (expenses.isError || categories.isError || sources.isError) return <Alert>{t("finance.load_error")}</Alert>;

  // Processos de teste ficam de fora (vendas e pagamentos já vêm filtrados).
  const counted = expenses.data.filter((e) => !e.process_id || !sources.data.excluded.has(e.process_id));
  const summaryOf = (p: Period) => summarize({ expenses: counted, payments: sources.data.payments, sales: sources.data.sales, period: p });
  const s = summaryOf(period);
  const previous = summaryOf(shiftPeriod(period, -1));
  const lastYear = period.kind === "year" ? null : summaryOf(samePeriodLastYear(period));
  const upcoming = upcomingExpenses(counted, today);
  const categoryName = (id: string) => categories.data.find((c) => c.id === id)?.name ?? "—";
  const maxMonth = Math.max(1, ...s.months.map((m) => Math.max(m.received, m.costsReal + m.costsEstimated)));
  const maxCategory = Math.max(1, ...s.byCategory.map((c) => c.real + c.estimated));

  // Clientes com venda ou custos no período.
  const rows = sources.data.processes
    .filter((p) => !p.excluded)
    .map((p) => {
      const own = counted.filter((e) => e.process_id === p.id);
      const sale = sources.data.sales.find((x) => x.process_id === p.id);
      // Sem proposta aceite não há venda: o preço do Interno é só uma intenção.
      return { p, sale, own, margin: processMargin(sale ? p.sale_price_aed : null, own) };
    })
    .filter((r) => inPeriod(r.sale?.accepted_on, period) || r.own.some((e) => inPeriod(e.expense_on, period)))
    .sort((a, b) => (b.sale?.price_aed ?? 0) - (a.sale?.price_aed ?? 0));

  const exportExpenses = () => {
    const list = counted.filter((e) => inPeriod(e.expense_on, period));
    downloadCsv(`custos-${period.from}-${period.to}.csv`, toCsv([
      [t("finance.csv.date"), t("finance.csv.status"), t("finance.csv.category"), t("finance.csv.client"), t("finance.csv.description"),
        t("finance.csv.supplier"), t("finance.csv.amount"), t("finance.csv.currency"), t("finance.csv.fx_rate"), t("finance.csv.amount_aed"),
        t("finance.csv.estimate_aed"), t("finance.csv.paid_on"), t("finance.csv.receipt")],
      ...list.map((e) => [
        e.expense_on, t(`finance.statuses.${e.status}`), categoryName(e.category_id),
        e.process_id ? sources.data.processes.find((p) => p.id === e.process_id)?.client_name : t("finance.scope_company"),
        e.description, e.supplier, e.amount, e.currency, e.fx_rate, e.amount_aed, e.estimated_amount_aed, e.paid_on,
        e.receipt_name ?? "",
      ]),
    ]));
  };
  const exportRevenue = () => {
    const name = (id: string) => sources.data.processes.find((p) => p.id === id)?.client_name ?? "—";
    downloadCsv(`receitas-${period.from}-${period.to}.csv`, toCsv([
      [t("finance.csv.kind"), t("finance.csv.date"), t("finance.csv.client"), t("finance.csv.reference"), t("finance.csv.amount_aed"),
        t("finance.csv.received_aed")],
      ...sources.data.sales.filter((x) => inPeriod(x.accepted_on, period)).map((x) => [t("finance.csv.sale"), x.accepted_on, name(x.process_id), x.reference, x.price_aed, null]),
      ...sources.data.payments.filter((p) => inPeriod(p.paid_on, period)).map((p) => [t("finance.csv.payment"), p.paid_on, name(p.process_id), "", p.amount_aed, p.amount_paid_aed]),
    ]));
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker period={period} onChange={setPeriod} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={exportExpenses}>{t("finance.export_expenses")}</Button>
          <Button type="button" variant="secondary" onClick={exportRevenue}>{t("finance.export_revenue")}</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label={t("finance.kpi.sales")} value={format.aed(s.sales)} hint={t("finance.kpi.sales_hint", { count: s.salesCount })} />
        <Kpi label={t("finance.kpi.received")} value={format.aed(s.received)} hint={t("finance.kpi.invoiced_hint", { value: format.aed(s.invoiced) })} />
        <Kpi label={t("finance.kpi.outstanding")} value={format.aed(s.outstanding)} hint={t("finance.kpi.outstanding_hint")} />
        <Kpi label={t("finance.kpi.costs_real")} value={format.aed(s.costsReal)} hint={t("finance.kpi.costs_paid_hint", { value: format.aed(s.costsPaid) })} />
        <Kpi label={t("finance.kpi.costs_estimated")} value={format.aed(s.costsEstimated)} hint={t("finance.kpi.costs_estimated_hint")} />
        <Kpi label={t("finance.kpi.result_real")} value={format.aed(s.resultReal)} hint={t("finance.kpi.result_real_hint")} tone={s.resultReal >= 0 ? "good" : "bad"} />
        <Kpi label={t("finance.kpi.result_forecast")} value={format.aed(s.resultForecast)} hint={t("finance.kpi.result_forecast_hint")} tone={s.resultForecast >= 0 ? "good" : "bad"} />
      </div>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {editing ? (
        <ExpenseForm
          key={editing.id}
          expense={editing}
          categories={categories.data}
          processes={sources.data.processes}
          onDone={(text) => {
            setEditing(null);
            if (text) setMessage({ tone: "success", text });
          }}
        />
      ) : (
        <Card title={t("finance.upcoming_title")}>
          <p className="mb-3 text-sm text-muted">{t("finance.upcoming_intro")}</p>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">{t("finance.upcoming_empty")}</p>
          ) : (
            <>
              <p className="mb-2 flex flex-wrap gap-2">
                {upcoming.some((u) => u.days < 0) && (
                  <Badge tone="warning">{t("finance.upcoming_overdue", { count: upcoming.filter((u) => u.days < 0).length })}</Badge>
                )}
                <Badge tone="neutral">{t("finance.upcoming_total", { value: format.aed(upcoming.reduce((a, u) => a + u.expense.amount_aed, 0)) })}</Badge>
              </p>
              <ExpenseList
                expenses={upcoming.map((u) => u.expense)}
                categories={categories.data}
                processes={sources.data.processes}
                showProcess
                dueLabel={(e) => {
                  const days = upcoming.find((u) => u.expense.id === e.id)?.days ?? 0;
                  return days < 0 ? t("finance.overdue_days", { count: -days }) : days === 0 ? t("finance.due_today") : t("finance.due_in_days", { count: days });
                }}
                onEdit={(e) => { setMessage(null); setEditing(e); }}
                onMessage={setMessage}
              />
            </>
          )}
        </Card>
      )}

      <CompareCard current={s} previous={previous} lastYear={lastYear} kind={period.kind} />

      {s.months.length > 1 && (
        <Card title={t("finance.by_month")}>
          <ul className="flex flex-col gap-3">
            {s.months.map((m) => (
              <li key={m.month} className="grid gap-1 sm:grid-cols-[6rem_1fr] sm:items-center">
                <span className="text-sm text-muted">{m.month}</span>
                <div className="flex flex-col gap-1">
                  <Bar value={m.received} max={maxMonth} className="bg-green-600" label={`${t("finance.kpi.received")}: ${format.aed(m.received)}`} />
                  <div className="flex">
                    <Bar value={m.costsReal} max={maxMonth} className="bg-red-600" label={`${t("finance.kpi.costs_real")}: ${format.aed(m.costsReal)}`} />
                    <Bar value={m.costsEstimated} max={maxMonth} className="bg-amber-400" label={`${t("finance.kpi.costs_estimated")}: ${format.aed(m.costsEstimated)}`} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <Legend />
        </Card>
      )}

      <Card title={t("finance.by_category")}>
        {s.byCategory.length === 0 ? (
          <p className="text-sm text-muted">{t("finance.no_costs_period")}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {s.byCategory.map((c) => (
                <li key={c.category_id} className="grid gap-1 sm:grid-cols-[14rem_1fr_9rem] sm:items-center">
                  <span className="text-sm font-semibold text-primary">{categoryName(c.category_id)}</span>
                  <div className="flex">
                    <Bar value={c.real} max={maxCategory} className="bg-red-600" label={`${t("finance.kpi.costs_real")}: ${format.aed(c.real)}`} />
                    <Bar value={c.estimated} max={maxCategory} className="bg-amber-400" label={`${t("finance.kpi.costs_estimated")}: ${format.aed(c.estimated)}`} />
                  </div>
                  <span className="text-sm text-primary sm:text-right">{format.aed(c.real + c.estimated)}</span>
                </li>
              ))}
            </ul>
            <Legend costsOnly />
          </>
        )}
      </Card>

      <Card title={t("finance.by_client")}>
        <p className="mb-3 text-sm text-muted">{t("finance.by_client_hint")}</p>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">{t("finance.no_clients_period")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs tracking-wide text-muted uppercase">
                  <th className="py-2 pr-3">{t("finance.client")}</th>
                  <th className="py-2 pr-3 text-right">{t("finance.sale")}</th>
                  <th className="py-2 pr-3 text-right">{t("finance.kpi.costs_real")}</th>
                  <th className="py-2 pr-3 text-right">{t("finance.kpi.costs_estimated")}</th>
                  <th className="py-2 pr-3 text-right">{t("finance.margin_real")}</th>
                  <th className="py-2 text-right">{t("finance.margin_forecast")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(({ p, sale, margin }) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-semibold text-primary">
                      {p.client_name}
                      {!sale && <span className="ml-2"><Badge tone="warning">{t("finance.proposal_pending")}</Badge></span>}
                    </td>
                    <td className="py-2 pr-3 text-right">{sale ? format.aed(p.sale_price_aed) : "—"}</td>
                    <td className="py-2 pr-3 text-right">{format.aed(margin.costsReal)}</td>
                    <td className="py-2 pr-3 text-right">{format.aed(margin.costsEstimated)}</td>
                    <td className="py-2 pr-3 text-right">{format.aed(margin.marginReal)}</td>
                    <td className="py-2 text-right">{format.aed(margin.marginForecast)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function CompareCard({ current, previous, lastYear, kind }: { current: FinanceSummary; previous: FinanceSummary; lastYear: FinanceSummary | null; kind: PeriodKind }) {
  const { t } = useTranslation();
  const format = useFormat();
  const delta = (metric: CompareMetric, ref: FinanceSummary) => {
    const pct = change(current[metric], ref[metric]);
    if (pct === null) return <span className="text-muted">—</span>;
    // Nos custos, subir é mau; nas vendas, recebido e resultado, subir é bom.
    const good = metric.startsWith("costs") ? pct <= 0 : pct >= 0;
    return <span className={good ? "text-green-800" : "text-red-700"}>{pct > 0 ? "+" : ""}{pct.toLocaleString("pt-PT")}%</span>;
  };
  return (
    <Card title={t("finance.compare_title")}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs tracking-wide text-muted uppercase">
              <th className="py-2 pr-3" />
              <th className="py-2 pr-3 text-right">{t(`finance.compare.this_${kind}`)}</th>
              <th className="py-2 pr-3 text-right">{t(`finance.compare.previous_${kind}`)}</th>
              <th className="py-2 pr-3 text-right">{t("finance.compare.change")}</th>
              {lastYear && <th className="py-2 pr-3 text-right">{t("finance.compare.last_year")}</th>}
              {lastYear && <th className="py-2 text-right">{t("finance.compare.change")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {COMPARE_METRICS.map((m) => (
              <tr key={m}>
                <td className="py-2 pr-3 font-semibold text-primary">{t(`finance.kpi.${m === "costsReal" ? "costs_real" : m === "costsEstimated" ? "costs_estimated" : m === "resultReal" ? "result_real" : m === "resultForecast" ? "result_forecast" : m}`)}</td>
                <td className="py-2 pr-3 text-right">{format.aed(current[m])}</td>
                <td className="py-2 pr-3 text-right">{format.aed(previous[m])}</td>
                <td className="py-2 pr-3 text-right">{delta(m, previous)}</td>
                {lastYear && <td className="py-2 pr-3 text-right">{format.aed(lastYear[m])}</td>}
                {lastYear && <td className="py-2 text-right">{delta(m, lastYear)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Bar({ value, max, className, label }: { value: number; max: number; className: string; label: string }) {
  if (value <= 0) return null;
  return <span role="img" aria-label={label} title={label} className={`block h-3 rounded-sm ${className}`} style={{ width: `${Math.max(1, (value / max) * 100)}%` }} />;
}

function Legend({ costsOnly = false }: { costsOnly?: boolean }) {
  const { t } = useTranslation();
  const item = (color: string, text: string) => (
    <span className="inline-flex items-center gap-1.5"><span className={`inline-block size-3 rounded-sm ${color}`} />{text}</span>
  );
  return (
    <p className="mt-4 flex flex-wrap gap-4 text-xs text-muted">
      {!costsOnly && item("bg-green-600", t("finance.kpi.received"))}
      {item("bg-red-600", t("finance.kpi.costs_real"))}
      {item("bg-amber-400", t("finance.kpi.costs_estimated"))}
    </p>
  );
}

// Custos --------------------------------------------------------------------------------------------

export function FinanceExpenses() {
  const { t } = useTranslation();
  const org = useOrg();
  const { today } = useTeamSettings();
  const expenses = useExpenses();
  const categories = useCategories();
  const sources = useFinanceSources();
  const [editing, setEditing] = useState<ExpenseRow | "new" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [period, setPeriod] = useState<Period>(() => periodFor("month", today));
  const [filters, setFilters] = useState({ category: "", status: "", scope: "" });
  const generated = useRef(false);

  // Custos mensais: cria, como previstos, os meses que faltam (uma vez por visita).
  useEffect(() => {
    if (generated.current) return;
    generated.current = true;
    void supabase.rpc("generate_recurring_expenses", { p_org: org.id }).then(({ data }) => {
      if (typeof data === "number" && data > 0) void expenses.refetch();
    });
  }, [org.id, expenses]);

  if (expenses.isPending || categories.isPending || sources.isPending) return <Spinner />;
  if (expenses.isError || categories.isError || sources.isError) return <Alert>{t("finance.load_error")}</Alert>;

  const list = expenses.data.filter((e) =>
    (!e.process_id || !sources.data.excluded.has(e.process_id))
    && inPeriod(e.expense_on, period)
    && (!filters.category || e.category_id === filters.category)
    && (!filters.status || e.status === filters.status)
    && (!filters.scope || (filters.scope === "company" ? !e.process_id : !!e.process_id))
  );

  return (
    <div className="flex flex-col gap-6">
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {editing ? (
        <ExpenseForm
          key={editing === "new" ? "new" : editing.id}
          expense={editing === "new" ? undefined : editing}
          categories={categories.data}
          processes={sources.data.processes}
          onDone={(text) => {
            setEditing(null);
            if (text) setMessage({ tone: "success", text });
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PeriodPicker period={period} onChange={setPeriod} />
          <Button type="button" onClick={() => { setMessage(null); setEditing("new"); }}>{t("finance.new")}</Button>
        </div>
      )}
      <Card title={t("finance.tabs.expenses")}>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <SelectField
            label={t("finance.category")}
            value={filters.category}
            onChange={(e) => setFilters({ ...filters, category: e.target.value })}
            options={[{ value: "", label: t("finance.all") }, ...categories.data.map((c) => ({ value: c.id, label: c.name }))]}
          />
          <SelectField
            label={t("finance.status")}
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            options={[{ value: "", label: t("finance.all") }, ...(["estimated", "confirmed", "paid"] as const).map((s) => ({ value: s, label: t(`finance.statuses.${s}`) }))]}
          />
          <SelectField
            label={t("finance.scope")}
            value={filters.scope}
            onChange={(e) => setFilters({ ...filters, scope: e.target.value })}
            options={[
              { value: "", label: t("finance.all") },
              { value: "company", label: t("finance.scope_company") },
              { value: "process", label: t("finance.scope_process") },
            ]}
          />
        </div>
        <ExpenseList
          expenses={list}
          categories={categories.data}
          processes={sources.data.processes}
          showProcess
          onEdit={(e) => { setMessage(null); setEditing(e); }}
          onMessage={setMessage}
        />
      </Card>
    </div>
  );
}

// Regras e categorias -------------------------------------------------------------------------------

export function FinanceRules() {
  const { t } = useTranslation();
  const categories = useCategories();
  const rules = useRules();
  const [message, setMessage] = useState<Message>(null);
  if (categories.isPending || rules.isPending) return <Spinner />;
  if (categories.isError || rules.isError) return <Alert>{t("finance.load_error")}</Alert>;
  return (
    <div className="flex flex-col gap-6">
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <RulesCard categories={categories.data} onMessage={setMessage} refetch={() => void rules.refetch()} rules={rules.data} />
      <CategoriesCard categories={categories.data} onMessage={setMessage} refetch={() => void categories.refetch()} />
    </div>
  );
}

type RuleForm = { description: string; category_id: string; amount: string; currency: Currency; fx_rate: string; basis: RuleBasis; due_days: string };

function RulesCard({ rules, categories, onMessage, refetch }: {
  rules: RuleRow[];
  categories: CategoryRow[];
  onMessage: (m: Message) => void;
  refetch: () => void;
}) {
  const { t } = useTranslation();
  const org = useOrg();
  const format = useFormat();
  const [editing, setEditing] = useState<string | null>(null);
  const empty: RuleForm = { description: "", category_id: categories.find((c) => c.is_active)?.id ?? "", amount: "", currency: "AED", fx_rate: "", basis: "visa", due_days: "0" };
  const { register, handleSubmit, reset, watch, setFocus } = useForm<RuleForm>({ defaultValues: empty });
  const currency = watch("currency");
  const startEdit = (r: RuleRow) => {
    setEditing(r.id);
    reset({ description: r.description, category_id: r.category_id, amount: String(r.amount), currency: r.currency, fx_rate: r.currency === "EUR" ? String(r.fx_rate) : "", basis: r.basis, due_days: String(r.due_days) });
    setFocus("amount");
  };
  const applySuggestion = (sug: (typeof RULE_SUGGESTIONS)[number]) => {
    setEditing(null);
    reset({ ...empty, description: t(`finance.suggestions.${sug.key}`), category_id: categories.find((c) => c.name === sug.category && c.is_active)?.id ?? empty.category_id, basis: sug.basis, due_days: String(sug.due_days) });
    setFocus("amount");
  };
  const save = useMutation({
    mutationFn: async (v: RuleForm) => {
      const amount = Number(v.amount);
      const days = Number(v.due_days || 0);
      if (!v.description.trim()) throw new Error("finance.errors.description");
      if (v.amount.trim() === "" || Number.isNaN(amount) || amount < 0) throw new Error("finance.errors.amount");
      if (!Number.isInteger(days) || days < 0 || days > 365) throw new Error("finance.errors.due_days");
      const fx = v.currency === "AED" ? 1 : Number(v.fx_rate);
      if (!(fx > 0)) throw new Error("finance.errors.fx_rate");
      const row = { category_id: v.category_id, description: v.description.trim(), amount, currency: v.currency, fx_rate: fx, basis: v.basis, due_days: days };
      const { error } = editing
        ? await supabase.from("expense_rules").update(row).eq("id", editing)
        : await supabase.from("expense_rules").insert({ organization_id: org.id, ...row });
      if (error) throw error;
    },
    onSuccess: () => {
      onMessage({ tone: "success", text: t(editing ? "finance.rule_saved" : "finance.rule_created") });
      setEditing(null);
      reset(empty);
      refetch();
    },
    onError: (e) => onMessage({ tone: "error", text: (e as Error).message.startsWith("finance.errors.") ? t((e as Error).message) : t(errorKey(e)) }),
  });
  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) => {
      const { error } = patch.delete
        ? await supabase.from("expense_rules").delete().eq("id", id)
        : await supabase.from("expense_rules").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => refetch(),
    onError: (e) => onMessage({ tone: "error", text: t(errorKey(e)) }),
  });
  const name = (id: string) => categories.find((c) => c.id === id)?.name ?? "—";
  const existing = new Set(rules.map((r) => r.description.trim().toLowerCase()));
  const suggestions = RULE_SUGGESTIONS.filter((sug) => !existing.has(t(`finance.suggestions.${sug.key}`).toLowerCase()));
  return (
    <Card title={t("finance.rules_title")}>
      <p className="mb-4 text-sm text-muted">{t("finance.rules_intro")}</p>
      {rules.length === 0 ? (
        <p className="mb-4 text-sm text-muted">{t("finance.rules_empty")}</p>
      ) : (
        <ul className="mb-4 divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className={`font-semibold ${r.is_active ? "text-primary" : "text-muted line-through"}`}>{r.description}</p>
                <p className="text-sm text-muted">
                  {[name(r.category_id),
                    r.currency === "AED" ? format.aed(r.amount) : `${r.amount.toLocaleString("pt-PT")} EUR × ${r.fx_rate.toLocaleString("pt-PT", { maximumFractionDigits: 6 })}`,
                    t(`finance.basis.${r.basis}`),
                    r.due_days > 0 ? t("finance.rule_due", { count: r.due_days }) : t("finance.rule_due_now")].join(" · ")}
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="link" onClick={() => startEdit(r)}>{t("actions.edit")}</Button>
                <Button type="button" variant="link" onClick={() => update.mutate({ id: r.id, patch: { is_active: !r.is_active } })}>
                  {r.is_active ? t("finance.deactivate") : t("finance.activate")}
                </Button>
                <ConfirmButton
                  variant="link"
                  label={t("actions.remove")}
                  question={t("finance.rule_remove_question")}
                  confirmLabel={t("finance.remove_confirm")}
                  onConfirm={() => update.mutate({ id: r.id, patch: { delete: true } })}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {!editing && suggestions.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-sm text-muted">{t("finance.suggestions_intro")}</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((sug) => (
              <Button key={sug.key} type="button" variant="secondary" onClick={() => applySuggestion(sug)}>+ {t(`finance.suggestions.${sug.key}`)}</Button>
            ))}
          </div>
        </div>
      )}
      <form noValidate className="flex flex-col gap-3 rounded-md border border-line p-3" onSubmit={handleSubmit((v) => save.mutate(v))}>
        <p className="text-sm font-semibold text-primary">{t(editing ? "finance.rule_edit" : "finance.rule_new")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label={t("finance.description")} placeholder={t("finance.rule_placeholder")} {...register("description")} />
          <SelectField label={t("finance.category")} options={categories.filter((c) => c.is_active || c.id === watch("category_id")).map((c) => ({ value: c.id, label: c.name }))} {...register("category_id")} />
          <SelectField
            label={t("finance.rule_basis")}
            options={(["visa", "process"] as const).map((b) => ({ value: b, label: t(`finance.basis.${b}`) }))}
            {...register("basis")}
          />
          <SelectField label={t("finance.currency")} options={[{ value: "AED", label: "AED" }, { value: "EUR", label: "EUR" }]} {...register("currency")} />
          <TextField label={t("finance.amount_estimated")} type="number" min={0} step="0.01" inputMode="decimal" {...register("amount")} />
          {currency === "EUR" && <TextField label={t("finance.fx_rate")} type="number" min={0} step="0.0001" inputMode="decimal" {...register("fx_rate")} />}
          <TextField label={t("finance.rule_due_days")} hint={t("finance.rule_due_days_hint")} type="number" min={0} max={365} step="1" inputMode="numeric" {...register("due_days")} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" busy={save.isPending}>{t(editing ? "actions.save" : "finance.rule_add")}</Button>
          {editing && <Button type="button" variant="link" onClick={() => { setEditing(null); reset(empty); }}>{t("actions.cancel")}</Button>}
        </div>
      </form>
    </Card>
  );
}

function CategoriesCard({ categories, onMessage, refetch }: { categories: CategoryRow[]; onMessage: (m: Message) => void; refetch: () => void }) {
  const { t } = useTranslation();
  const org = useOrg();
  const { register, handleSubmit, reset } = useForm({ defaultValues: { name: "" } });
  const add = useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      if (!name.trim()) throw new Error("finance.errors.category_name");
      const position = Math.max(0, ...categories.map((c) => c.position)) + 1;
      const { error } = await supabase.from("expense_categories").insert({ organization_id: org.id, name: name.trim(), position });
      if (error) throw error;
    },
    onSuccess: () => {
      reset();
      onMessage({ tone: "success", text: t("finance.category_created") });
      refetch();
    },
    onError: (e) => onMessage({ tone: "error", text: (e as Error).message.startsWith("finance.errors.") ? t((e as Error).message) : t(errorKey(e)) }),
  });
  const toggle = useMutation({
    mutationFn: async (c: CategoryRow) => {
      const { error } = await supabase.from("expense_categories").update({ is_active: !c.is_active }).eq("id", c.id);
      if (error) throw error;
    },
    onSuccess: () => refetch(),
    onError: (e) => onMessage({ tone: "error", text: t(errorKey(e)) }),
  });
  return (
    <Card title={t("finance.categories_title")}>
      <p className="mb-4 text-sm text-muted">{t("finance.categories_intro")}</p>
      <ul className="mb-4 grid gap-2 sm:grid-cols-2">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
            <span className={c.is_active ? "text-primary" : "text-muted line-through"}>{c.name}</span>
            <Button type="button" variant="link" onClick={() => toggle.mutate(c)}>
              {c.is_active ? t("finance.deactivate") : t("finance.activate")}
            </Button>
          </li>
        ))}
      </ul>
      <form noValidate className="flex flex-wrap items-end gap-3" onSubmit={handleSubmit((v) => add.mutate(v))}>
        <TextField label={t("finance.category_new")} maxLength={80} {...register("name")} />
        <Button type="submit" variant="secondary" busy={add.isPending}>{t("finance.category_add")}</Button>
      </form>
    </Card>
  );
}
