import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { whatsappLink, WhatsAppButton } from "../../components/WhatsAppButton";
import { ORG } from "../../test/fixtures";
import ClientPayment from "./ClientPayment";

const state = vi.hoisted(() => ({ requestedAt: null as string | null, rpc: vi.fn(), invoke: vi.fn(), whatsapp: null as string | null }));

vi.mock("../../lib/OrgProvider", () => ({ useOrg: () => ({ ...ORG, contact_whatsapp: state.whatsapp }) }));
vi.mock("../../lib/clientData", () => ({
  useClientProcesses: () => ({ current: { id: "proc-1", bank_details_released_at: null, bank_account_id: null } }),
  useClientPayments: () => ({ data: [], isPending: false, isError: false, isSuccess: true }),
  useClientProposals: () => ({ data: [{ id: "p1", status: "accepted" }] }),
}));
vi.mock("../../lib/supabase", () => ({
  SUPABASE_URL: "",
  supabase: {
    rpc: state.rpc,
    functions: { invoke: state.invoke },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        limit: async () => ({ data: table === "invoice_requests" && state.requestedAt ? [{ created_at: state.requestedAt }] : [], error: null }),
      };
      return query;
    },
  },
}));

function show(justAccepted = false) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[{ pathname: "/pagamento", state: justAccepted ? { justAccepted: true } : null }]}>
        <ClientPayment />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.requestedAt = null;
  state.whatsapp = null;
  state.rpc.mockReset();
  state.invoke.mockReset();
  state.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  state.rpc.mockImplementation(async (name: string) => {
    if (name === "request_invoice") {
      state.requestedAt = "2026-11-22T18:00:00Z";
      return { data: state.requestedAt, error: null };
    }
    throw new Error(`RPC inesperada: ${name}`);
  });
});

describe("pedido de fatura depois de aceitar", () => {
  it("depois da aceitação mostra a confirmação e o botão para pedir a fatura", async () => {
    const user = userEvent.setup();
    show(true);
    expect(screen.getByText("Proposta aceite. Obrigado! A nossa equipa já foi avisada.")).toBeInTheDocument();
    const button = await screen.findByRole("button", { name: "Solicitar fatura para pagamento" });
    await user.click(button);
    expect(state.rpc).toHaveBeenCalledWith("request_invoice", { p_process_id: "proc-1" });
    expect(state.invoke).toHaveBeenCalledWith("notify-team", { body: { process_id: "proc-1" } });
    expect(await screen.findByText(/Pedido enviado a/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Solicitar fatura para pagamento" })).not.toBeInTheDocument();
  });

  it("se já pediu, não volta a mostrar o botão", async () => {
    state.requestedAt = "2026-11-22T18:00:00Z";
    show();
    expect(await screen.findByText(/Pedido enviado a/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Solicitar fatura para pagamento" })).not.toBeInTheDocument();
  });
});

describe("botão de WhatsApp", () => {
  it("monta o link a partir do número da organização", () => {
    expect(whatsappLink("+971 50 364 2510")).toBe("https://wa.me/971503642510");
    expect(whatsappLink(null)).toBeNull();
    expect(whatsappLink("123")).toBeNull();
  });

  it("só aparece quando a organização tem WhatsApp", () => {
    const { unmount } = render(<WhatsAppButton />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    unmount();
    state.whatsapp = "+971503642510";
    render(<WhatsAppButton />);
    expect(screen.getByRole("link", { name: "Falar com a equipa Orvel Partners no WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/971503642510",
    );
  });
});
