/** Faixa de avisos fixa, acima do rodapé: aparece em qualquer ponto da rolagem. */
import { h } from "./dom";

/** info some sozinha; error fica até dispensar; progress fica até o próximo aviso ou `clear`. */
export type NoticeKind = "info" | "error" | "progress";

export interface NoticeAction {
  label: string;
  onClick: () => void;
}

export interface Notice {
  element: HTMLElement;
  show(text: string, kind?: NoticeKind, action?: NoticeAction): void;
  /** Esconde o aviso; com `kind`, só se for desse tipo. */
  clear(kind?: NoticeKind): void;
}

export function createNotice(): Notice {
  // a região "ao vivo" fica sempre na página: leitores de tela só anunciam mudanças dentro dela
  const element = h("div.notice", { id: "aviso", role: "status", "aria-live": "polite", hidden: true });
  let timer = 0;
  let current: NoticeKind = "info";

  let reserved = 0;

  /** Espaço no fim da página, para o aviso não cobrir o que está embaixo. */
  const reserve = () => {
    const height = element.hidden ? 0 : element.offsetHeight;
    const page = document.documentElement;
    const atEnd = window.innerHeight + window.scrollY >= page.scrollHeight - 4;
    document.body.style.paddingBottom = height ? `${height}px` : "";
    // quem já estava no fim continua vendo o fim (o campo do nome, em Gerar)
    if (atEnd && height > reserved) window.scrollBy(0, height - reserved);
    reserved = height;
  };
  const clear = (kind?: NoticeKind) => {
    if (kind && kind !== current) return;
    window.clearTimeout(timer);
    element.hidden = true;
    element.replaceChildren();
    reserve();
  };

  return {
    element,
    clear,
    show(text, kind = "info", action) {
      window.clearTimeout(timer);
      current = kind;
      element.classList.remove("info", "error", "progress");
      element.classList.add(kind);
      element.hidden = false;
      element.replaceChildren(
        h("span.notice-text", {}, text),
        ...(action ? [h("button.button", { type: "button", onclick: action.onClick }, action.label)] : []),
        ...(kind === "progress" ? [] : [h("button.icon", { type: "button", "aria-label": "Dispensar aviso", onclick: () => clear() }, "✕")]));
      reserve();
      // tempo de ler: textos longos ficam mais
      if (kind === "info") timer = window.setTimeout(clear, Math.min(15_000, 4000 + text.length * 60));
    },
  };
}
