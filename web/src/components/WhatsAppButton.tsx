// Botão fixo de WhatsApp (canto inferior direito) para falar com a equipa a partir de qualquer
// página do cliente, incluindo a entrada. Usa o contacto de WhatsApp da organização.
import { useTranslation } from "react-i18next";
import { useOrg } from "../lib/OrgProvider";

export function whatsappLink(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/[^\d]/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

export function WhatsAppButton({ aboveBottomNav = false }: { aboveBottomNav?: boolean }) {
  const { t } = useTranslation();
  const org = useOrg();
  const href = whatsappLink(org.contact_whatsapp);
  if (!href) return null;
  const position = aboveBottomNav ? "bottom-[calc(84px+env(safe-area-inset-bottom))] lg:bottom-6" : "bottom-6";
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={t("whatsapp.aria", { org: org.name })}
      className={`fixed right-4 z-40 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-4 py-3 font-semibold text-white shadow-lg hover:bg-[#1ebe5b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#128C7E] ${position}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-current">
        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
      </svg>
      <span>{t("whatsapp.label")}</span>
    </a>
  );
}
