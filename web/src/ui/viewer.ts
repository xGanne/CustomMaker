/** Imagem do Danbooru em tela cheia, antes de escolher. Abre ao segurar o dedo numa miniatura. */
import { isImagePost, type Post } from "../core/danbooru";
import { h } from "./dom";

const HOLD_MS = 450;
const HOLD_SLOP_PX = 10;
const SWIPE_PX = 50;

/** Toque rápido e toque longo no mesmo elemento. Rolar a página com o dedo nele não conta como nenhum. */
export function onTapAndHold(element: HTMLElement, onTap: () => void, onHold: () => void): void {
  let timer = 0;
  let held = false;
  let start = { x: 0, y: 0 };
  const stop = () => window.clearTimeout(timer);
  const hold = () => {
    stop();
    if (held) return;
    held = true;
    onHold();
  };
  element.addEventListener("pointerdown", (event) => {
    stop();
    held = false;
    start = { x: event.clientX, y: event.clientY };
    if (event.isPrimary && event.button === 0) timer = window.setTimeout(hold, HOLD_MS);
  });
  element.addEventListener("pointermove", (event) => {
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_SLOP_PX) stop();
  });
  for (const name of ["pointerup", "pointercancel"]) element.addEventListener(name, stop);
  // o Android também avisa o toque longo por aqui (e o botão direito, no PC): sem o menu do sistema por cima
  element.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    hold();
  });
  element.addEventListener("click", (event) => {
    // soltar o dedo depois de segurar também vira clique (o teclado vem com detail 0)
    const released = held && event.detail > 0;
    held = false;
    if (!released) onTap();
  });
}

export interface ViewerOptions {
  posts: Post[];
  index: number;
  /** sem isto, só mostra (a tela Escolhidas tem os próprios botões) */
  selection?: { has: (post: Post) => boolean; toggle: (post: Post) => void };
}

/** O que mostrar: a versão "large" já enche a tela do celular. Vídeo só tem a miniatura. */
function fullUrl(post: Post): string {
  return (isImagePost(post) && (post.large_file_url || post.file_url)) || "";
}

export function openViewer({ posts, index, selection }: ViewerOptions): void {
  if (document.querySelector("dialog[open]")) return;
  const info = h("span.viewer-info", {});
  const picture = h("div.viewer-picture", {});
  const status = h("p.viewer-status", { role: "status" });
  const markButton = h("button.button.primary", {
    type: "button",
    onclick: () => {
      selection?.toggle(posts[index]);
      showMark();
    },
  });
  const step = (delta: number) => {
    if (!posts[index + delta]) return;
    index += delta;
    show();
  };
  const previous = h("button.button", { type: "button", "aria-label": "Imagem anterior", onclick: () => step(-1) }, "◀");
  const next = h("button.button", { type: "button", "aria-label": "Próxima imagem", onclick: () => step(1) }, "▶");
  const dialog = h("dialog.viewer", { "aria-label": "Imagem em tela cheia" },
    h("header", {}, info, h("button.icon", { type: "button", "aria-label": "Fechar", onclick: () => dialog.close() }, "✕")),
    picture,
    status,
    h("footer", {}, previous, selection ? markButton : null, next));

  function showMark(): void {
    const marked = selection?.has(posts[index]) ?? false;
    markButton.textContent = marked ? "✓ Escolhida" : "Escolher esta";
    markButton.setAttribute("aria-pressed", String(marked));
  }

  function show(): void {
    const post = posts[index];
    const url = fullUrl(post);
    const size = post.image_width && post.image_height ? ` · ${post.image_width} × ${post.image_height}` : "";
    info.textContent = `${index + 1} de ${posts.length}${size}`;
    previous.disabled = index === 0;
    next.disabled = index === posts.length - 1;
    showMark();
    // a miniatura (já baixada) fica no lugar até a grande chegar
    const thumb = h("img", { src: post.preview_file_url ?? "", alt: "", draggable: "false" });
    picture.replaceChildren(thumb);
    status.textContent = url ? "Carregando..." : "Só a miniatura está disponível.";
    if (!url) return;
    const full = h("img", { alt: `#${post.id}`, draggable: "false" });
    full.addEventListener("load", () => {
      if (posts[index] !== post) return; // já passou para outra
      picture.replaceChildren(full);
      status.textContent = "";
    });
    full.addEventListener("error", () => {
      if (posts[index] === post) status.textContent = "Não foi possível carregar a imagem grande.";
    });
    full.src = url;
  }

  let start: { x: number; y: number } | null = null;
  picture.addEventListener("pointerdown", (event) => {
    start = event.isPrimary ? { x: event.clientX, y: event.clientY } : null;
  });
  picture.addEventListener("pointerup", (event) => {
    if (!start) return;
    const [dx, dy] = [event.clientX - start.x, event.clientY - start.y];
    start = null;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  });
  // o dedo que abriu a janela ainda está na tela: o menu do sistema não pode abrir por cima dela
  dialog.addEventListener("contextmenu", (event) => event.preventDefault());
  const close = () => dialog.close();
  window.addEventListener("hashchange", close);
  dialog.addEventListener("close", () => {
    window.removeEventListener("hashchange", close);
    dialog.remove();
  });
  show();
  document.body.append(dialog);
  dialog.showModal();
}
