import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router";
import { ORG } from "../../test/fixtures";
import { useClientProcesses } from "../../lib/clientData";
import ClientLayout from "./ClientLayout";
import ClientProposal from "./ClientProposal";

const state = vi.hoisted(() => ({
  accepted: false, second: false, closed: false, expired: false, failList: false, noNames: false,
  rpc: vi.fn(), invoke: vi.fn(), protectedRender: vi.fn(),
}));
vi.mock("../../lib/OrgProvider", () => ({ useOrg: () => ORG }));
vi.mock("../../lib/AuthProvider", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock("../../lib/supabase", () => ({
  SUPABASE_URL: "",
  supabase: {
    rpc: state.rpc,
    functions: { invoke: state.invoke },
    from: () => {
      let process = "first";
      const query = {
        select: () => query,
        eq: (_column: string, id: string) => { process = id; return query; },
        order: async () => ({ data: [{
          id: `proposal-${process}`, reference: `ORV-2026-${process}`, pdf_path: null,
          plans: [{ name: "Serviço acordado", price_aed: 1000, includes_bank_account: false }],
          chosen_plan: state.accepted && process === "first" ? "Serviço acordado" : null,
          status: state.accepted && process === "first" ? "accepted" : "sent",
          valid_until: state.expired ? "2000-01-01" : "2099-01-01",
          sent_at: "2026-11-18", accepted_at: null, accepted_text: null,
        }], error: null }),
      };
      return query;
    },
  },
}));

function ProtectedPage() {
  const { current } = useClientProcesses();
  state.protectedRender(current?.id);
  return <p>Acompanhamento de {current?.id}</p>;
}
function show(path = "/documentos") {
  const router = createMemoryRouter([{
    element: <ClientLayout />,
    children: [
      { path: "/", element: <ProtectedPage /> },
      { path: "/documentos", element: <ProtectedPage /> },
      { path: "/pagamento", element: <ProtectedPage /> },
      { path: "/proposta", element: <ClientProposal /> },
      { path: "/contacto", element: <p>Contacto da equipa</p> },
      { path: "/dados", element: <p>Indicar os nomes da empresa</p> },
    ],
  }], { initialEntries: [path] });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

beforeEach(() => {
  sessionStorage.clear();
  Object.assign(state, { accepted: false, second: false, closed: false, expired: false, failList: false, noNames: false });
  state.protectedRender.mockReset();
  state.rpc.mockReset();
  state.invoke.mockReset();
  state.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  state.rpc.mockImplementation(async (name: string) => {
    if (name === "get_client_processes") return {
      data: state.failList ? null : (state.second ? ["first", "second"] : ["first"]).map((id) => ({
        id, proposal_accepted: id === "first" && state.accepted, status: "proposal_sent", plan_name: null,
        completed_at: null, cancelled_at: state.closed ? "2026-11-18" : null, created_at: "2026-11-18",
        company_name_options: id === "first" && state.accepted && !state.noNames ? ["Alfa", "Beta", "Gama"] : [], includes_bank_account: false, bank_account_id: null, bank_details_released_at: null,
      })), error: state.failList ? new Error("network") : null,
    };
    if (name === "get_acceptance_text") return { data: "Texto da proposta a aceitar.", error: null };
    if (name === "accept_proposal") { state.accepted = true; return { data: null, error: null }; }
    throw new Error(`RPC inesperada: ${name}`);
  });
});

describe("proposta antes do acompanhamento", () => {
  it("um endereço direto de documentos encaminha para a proposta sem montar a área protegida", async () => {
    const router = show();
    expect(await screen.findByRole("heading", { name: "Proposta" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/proposta");
    expect(state.protectedRender).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Documentos" })).not.toBeInTheDocument();
    expect(await screen.findByText("Texto da proposta a aceitar.")).toBeInTheDocument();
    expect(state.rpc).toHaveBeenCalledWith("get_client_processes", { p_org: ORG.id });
  });

  it("exige confirmação, regista-a, avisa a equipa e segue para o pedido de fatura", async () => {
    const user = userEvent.setup();
    const router = show("/proposta");
    const accept = await screen.findByRole("button", { name: "Aceitar a proposta" });
    expect(accept).toBeDisabled();
    await screen.findByText("Texto da proposta a aceitar.");
    await user.click(screen.getByRole("checkbox", { name: "Li a proposta e aceito este texto" }));
    await user.click(accept);
    expect(await screen.findByText("Acompanhamento de first")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/pagamento");
    expect(state.invoke).toHaveBeenCalledWith("notify-team", { body: { process_id: "first" } });
    expect(state.rpc).toHaveBeenCalledWith("accept_proposal", {
      p_proposal_id: "proposal-first", p_plan_name: "Serviço acordado", p_user_agent: navigator.userAgent,
    });
    expect(screen.getAllByRole("link", { name: "Documentos" })).toHaveLength(2);
  });

  it("mudar de um processo aceite para outro por aceitar regressa à proposta", async () => {
    state.accepted = true;
    state.second = true;
    const user = userEvent.setup();
    const router = show("/");
    await screen.findByText("Acompanhamento de first");
    await user.selectOptions(screen.getByRole("combobox"), "second");
    await screen.findByRole("heading", { name: "Proposta" });
    expect(router.state.location.pathname).toBe("/proposta");
    expect(state.protectedRender).not.toHaveBeenCalledWith("second");
    expect(await screen.findByText("ORV-2026-second")).toBeInTheDocument();
  });

  it("depois de aceitar, sem os 3 nomes da empresa, o acompanhamento leva ao formulário dos nomes", async () => {
    state.accepted = true;
    state.noNames = true;
    const router = show("/documentos");
    expect(await screen.findByText("Indicar os nomes da empresa")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/dados");
    expect(state.protectedRender).not.toHaveBeenCalled();
  });

  it("sem os nomes, o pagamento (pedido de fatura) continua acessível", async () => {
    state.accepted = true;
    state.noNames = true;
    const router = show("/pagamento");
    expect(await screen.findByText("Acompanhamento de first")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/pagamento");
  });

  it("falha a obter autorização não mostra dados nem encaminha como se estivesse aceite", async () => {
    state.failList = true;
    show("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o seu processo");
    expect(state.protectedRender).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });

  it.each(["expired", "closed"] as const)("proposta %s não permite aceitar", async (reason) => {
    state[reason] = true;
    show("/proposta");
    await screen.findByText(reason === "expired"
      ? "Esta proposta já não está válida. Fale connosco para receber uma proposta atualizada."
      : "Este processo está encerrado. Fale connosco se precisar de uma nova proposta.");
    expect(screen.queryByRole("button", { name: "Aceitar a proposta" })).not.toBeInTheDocument();
    expect(state.protectedRender).not.toHaveBeenCalled();
  });
});
