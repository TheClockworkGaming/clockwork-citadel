export type PrintMode = "quote" | "dymo" | "pull-list";

export function openDymoPdf(input: { ids?: string[]; buyId?: string; quoteId?: string }): void {
  const params = new URLSearchParams();
  if (input.ids?.length) params.set("ids", input.ids.join(","));
  if (input.buyId) params.set("buyId", input.buyId);
  if (input.quoteId) params.set("quoteId", input.quoteId);
  window.open(`/api/labels/pdf?${params.toString()}`, "_blank", "noopener");
}

const DYMO_PAGE_STYLE = "@media print { @page { size: 2in 1in; margin: 0; } }";

export function printIsolated(mode: PrintMode): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const body = document.body;
  const html = document.documentElement;
  body.setAttribute("data-printing", mode);

  let pageStyle: HTMLStyleElement | null = null;
  if (mode === "dymo") {
    html.style.setProperty("width", "2in", "important");
    html.style.setProperty("height", "1in", "important");
    html.style.setProperty("max-height", "1in", "important");
    html.style.setProperty("overflow", "hidden", "important");
    pageStyle = document.createElement("style");
    pageStyle.setAttribute("data-print-page", "dymo");
    pageStyle.textContent = DYMO_PAGE_STYLE;
    document.head.appendChild(pageStyle);
  }

  const cleanup = () => {
    body.removeAttribute("data-printing");
    html.style.removeProperty("width");
    html.style.removeProperty("height");
    html.style.removeProperty("max-height");
    html.style.removeProperty("overflow");
    pageStyle?.remove();
    window.removeEventListener("afterprint", cleanup);
  };

  window.addEventListener("afterprint", cleanup);
  window.print();
}
