/**
 * Telas do app (fase M2): Buscar -> Escolher -> Gerar.
 *
 * Navegação pelo #hash: cada tela é uma entrada no histórico, então o botão
 * "voltar" do Android volta uma tela em vez de fechar o app.
 */
import { applyBorder, loadMasks, type BorderMasks } from "../core/borders";
import {
  buildTags,
  DanbooruError,
  importSource,
  searchPosts,
  suggestTags,
  type Post,
  type SearchOptions,
} from "../core/danbooru";
import { BORDA_POS, createFramingHistory, fitFraming, framingKey, rounded, type Framing } from "../core/framing";
import { decodeImage, fetchImage } from "../core/images";
import { isNativeApp } from "../core/network";
import { customFileNames } from "../core/names";
import { createRaster, type Raster } from "../core/raster";
import { encodeInBackground, renderInBackground } from "../core/render-client";
import { rules, type BorderStyle } from "../core/rules";
import { ImgChestAuthError, uploadCustoms } from "../core/imgchest";
import { mudaeCommands, suggestTitle } from "../core/mudae";
import { autoSelect, parseAvoidTags } from "../core/scorer";
import { packSession, readSession, type SessionData, type SessionView } from "../core/session";
import { newerVersion } from "../core/update";
import { markUsed, usedPosts } from "../core/used-posts";
import { h, store } from "./dom";
import { createEditor } from "./editor";
import { appVersion, copyText, handleBackButton, saveToGallery, shareNative, type PngFile } from "./native";
import { createNotice } from "./notice";
import { createScrollMemory } from "./scroll";
import { onTapAndHold, openViewer, type ViewerOptions } from "./viewer";

// preferências do aparelho (tela Configurações)
const settings = {
  get token(): string {
    return store.get<string>("imgchestToken", "");
  },
  get avoidTags(): string {
    // null = nunca configurado (lista padrão do PC); "" = limpou de propósito
    return store.get<string | null>("avoidTags", null) ?? rules.scorer.defaultAvoidTags;
  },
  get pageSize(): number {
    return store.get<number>("pageSize", 40);
  },
};
const RATING_BADGES: Record<string, [string, string]> = {
  g: ["G", "#a6e3a1"],
  s: ["S", "#f9e2af"],
  q: ["Q", "#fab387"],
  e: ["E", "#f38ba8"],
};

type View = "busca" | "escolher" | "escolhidas" | "enquadrar" | "gerar" | "config";

/** O que vira custom: um post do Danbooru ou uma foto do celular. */
interface Item {
  key: string;
  name: string;
  post?: Post;
  file?: File;
}

const state = {
  search: store.get<SearchOptions>("search", { query: "", rating: "Geral", sort: "Mais recentes", portraitOnly: false }),
  tags: "",
  page: 1,
  posts: [] as Post[],
  loading: false,
  /** escolhidas de todas as buscas, na ordem em que viram custom */
  selected: new Map<number, Post>(),
  /** tags da busca de onde veio cada escolhida: o nome sugerido só vale se for uma só */
  origins: new Map<number, string>(),
  photos: [] as File[],
  style: store.get<BorderStyle>("style", rules.defaultStyle),
  color: store.get<string>("color", "#89b4fa"),
  /** por que a grade está vazia (nada encontrado, erro na busca) */
  emptyReason: "",
  /** a última busca falhou (sem internet...): a grade vazia oferece tentar de novo */
  searchFailed: false,
  /** seleção retomada de outra vez: a grade é buscada quando a tela Escolher abrir */
  gridPending: false,
  auto: null as AbortController | null,
  autoCount: store.get<number>("autoCount", 10),
  /** muda a cada busca nova: resultado (de busca ou Auto) de uma busca anterior é descartado */
  searchId: 0,
  /** enquadramento escolhido por imagem (Item.key); sem entrada = encaixe automático */
  framings: new Map<string, Framing>(),
  editIndex: 0,
  /** nome digitado em Gerar, das imagens em `items`: sair da tela não o perde */
  draft: null as { items: string; title: string } | null,
  /** último envio ao ImgChest (ou o que está em andamento), das imagens em `items` */
  upload: null as UploadState | null,
  /** última tela de trabalho aberta (para continuar nela) */
  lastView: "escolher" as SessionView,
  /** trabalho de outra vez que a pessoa ainda não decidiu se continua */
  resume: null as SessionData | null,
};

interface UploadState {
  items: string; // itemsKey() das imagens enviadas
  title: string;
  links: string[];
  errors: string[];
  running: AbortController | null;
  progress: string;
}

const root = document.getElementById("app") as HTMLElement;
/** APK mais novo, sempre no mesmo endereço (.github/workflows/android.yml). */
const APK_URL = "https://github.com/xGanne/CustomMaker/releases/download/android-teste/CustomMaker.apk";
let masksPromise: Promise<BorderMasks> | null = null;

/** Máscaras das bordas (arquivo do próprio app). Falhou: a próxima chamada tenta de novo. */
function masks(): Promise<BorderMasks> {
  masksPromise ??= fetch(`${import.meta.env.BASE_URL}${rules.masks.file}`, { signal: AbortSignal.timeout(20_000) })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then(loadMasks)
    .catch((error: Error) => {
      masksPromise = null;
      throw new Error(`não deu para abrir as bordas (${error.name === "TimeoutError" ? "demorou demais" : error.message})`);
    });
  return masksPromise;
}

function currentView(): View {
  const view = location.hash.replace("#", "") as View;
  return ["escolher", "escolhidas", "enquadrar", "gerar", "config"].includes(view) ? view : "busca";
}

function navigate(view: View): void {
  if (currentView() === view) render();
  else location.hash = view; // nova entrada no histórico: o "voltar" desfaz
}

/** Avisos e progresso das ações, sempre à vista. */
const notice = createNotice();

/** Andamento da geração: linha no alto da tela Gerar, separada dos avisos. */
function setBuildStatus(text: string): void {
  const line = document.getElementById("status");
  if (line) line.textContent = text;
}

// ── Continuar de onde parou ─────────────────────────────────────────────

const SAVE_DELAY_MS = 300;
let saveTimer = 0;

/** Grava daqui a pouco: vários toques seguidos viram uma gravação só. */
function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, SAVE_DELAY_MS);
}

function saveNow(): void {
  window.clearTimeout(saveTimer);
  if (state.resume) {
    if (!items().length) return; // nada novo escolhido: o de antes continua valendo
    state.resume = null;
  }
  const { upload } = state;
  store.set("session", packSession({
    search: state.search,
    tags: state.tags,
    page: state.page,
    posts: [...state.selected.values()],
    origins: state.origins,
    photos: state.photos.length,
    framings: state.framings,
    editIndex: state.photos.length ? 0 : state.editIndex,
    view: state.photos.length ? "escolher" : state.lastView,
    draft: state.draft,
    upload: upload && { items: upload.items, title: upload.title, links: upload.links, errors: upload.errors, running: Boolean(upload.running) },
  }));
}

/** Volta à tela em que a pessoa estava, com o caminho até ela no botão "voltar". */
function resumeSession(saved: SessionData): void {
  // uma busca ou Auto que esteja no ar é de outro trabalho
  state.searchId++;
  state.auto?.abort();
  state.auto = null;
  searchAbort?.abort();
  searchAbort = null;
  Object.assign(state, {
    resume: null,
    search: saved.search,
    tags: saved.tags || buildTags(saved.search),
    page: saved.page,
    posts: [],
    loading: false,
    gridPending: true,
    selected: new Map(saved.posts.map((post) => [post.id, post])),
    origins: saved.origins,
    photos: [],
    framings: saved.framings,
    editIndex: saved.editIndex,
    draft: saved.draft,
  });
  const path: SessionView[] = ["escolher", "enquadrar", "gerar"];
  for (const view of path.slice(0, path.indexOf(saved.view))) history.pushState(null, "", `#${view}`);
  navigate(saved.view);
}

function discardSession(): void {
  state.resume = null;
  state.upload = null;
  saveNow();
  render();
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Cartão da tela inicial com o que ficou da última vez. */
function resumeCard(saved: SessionData): HTMLElement {
  const { posts, photos, upload } = saved;
  const queries = [...new Set([...saved.origins.values()].filter(Boolean))];
  const from = queries.length > 1 ? ` de ${queries.length} buscas` : queries.length ? ` de ${queries[0]}` : "";
  return h("section.panel.resume", {},
    h("h2", {}, posts.length ? "Continuar de onde parou?" : "Da última vez"),
    posts.length
      ? h("p", {}, `${plural(posts.length, "imagem escolhida", "imagens escolhidas")}${from}.`)
      : null,
    photos
      ? h("p", {}, `Você usava ${plural(photos, "foto", "fotos")} do celular. Fotos não ficam guardadas: escolha de novo.`)
      : null,
    upload
      ? h("details", { open: !upload.links.length || !posts.length },
        h("summary", {}, `Último envio: ${upload.title}`),
        uploadResult(upload.title, upload.links, upload.errors))
      : null,
    h("div.toolbar", {},
      posts.length ? h("button.button.primary", { type: "button", onclick: () => resumeSession(saved) }, "Continuar") : null,
      h("button.button", { type: "button", onclick: discardSession }, posts.length ? "Começar de novo" : "Dispensar")));
}

// ── Escolhidas ──────────────────────────────────────────────────────────

/** Atualiza a seleção na tela aberta (Escolher ou Escolhidas), sem recriar os cards (são até 200). */
let showSelection: () => void = () => {};

function selectPost(post: Post): void {
  state.selected.set(post.id, post);
  state.origins.set(post.id, state.search.query.trim());
}

/** Tira das escolhidas. Devolve como desfazer: cada uma volta ao lugar, e o que foi marcado depois fica. */
function removeSelected(ids: number[]): () => void {
  const removed = [...state.selected].map((entry, index) => ({ entry, index })).filter(({ entry }) => ids.includes(entry[0]));
  for (const id of ids) state.selected.delete(id);
  return () => {
    const entries = [...state.selected];
    for (const { entry, index } of removed) if (!state.selected.has(entry[0])) entries.splice(index, 0, entry);
    state.selected = new Map(entries);
  };
}

/** removeSelected na tela aberta, com aviso e botão Desfazer. */
function removeWithUndo(ids: number[], text: string): void {
  const undo = removeSelected(ids);
  showSelection();
  scheduleSave();
  offerUndo(text, undo);
}

function offerUndo(text: string, undo: () => void): void {
  notice.show(text, "info", {
    label: "Desfazer",
    onClick: () => {
      undo();
      showSelection();
      scheduleSave();
      notice.clear();
    },
  });
}

/** As escolhidas já foram todas enviadas ao ImgChest, sem erro? */
function selectionSent(): boolean {
  const { upload } = state;
  if (!upload || upload.running || !upload.links.length || upload.errors.length) return false;
  return upload.items === [...state.selected.keys()].map((id) => `post:${id}`).join("|");
}

/** Nome sugerido, só quando todas as escolhidas são do mesmo personagem (mesma busca). */
function suggestedTitle(): string {
  if (state.photos.length) return "";
  const titles = new Set([...state.selected.keys()].map((id) => suggestTitle(state.origins.get(id) ?? "")));
  return titles.size === 1 ? [...titles][0] : "";
}

/** Começa a enquadrar as escolhidas. */
function frameSelection(): void {
  state.photos = [];
  state.editIndex = 0;
  navigate("enquadrar");
}

/** Tela cheia; a dica some depois do primeiro uso. */
function viewPost(post: Post, posts: Post[], selection?: ViewerOptions["selection"]): void {
  store.set("viewerUsed", true);
  document.getElementById("dica-tela-cheia")?.remove();
  openViewer({ posts, index: posts.indexOf(post), selection });
}

/** Todas as escolhidas, de qualquer busca ou página: tocar numa libera mover e remover. */
function pickedView(): HTMLElement {
  let picked: number | null = null;
  const cards = new Map<number, HTMLElement>();
  const cardOf = (post: Post) => {
    let card = cards.get(post.id);
    if (!card) {
      card = h("button.card.pick", {
        type: "button", dataset: { id: String(post.id) },
      }, h("img", { src: post.preview_file_url ?? "", alt: `#${post.id}`, loading: "lazy", draggable: "false" }), h("span.order", {}));
      onTapAndHold(card, () => {
        picked = picked === post.id ? null : post.id;
        showSelection();
      }, () => viewPost(post, [...state.selected.values()]));
      cards.set(post.id, card);
    }
    return card;
  };
  const move = (to: (index: number) => number) => {
    const entries = [...state.selected];
    const index = entries.findIndex(([id]) => id === picked);
    if (index < 0) return;
    const [entry] = entries.splice(index, 1);
    entries.splice(to(index), 0, entry);
    state.selected = new Map(entries);
    showSelection();
    scheduleSave();
    cards.get(entry[0])?.scrollIntoView({ block: "nearest" });
  };
  const tool = (label: string, onclick: () => void) => h("button.button", { type: "button", onclick }, label);
  const first = tool("Primeira", () => move(() => 0));
  const before = tool("← Antes", () => move((index) => index - 1));
  const after = tool("Depois →", () => move((index) => index + 1));
  const remove = tool("Remover", () => {
    if (picked === null) return;
    const id = picked;
    picked = null;
    removeWithUndo([id], "Imagem removida das escolhidas.");
  });
  const count = h("strong", {});
  const hint = h("p.hint", {});
  const grid = h("div.grid", {});
  const frameButton = h("button.button.primary.wide", { type: "button", onclick: frameSelection });
  showSelection = () => {
    const posts = [...state.selected.values()];
    const index = posts.findIndex((post) => post.id === picked);
    if (index < 0) picked = null;
    grid.replaceChildren(...posts.map((post, i) => {
      const card = cardOf(post);
      card.setAttribute("aria-pressed", String(post.id === picked));
      (card.querySelector(".order") as HTMLElement).textContent = String(i + 1);
      return card;
    }));
    first.disabled = before.disabled = index <= 0;
    after.disabled = index < 0 || index === posts.length - 1;
    remove.disabled = index < 0;
    count.textContent = `Escolhidas (${posts.length})`;
    hint.textContent = posts.length
      ? "Toque numa imagem para mudar a ordem ou remover. A ordem aqui é a ordem do envio."
      : "Nenhuma imagem escolhida. Volte e marque as que quiser.";
    frameButton.disabled = !posts.length;
    frameButton.textContent = `Enquadrar (${posts.length})`;
  };
  showSelection();
  return h("section.view", {},
    h("header.bar.tray", {},
      h("button.icon", { type: "button", "aria-label": "Voltar", onclick: () => history.back() }, "←"),
      h("div.title", {}, count),
      h("div.tray-tools", {}, first, before, after, remove)),
    hint,
    grid,
    h("footer.actions", {}, frameButton));
}

// ── Versão nova ─────────────────────────────────────────────────────────

let updateVersion: string | null = null;
/** versão para a qual a janela já abriu desde que o app foi aberto: uma vez basta */
let updatePrompted = "";

const updateText = "O arquivo é baixado pelo navegador. Quando terminar, toque nele: "
  + "a versão nova é instalada por cima, sem perder nada.";

function updateLink(label: string, onclick?: () => void): HTMLElement {
  return h("a.button.primary", { href: APK_URL, target: "_blank", onclick }, label);
}

/** Ao abrir e ao voltar ao app. Qualquer falha é ignorada: não atrapalha o uso. */
async function lookForUpdate(): Promise<void> {
  try {
    updateVersion = await newerVersion(await appVersion());
    showUpdate();
    promptUpdate();
  } catch {
    // tenta de novo na próxima vez
  }
}

/** Janela "Atualizar agora". Só na tela inicial, para não interromper quem está no meio de uma custom. */
function promptUpdate(): void {
  const version = updateVersion;
  if (!version || currentView() !== "busca" || version === updatePrompted) return;
  if (version === store.get<string>("updateDismissed", "")) return;
  updatePrompted = version;
  const dialog = h("dialog.panel", { "aria-labelledby": "atualizar-titulo" },
    h("h2", { id: "atualizar-titulo" }, "Tem versão nova do CustomMaker"),
    h("p", {}, `Versão ${version}. ${updateText}`),
    h("div.toolbar", {},
      updateLink("Atualizar agora", () => dialog.close()),
      h("button.button", {
        type: "button",
        onclick: () => {
          store.set("updateDismissed", version);
          dialog.close();
        },
      }, "Agora não")));
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Preenche o lugar do aviso na tela inicial, sem redesenhá-la: a pessoa pode estar digitando. */
function showUpdate(slot = document.getElementById("atualizacao")): void {
  slot?.replaceChildren(...(updateVersion ? [h("section.panel.update", {},
    h("h2", {}, `Versão ${updateVersion} disponível`),
    h("p", {}, updateText),
    updateLink("Atualizar"))] : []));
}

// ── Buscar ──────────────────────────────────────────────────────────────

let suggestAbort: AbortController | null = null;
let suggestTimer = 0;

function onQueryInput(input: HTMLInputElement, list: HTMLDataListElement): void {
  window.clearTimeout(suggestTimer);
  suggestTimer = window.setTimeout(async () => {
    suggestAbort?.abort();
    suggestAbort = new AbortController();
    const suggestions = await suggestTags(input.value, suggestAbort.signal);
    // a sugestão substitui só a última palavra digitada
    const prefix = input.value.replace(/\S+$/, "");
    list.replaceChildren(...suggestions.map((s) => h("option", { value: `${prefix}${s.name}` }, `${s.postCount} posts`)));
  }, 250);
}

let searchAbort: AbortController | null = null;

async function runSearch(page: number): Promise<void> {
  // uma busca por vez: a anterior (outra página ou outra busca) é cancelada,
  // senão a resposta dela poderia chegar depois e tomar o lugar desta
  searchAbort?.abort();
  const controller = new AbortController();
  searchAbort = controller;
  state.loading = true;
  render(); // desativa os botões de página enquanto carrega
  // com a grade vazia, o "Buscando..." aparece no lugar dela
  if (state.posts.length) notice.show(`Buscando a página ${page}...`, "progress");
  let problem = "";
  let failed = false;
  try {
    const posts = await searchPosts(state.tags, page, settings.pageSize, controller.signal);
    if (controller.signal.aborted) return;
    if (!posts.length && page > 1) {
      problem = `A página ${page} não tem resultados — fim da busca.`;
      return;
    }
    state.page = page;
    state.posts = posts;
    if (!posts.length) problem = "Nenhum resultado. Tente outras tags ou outra classificação.";
  } catch (error) {
    if (controller.signal.aborted) return; // trocada por outra busca
    failed = true;
    problem = error instanceof DanbooruError ? error.message : `Erro na busca: ${(error as Error).message}`;
  } finally {
    if (searchAbort === controller) {
      searchAbort = null;
      state.loading = false;
      state.emptyReason = problem;
      state.searchFailed = failed;
      // em outra tela não há o que atualizar, e redesenhar cortaria o gesto de enquadrar
      if (currentView() === "escolher") render();
      notice.clear("progress");
      if (problem && state.posts.length && currentView() === "escolher") notice.show(problem, "error");
    }
  }
}

async function startSearch(): Promise<void> {
  state.tags = buildTags(state.search);
  if (!state.search.query.trim()) {
    notice.show("Digite ao menos uma tag (ex.: o nome do personagem).", "error");
    return;
  }
  store.set("search", state.search);
  // o Auto da busca anterior não pode marcar nada nesta
  state.searchId++;
  state.auto?.abort();
  state.auto = null;
  const recent = store.get<string[]>("recent", []).filter((q) => q !== state.search.query.trim());
  store.set("recent", [state.search.query.trim(), ...recent].slice(0, 10));
  // o que já foi enviado não se mistura com o próximo personagem
  const sent = state.selected.size;
  const undoSent = sent && selectionSent() ? removeSelected([...state.selected.keys()]) : null;
  const { searchId } = state;
  state.posts = [];
  state.gridPending = false;
  navigate("escolher");
  await runSearch(1);
  if (undoSent && searchId === state.searchId && currentView() === "escolher") {
    offerUndo(`${plural(sent, "imagem já enviada saiu", "imagens já enviadas saíram")} das escolhidas.`, undoSent);
  }
}

function selectField(label: string, options: string[], value: string, onChange: (value: string) => void) {
  const select = h("select", { onchange: () => onChange(select.value) },
    ...options.map((option) => h("option", { value: option, selected: option === value }, option)));
  return h("label.field", {}, label, select);
}

/** Botão que abre as fotos do aparelho e segue para Enquadrar. */
function photoButton(primary: boolean): HTMLElement {
  const input = h("input.file-input", {
    type: "file", accept: "image/*", multiple: true,
    onchange: () => {
      state.photos = [...(input.files ?? [])];
      if (state.photos.length) {
        state.editIndex = 0;
        navigate("enquadrar");
      }
    },
  });
  return h(primary ? "label.button.primary.wide" : "label.button.wide", {}, "Usar fotos do celular", input);
}

/** Busca no Danbooru: só no app Android (core/network.ts explica por quê). */
function searchForm(): HTMLElement[] {
  const list = h("datalist", { id: "sugestoes" });
  const input = h("input", {
    type: "search", value: state.search.query, placeholder: "ex.: hatsune_miku", list: "sugestoes",
    enterkeyhint: "search", autocapitalize: "off", autocomplete: "off", spellcheck: false,
    oninput: () => {
      state.search.query = input.value;
      onQueryInput(input, list);
    },
  });
  const recent = store.get<string[]>("recent", []);
  const form = h("form.search", {
    onsubmit: (event: Event) => {
      event.preventDefault();
      input.blur(); // fecha o teclado
      void startSearch();
    },
  },
  h("label.field.wide", {}, "Tags", input, list),
  selectField("Classificação", Object.keys(rules.danbooru.ratingTags), state.search.rating, (v) => {
    state.search.rating = v;
  }),
  selectField("Ordenar", Object.keys(rules.danbooru.sortTags), state.search.sort, (v) => {
    state.search.sort = v;
  }),
  h("label.check", {}, h("input", {
    type: "checkbox", checked: state.search.portraitOnly,
    onchange: (event: Event) => {
      state.search.portraitOnly = (event.target as HTMLInputElement).checked;
    },
  }), "Só imagens em pé (retrato)"),
  h("button.button.primary.wide", { type: "submit" }, "Buscar"));
  const chips = h("div.chips", {}, ...recent.map((query) => h("button.chip", {
    type: "button",
    onclick: () => {
      state.search.query = query;
      void startSearch();
    },
  }, query)));
  return recent.length ? [form, chips] : [form];
}

/** No navegador a busca não funciona: em vez dela, o convite para o app. */
function appInvite(): HTMLElement {
  return h("section.panel", {},
    h("h2", {}, "Busca no Danbooru"),
    h("p", {}, "Procurar imagens pelo nome do personagem só funciona no app para Android."),
    h("a.button.wide", { href: APK_URL }, "Baixar o app para Android"));
}

function searchView(): HTMLElement {
  const native = isNativeApp();
  const updateSlot = h("div#atualizacao", {});
  showUpdate(updateSlot);
  return h("section.view", {},
    h("header.home", {},
      h("h1", {}, "CustomMaker"),
      h("button.icon", { type: "button", "aria-label": "Configurações", onclick: () => navigate("config") }, "⚙")),
    h("header", {},
      h("p.hint", {}, native
        ? "Busque no Danbooru, escolha as imagens e gere as customs do Mudae."
        : "Escolha fotos, enquadre e gere as customs do Mudae.")),
    state.resume ? resumeCard(state.resume) : null,
    updateSlot,
    !state.resume && state.selected.size
      ? h("button.button.wide", { type: "button", onclick: () => navigate("escolhidas") }, `Ver escolhidas (${state.selected.size})`)
      : null,
    ...(native ? [...searchForm(), h("div.or", {}, "ou"), photoButton(false)] : [photoButton(true), appInvite()]));
}

// ── Escolher ────────────────────────────────────────────────────────────

function toggle(post: Post): void {
  if (state.selected.has(post.id)) state.selected.delete(post.id);
  else selectPost(post);
  showSelection();
  scheduleSave();
}

function markCard(card: HTMLElement, selected: boolean): void {
  if (card.getAttribute("aria-pressed") === String(selected)) return;
  card.setAttribute("aria-pressed", String(selected));
  if (selected) card.append(h("span.tick", {}, "✓"));
  else card.querySelector(".tick")?.remove();
}

async function runAuto(): Promise<void> {
  if (state.auto) {
    state.auto.abort();
    return;
  }
  const count = Math.max(1, Math.min(state.autoCount || 10, settings.pageSize * rules.danbooru.autoSelectMaxPages));
  const controller = new AbortController();
  const { signal } = controller;
  const searchId = state.searchId;
  state.auto = controller;
  render();
  let outcome: [string, "info" | "error"] | null = null;
  try {
    const result = await autoSelect({
      count,
      firstPage: state.page,
      firstPosts: state.posts,
      pageSize: settings.pageSize,
      fetchPage: (page) => searchPosts(state.tags, page, settings.pageSize, signal),
      loadPreview: (post) => post.preview_file_url
        ? fetchImage(post.preview_file_url, signal, 400).catch(() => null)
        : Promise.resolve(null),
      alreadySelected: new Set(state.selected.keys()),
      used: usedPosts(),
      avoidTags: parseAvoidTags(settings.avoidTags),
      signal,
      onProgress: (message) => {
        if (searchId === state.searchId) notice.show(message, "progress");
      },
    });
    if (searchId !== state.searchId) return; // já é outra busca: descarta
    result.posts.forEach(selectPost);
    const where = result.pages > 1 ? `nas páginas ${state.page}–${result.lastPage}` : "nesta página";
    const elsewhere = result.posts.filter((p) => !state.posts.some((q) => q.id === p.id)).length;
    const parts = [
      result.posts.length
        ? `${result.posts.length} escolhida(s) ${where} — revise e toque em Enquadrar.`
        : `Nada ${where} parece um bom custom (quadrinho, P&B, grupo, sem personagem...). Tente outra busca.`,
      elsewhere ? `${elsewhere} de outras páginas: veja em Escolhidas.` : "",
      result.excluded ? `${result.excluded} questionável/explícito fora.` : "",
      result.used ? `${result.used} já usada(s) antes, fora.` : "",
      result.posts.length && result.posts.length < count ? `Só ${result.posts.length} de ${count} pareceram bons.` : "",
    ];
    outcome = [parts.filter(Boolean).join(" "), "info"];
  } catch (error) {
    if (searchId !== state.searchId) return;
    outcome = (error as Error).name === "AbortError"
      ? ["Auto cancelado.", "info"]
      : [`Auto: ${(error as Error).message}`, "error"];
  } finally {
    if (state.auto === controller) {
      state.auto = null;
      render();
      if (outcome) notice.show(...outcome);
    }
  }
}

function resultCard(post: Post, used: Set<number>): HTMLElement {
  const badge = RATING_BADGES[String(post.rating ?? "")];
  const card = h("button.card", { type: "button", "aria-pressed": "false" },
    // no app Android o pedido da imagem é refeito pelo próprio app (DanbooruWebViewClient)
    h("img", { src: post.preview_file_url ?? "", alt: `#${post.id}`, loading: "lazy", draggable: "false" }),
    badge ? h("span.badge", { style: `background:${badge[1]}` }, badge[0]) : null,
    used.has(post.id) ? h("span.used", {}, "já usada") : null);
  onTapAndHold(card, () => toggle(post), () => viewPost(post, state.posts, {
    has: (shown) => state.selected.has(shown.id),
    toggle,
  }));
  markCard(card, state.selected.has(post.id));
  return card;
}

function chooseView(): HTMLElement {
  // o número fica no estado: a tela é redesenhada a cada toque numa miniatura
  const countInput = h("input", {
    type: "number", min: 1, max: settings.pageSize * rules.danbooru.autoSelectMaxPages,
    value: state.autoCount, inputmode: "numeric",
    oninput: () => {
      const value = Math.trunc(Number(countInput.value));
      if (value > 0) {
        state.autoCount = value;
        store.set("autoCount", value);
      }
    },
  });
  const used = usedPosts();
  const label = state.search.query.trim() || state.tags;
  const cards = state.posts.map((post) => resultCard(post, used));
  const trayButton = h("button.button", { type: "button", onclick: () => navigate("escolhidas") });
  const clearButton = h("button.button", {
    type: "button",
    onclick: () => {
      const count = state.selected.size;
      removeWithUndo([...state.selected.keys()], `${plural(count, "imagem saiu", "imagens saíram")} das escolhidas.`);
    },
  }, "Limpar");
  const frameButton = h("button.button.primary.wide", { type: "button", onclick: frameSelection });
  showSelection = () => {
    state.posts.forEach((post, i) => markCard(cards[i], state.selected.has(post.id)));
    trayButton.textContent = `Escolhidas (${state.selected.size})`;
    clearButton.disabled = trayButton.disabled = frameButton.disabled = !state.selected.size;
    frameButton.textContent = `Enquadrar (${state.selected.size})`;
  };
  showSelection();
  return h("section.view", {},
    h("header.bar", {},
      h("button.icon", { type: "button", "aria-label": "Voltar", onclick: () => history.back() }, "←"),
      h("div.title", {}, h("strong", {}, label), h("span.hint", {}, `página ${state.page}`)),
      trayButton),
    h("div.toolbar", {},
      h("label.auto", {}, "★ Auto", countInput),
      h(state.auto ? "button.button.danger" : "button.button.primary", {
        type: "button", disabled: state.loading || !state.posts.length,
        onclick: () => void runAuto(),
      }, state.auto ? "Cancelar" : "Escolher"),
      clearButton),
    state.posts.length ? null : h("p.hint", { role: "status" }, state.loading ? "Buscando..." : state.emptyReason),
    !state.posts.length && !state.loading && state.searchFailed
      ? h("button.button", { type: "button", onclick: () => void runSearch(state.page) }, "Tentar de novo")
      : null,
    cards.length && !store.get<boolean>("viewerUsed", false)
      ? h("p.hint#dica-tela-cheia", {}, "Segure o dedo numa imagem para ver em tela cheia.")
      : null,
    h("div.grid", {}, ...cards),
    h("nav.pager", {},
      h("button.button", { type: "button", disabled: state.loading || state.page <= 1, onclick: () => void runSearch(state.page - 1) }, "← Anterior"),
      h("span", {}, `pág. ${state.page}`),
      h("button.button", { type: "button", disabled: state.loading || state.posts.length < settings.pageSize, onclick: () => void runSearch(state.page + 1) }, "Próxima →")),
    h("footer.actions", {}, frameButton));
}

// ── Gerar ───────────────────────────────────────────────────────────────

/**
 * Recorte já calculado de cada imagem (Item.key), com o enquadramento que o gerou
 * (cor/estilo não mudam o recorte). Só o mais recente de cada imagem fica.
 */
const crops = new Map<string, { framing: string; raster: Raster }>();
let generation = 0;

function items(): Item[] {
  if (state.photos.length) {
    return state.photos.map((file, i) => ({ key: `foto:${i}:${file.name}:${file.size}`, name: file.name.replace(/\.[^.]+$/, ""), file }));
  }
  return [...state.selected.values()].map((post) => ({ key: `post:${post.id}`, name: String(post.id), post }));
}

/**
 * Imagens abertas (já reduzidas a no máximo 2400 px). A tela de enquadrar mostra
 * a mesma que vira a custom. Só as últimas ficam: cada uma ocupa ~17 MB.
 */
const sources = new Map<string, Promise<Raster>>();
const SOURCES_KEPT = 2;

function loadSource(item: Item): Promise<Raster> {
  let loading = sources.get(item.key);
  if (loading) {
    sources.delete(item.key); // volta a ser a mais recente
  } else {
    const url = item.post ? importSource(item.post) : null;
    loading = item.file
      ? decodeImage(item.file)
      : url ? fetchImage(url) : Promise.reject(new Error("post sem imagem"));
    const mine = loading;
    // falhou (sem internet...): a próxima tentativa abre de novo
    loading.catch(() => {
      if (sources.get(item.key) === mine) sources.delete(item.key);
    });
  }
  sources.set(item.key, loading);
  while (sources.size > SOURCES_KEPT) sources.delete(sources.keys().next().value as string);
  return loading;
}

/** Enquadramento salvo da imagem, como texto ("auto" = encaixe automático). */
function framingOf(item: Item): string {
  const saved = state.framings.get(item.key);
  return saved ? framingKey(saved) : "auto";
}

async function cropFor(item: Item): Promise<Raster> {
  const key = framingOf(item);
  const cached = crops.get(item.key);
  if (cached?.framing === key) return cached.raster;
  const source = await loadSource(item);
  const saved = state.framings.get(item.key);
  // sem enquadramento salvo (não passou pela tela de enquadrar): encaixe automático
  const framing = saved ? rounded(saved) : fitFraming(source.width, source.height);
  if (!framing) throw new Error("imagem pequena demais");
  const cropped = await renderInBackground(source, framing.pos, framing.size, BORDA_POS);
  crops.set(item.key, { framing: key, raster: cropped });
  return cropped;
}

const built: PngFile[] = [];
/** links "Baixar" da geração atual (navegador): liberados quando ela é refeita */
const downloadUrls: string[] = [];
/** post do Danbooru de cada custom pronta (fotos do celular não têm) */
const builtPosts = new Map<PngFile, number>();

/** Posts do Danbooru destas customs (fotos do celular não têm). */
function postIdsOf(files: PngFile[]): number[] {
  return files.map((file) => builtPosts.get(file)).filter((id): id is number => id !== undefined);
}

/** As customs foram usadas (enviadas/compartilhadas): o ★ Auto não as escolhe de novo. */
function markBuiltUsed(files: PngFile[]): void {
  markUsed(postIdsOf(files));
}

/** Para a geração em andamento e descarta as customs prontas (cor, estilo ou imagens mudaram). */
function dropBuilt(): number {
  built.length = 0;
  builtPosts.clear();
  return ++generation;
}

async function buildAll(grid: HTMLElement): Promise<void> {
  const run = dropBuilt();
  const list = items();
  const names = customFileNames(list.map((item) => item.name));
  for (const url of downloadUrls.splice(0)) URL.revokeObjectURL(url);
  // recortes de imagens que saíram da seleção não servem mais
  const keys = new Set(list.map((item) => item.key));
  for (const key of crops.keys()) if (!keys.has(key)) crops.delete(key);
  let borderMasks: BorderMasks;
  try {
    borderMasks = await masks();
  } catch (error) {
    // sem as bordas nada é gerado: mostra o motivo em vez de ficar "Na fila" para sempre
    if (run !== generation) return;
    const message = `Falhou: ${(error as Error).message}`;
    for (const card of grid.children) card.replaceChildren(h("p.hint", {}, message));
    setBuildStatus(`${message}. Toque em Voltar e entre de novo para tentar outra vez.`);
    return;
  }
  for (const [index, item] of list.entries()) {
    if (run !== generation) return; // trocou cor/estilo no meio: recomeçou
    setBuildStatus(`Gerando ${index + 1} de ${list.length}...`);
    const card = grid.children[index] as HTMLElement;
    try {
      const cropped = await cropFor(item);
      const custom = applyBorder(cropped, state.style, state.color, borderMasks);
      const png = new Blob([(await encodeInBackground(custom)) as BlobPart], { type: "image/png" });
      if (run !== generation) return;
      const file = { name: names[index], png };
      built.push(file);
      if (item.post) builtPosts.set(file, item.post.id);
      const canvas = h("canvas", { width: custom.width, height: custom.height });
      canvas.getContext("2d")?.putImageData(new ImageData(custom.data, custom.width, custom.height), 0, 0);
      // no app Android não existe download: abre o menu de compartilhar do sistema
      const save = isNativeApp()
        ? h("button.link", { type: "button", onclick: () => void shareFiles([file]) }, "Compartilhar")
        : h("a", { href: downloadUrls[downloadUrls.push(URL.createObjectURL(png)) - 1], download: file.name }, "Baixar");
      card.replaceChildren(canvas, save);
    } catch (error) {
      card.replaceChildren(h("p.hint", {}, `Falhou: ${(error as Error).message}`));
    }
  }
  setBuildStatus(`${built.length} de ${list.length} custom(s) prontas.`);
}

async function shareFiles(pngs: PngFile[]): Promise<void> {
  if (!pngs.length) {
    notice.show("Nenhuma custom pronta ainda.", "error");
    return;
  }
  if (isNativeApp()) {
    try {
      await shareNative(pngs);
      markBuiltUsed(pngs);
    } catch (error) {
      // fechar o menu sem escolher também cai aqui: só avisa se for outra coisa
      const message = (error as Error).message ?? "";
      if (!/cancel/i.test(message)) notice.show(`Não foi possível compartilhar: ${message}`, "error");
    }
    return;
  }
  const files = pngs.map((b) => new File([b.png], b.name, { type: "image/png" }));
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title: "Customs" });
      markBuiltUsed(pngs);
      return;
    } catch (error) {
      if ((error as Error).name === "AbortError") return; // fechou o menu de compartilhar
    }
  }
  markBuiltUsed(pngs);
  for (const file of files) {
    const url = URL.createObjectURL(file);
    h("a", { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000); // o download já começou
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/** Cores prontas, sem repetir a que tem dois nomes: [cor, nome]. */
const PALETTE = [...Object.entries(rules.colors).reduce(
  (names, [name, hex]) => names.set(hex, names.has(hex) ? `${names.get(hex)} / ${name}` : name),
  new Map<string, string>(),
)];

/** Faixa de cores da borda: as prontas e, no fim, a personalizada. */
function colorSwatches(onChange: () => void): { row: HTMLElement; pick: (color: string) => void } {
  const pick = (color: string) => {
    state.color = color;
    store.set("color", color);
    mark();
    onChange();
  };
  const presets = PALETTE.map(([hex, name]) => h("button.swatch", {
    type: "button", "aria-label": name, title: name, style: `--swatch:${hex}`, dataset: { color: hex },
    onclick: () => pick(hex),
  }));
  const customColor = h("input", { type: "color", "aria-label": "Cor personalizada", oninput: () => pick(customColor.value) });
  const custom = h("label.swatch.any", { title: "Cor personalizada" }, customColor);
  const mark = () => {
    let known = false;
    for (const preset of presets) {
      const on = preset.dataset.color === state.color;
      known ||= on;
      preset.classList.toggle("on", on);
      preset.setAttribute("aria-pressed", String(on));
    }
    custom.classList.toggle("on", !known);
    custom.style.setProperty("--swatch", state.color);
    customColor.value = state.color;
  };
  mark();
  const row = h("div.swatches", { role: "group", "aria-label": "Cor da borda" }, ...presets, custom);
  // a escolhida pode estar fora da parte visível da faixa
  const reveal = () => {
    const on = row.querySelector<HTMLElement>(".on");
    if (on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  };
  requestAnimationFrame(reveal);
  return {
    row,
    pick: (color) => {
      pick(color);
      reveal();
    },
  };
}

/** Cor e estilo da borda (enquadrar e gerar). `pick` troca a cor por código (conta-gotas). */
function borderControls(onChange: () => void): { swatches: HTMLElement; style: HTMLElement; pick: (color: string) => void } {
  const { row, pick } = colorSwatches(onChange);
  const styleSelect = h("select", {
    onchange: () => {
      state.style = styleSelect.value as BorderStyle;
      store.set("style", state.style);
      onChange();
    },
  }, ...Object.entries(rules.styles).map(([key, label]) => h("option", { value: key, selected: key === state.style }, label)));
  return { swatches: row, style: h("label.field", {}, "Estilo", styleSelect), pick };
}

// ── Enquadrar ───────────────────────────────────────────────────────────

/** Só a borda (225x350, transparente no meio), na cor e estilo atuais. */
function borderOverlay(borderMasks: BorderMasks): Raster {
  return applyBorder(createRaster(rules.border.width, rules.border.height), state.style, state.color, borderMasks);
}

const framingHistory = createFramingHistory();

/** A dica dos gestos aparece nas primeiras vezes que a tela abre; trocar de imagem não conta. */
const GESTURE_HINT_TIMES = 3;
let gestureHint = false;

function openedFraming(): void {
  const times = store.get<number>("gestureHints", 0);
  gestureHint = times < GESTURE_HINT_TIMES;
  if (gestureHint) store.set("gestureHints", times + 1);
}

function frameView(): HTMLElement {
  const list = items();
  state.editIndex = Math.max(0, Math.min(state.editIndex, list.length - 1));
  const item = list[state.editIndex];
  const source = loadSource(item);
  const editor = createEditor({
    source,
    framing: state.framings.get(item.key) ?? null,
    overlay: createRaster(rules.border.width, rules.border.height),
    onChange: (framing, sameGesture) => {
      const previous = state.framings.get(item.key);
      // sem anterior é o encaixe automático ao abrir a imagem: não há para onde voltar
      if (previous && !sameGesture && framingKey(previous) !== framingKey(framing)) framingHistory.push(item.key, previous);
      undo.disabled = !framingHistory.has(item.key);
      state.framings.set(item.key, framing);
      scheduleSave();
    },
    onError: (message) => notice.show(message, "error"),
  });
  const undo = h("button.button", {
    type: "button", disabled: !framingHistory.has(item.key),
    onclick: () => {
      const previous = framingHistory.pop(item.key);
      undo.disabled = !framingHistory.has(item.key);
      if (!previous) return;
      state.framings.set(item.key, previous);
      editor.show(previous);
      scheduleSave();
    },
  }, "Desfazer");
  const refreshOverlay = () => void masks()
    .then((m) => editor.setOverlay(borderOverlay(m)))
    .catch((error: Error) => {
      if (editor.element.isConnected) notice.show(`A borda não apareceu: ${error.message}.`, "error");
    });
  refreshOverlay();
  // deixa a próxima pronta (cabem duas abertas: SOURCES_KEPT); se falhar, ela é baixada ao abrir
  const next = list[state.editIndex + 1];
  if (next) {
    source.then(() => {
      if (editor.element.isConnected) void loadSource(next).catch(() => {});
    }, () => {});
  }
  const border = borderControls(refreshOverlay);
  const setPicking = (on: boolean) => {
    pickButton.textContent = on ? "Cancelar" : "Pegar cor";
    pickButton.setAttribute("aria-pressed", String(on));
    editor.pickColor(on ? (color) => {
      setPicking(false);
      border.pick(color);
    } : null);
  };
  const pickButton = h("button.button", {
    type: "button", "aria-pressed": "false", title: "Usar na borda uma cor da imagem",
    onclick: () => setPicking(pickButton.getAttribute("aria-pressed") !== "true"),
  }, "Pegar cor");
  const go = (delta: number) => {
    state.editIndex += delta;
    render();
  };
  return h("section.view.framing", {},
    h("header.bar", {},
      h("button.icon", { type: "button", "aria-label": "Voltar", onclick: () => history.back() }, "←"),
      h("div.title", {}, h("strong", {}, `Enquadrar · ${state.editIndex + 1} de ${list.length}`),
        gestureHint ? h("span.hint", {}, "Arraste para mover · dois dedos para zoom · toque duplo para encaixar") : null)),
    editor.element,
    h("div.toolbar", {},
      h("div.colors", {}, border.swatches, pickButton),
      border.style,
      h("button.button", { type: "button", onclick: () => editor.fit() }, "Encaixar"),
      undo),
    h("nav.pager", {},
      h("button.button", { type: "button", disabled: state.editIndex <= 0, onclick: () => go(-1) }, "◀ Anterior"),
      h("span", {}, `${state.editIndex + 1}/${list.length}`),
      h("button.button", { type: "button", disabled: state.editIndex >= list.length - 1, onclick: () => go(1) }, "Próxima ▶")),
    h("footer.actions", {},
      h("button.button.primary.wide", { type: "button", onclick: () => navigate("gerar") }, `Gerar customs (${list.length})`)));
}

// ── Gerar (continuação) ─────────────────────────────────────────────────

let building: Promise<void> = Promise.resolve();

/** Arrastar no seletor de cor muda a cor dezenas de vezes por segundo: gera quando ela parar. */
const REBUILD_DELAY_MS = 200;

/** Espera a geração mais recente (trocar cor/estilo no meio começa outra). */
async function latestBuild(): Promise<void> {
  for (;;) {
    const current = building;
    await current;
    if (current === building) return;
  }
}

let saving = false;

/** Salva na galeria todas as customs desta tela, uma por vez; para na primeira falha. */
async function saveAll(): Promise<void> {
  if (saving) return;
  saving = true;
  try {
    notice.show("Terminando de gerar as customs...", "progress");
    await latestBuild();
    if (currentView() !== "gerar") return; // saiu da tela: a geração parou no meio
    const files = [...built];
    if (!files.length) {
      notice.show("Nenhuma custom pronta para salvar.", "error");
      return;
    }
    const ids = files.map((file) => builtPosts.get(file)); // antes: uma geração nova limpa o mapa
    let saved = 0;
    let problem = "";
    for (const file of files) {
      if (currentView() === "gerar") notice.show(`Salvando ${saved + 1} de ${files.length}...`, "progress");
      try {
        await saveToGallery(file);
        saved++;
      } catch (error) {
        problem = (error as Error).message || "falha ao gravar";
        break;
      }
    }
    markUsed(ids.slice(0, saved).filter((id): id is number => id !== undefined));
    if (problem) notice.show(`${saved} de ${files.length} customs salvas na galeria. Parou: ${problem}.`, "error");
    else notice.show(`${plural(saved, "custom salva", "customs salvas")} na galeria, em Imagens › CustomMaker.`);
  } finally {
    saving = false;
  }
}

function itemsKey(): string {
  return items().map((item) => item.key).join("|");
}

/** Partes da tela de Gerar aberta agora (o envio continua mesmo saindo dela). */
let uploadUi: { result: HTMLElement; button: HTMLButtonElement } | null = null;

/** Mostra o estado do envio na tela de Gerar, se ela estiver aberta. */
function showUpload(scroll = false): void {
  if (!uploadUi?.result.isConnected) return;
  const upload = state.upload?.items === itemsKey() ? state.upload : null;
  uploadUi.button.textContent = upload?.running ? "Cancelar envio" : "Enviar ao ImgChest";
  uploadUi.button.classList.toggle("danger", Boolean(upload?.running));
  uploadUi.result.replaceChildren(upload && !upload.running ? uploadResult(upload.title, upload.links, upload.errors) : "");
  if (scroll && upload && !upload.running) uploadUi.result.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** A tela aberta é a de Gerar destas imagens? (o envio continua fora dela) */
function showingUpload(upload: UploadState): boolean {
  return currentView() === "gerar" && upload.items === itemsKey();
}

function uploadProgress(upload: UploadState, text: string): void {
  upload.progress = text;
  if (showingUpload(upload)) notice.show(text, "progress");
}

const openSettings = { label: "Abrir configurações", onClick: () => navigate("config") };

async function sendToImgChest(title: string): Promise<void> {
  const controller = new AbortController();
  const upload: UploadState = { items: itemsKey(), title, links: [], errors: [], running: controller, progress: "" };
  state.upload = upload;
  saveNow(); // se o app fechar no meio, o envio aparece como interrompido
  showUpload();
  uploadProgress(upload, "Terminando de gerar as customs para enviar...");
  let outcome: Parameters<typeof notice.show>;
  try {
    await latestBuild(); // termina de gerar (a geração mais recente) antes de enviar
    const sending = [...built];
    const ids = postIdsOf(sending); // antes: uma geração nova no meio do envio limpa o mapa
    if (!sending.length) throw new Error("nenhuma custom pronta para enviar.");
    uploadProgress(upload, `Enviando ${sending.length} custom(s) ao ImgChest...`);
    const { links, errors } = await uploadCustoms(sending, title, settings.token, {
      signal: controller.signal,
      onProgress: (done, total) => uploadProgress(upload, `Enviando ao ImgChest: ${done} de ${total}...`),
    });
    if (links.length) markUsed(ids);
    Object.assign(upload, { links, errors });
    outcome = controller.signal.aborted
      ? ["Envio cancelado.", "info"]
      : errors.length
        ? ["O envio teve erros: veja o resultado no fim da tela.", "error"]
        : ["Pronto! Copie o comando e cole no Discord.", "info"];
  } catch (error) {
    const message = error instanceof ImgChestAuthError ? error.message : `Falhou: ${(error as Error).message}`;
    upload.errors = [message];
    outcome = [message, "error", error instanceof ImgChestAuthError ? openSettings : undefined];
  }
  upload.running = null;
  saveNow();
  showUpload(true);
  if (showingUpload(upload)) notice.show(...outcome);
}

/** Resultado do envio: o comando $ai (em partes de até 2000 caracteres) com botão de copiar. */
function uploadResult(title: string, links: string[], errors: string[]): HTMLElement {
  const copyButton = (label: string, text: string) => {
    const button: HTMLButtonElement = h("button.button", {
      type: "button",
      onclick: async () => {
        try {
          await copyText(text);
          button.textContent = "Copiado ✓";
        } catch {
          button.textContent = "Não deu para copiar: segure o texto";
        }
      },
    }, label);
    return button;
  };
  const commands = links.length ? mudaeCommands(title, links) : [];
  return h("div.upload-result", {},
    links.length ? h("p", {}, `${links.length} imagem(ns) enviada(s). Cole no Discord:`) : null,
    ...commands.map((command, i) => h("div.command", {},
      h("pre", {}, command),
      copyButton(commands.length > 1 ? `Copiar comando ${i + 1} de ${commands.length}` : "Copiar comando", command))),
    links.length ? copyButton("Copiar só os links", links.join("\n")) : null,
    ...errors.map((error) => h("p.error", {}, error)));
}

function generateView(): HTMLElement {
  const list = items();
  const grid = h("div.customs", {}, ...list.map(() => h("figure.custom", {}, h("p.hint.waiting", {}, "Na fila..."))));
  const rebuild = () => {
    building = buildAll(grid);
  };
  const rebuildSoon = () => {
    const run = dropBuilt();
    // o envio espera por `building`: durante a pausa também, para não sair com a cor antiga
    building = new Promise((resolve) => setTimeout(resolve, REBUILD_DELAY_MS))
      .then(() => (run === generation ? buildAll(grid) : undefined));
  };
  const border = borderControls(rebuildSoon);
  const typed = [state.draft, state.upload].find((saved) => saved?.items === itemsKey());
  const titleInput = h("input", {
    type: "text", value: typed?.title ?? suggestedTitle(),
    placeholder: "Nome do personagem no Mudae", autocapitalize: "words", enterkeyhint: "send",
    oninput: () => {
      state.draft = { items: itemsKey(), title: titleInput.value };
      scheduleSave();
    },
  });
  const result = h("div", {});
  const sendButton: HTMLButtonElement = h("button.button.primary", {
    type: "button",
    onclick: () => {
      if (state.upload?.running && state.upload.items === itemsKey()) {
        state.upload.running.abort(); // o botão virou "Cancelar envio"
        return;
      }
      const title = titleInput.value.trim();
      if (!title) {
        notice.show("Digite o nome da custom (o mesmo nome do personagem no Mudae).", "error");
        titleInput.focus();
        return;
      }
      if (!settings.token) {
        notice.show("Falta o token do ImgChest.", "error", openSettings);
        return;
      }
      if (state.upload?.running) {
        notice.show("Ainda há um envio de outras imagens no ar: aguarde ele terminar.", "error");
        return;
      }
      void sendToImgChest(title);
    },
  }, "Enviar ao ImgChest");

  const view = h("section.view", {},
    h("header.bar", {},
      h("button.icon", { type: "button", "aria-label": "Voltar", onclick: () => history.back() }, "←"),
      h("div.title", {}, h("strong", {}, `${list.length} custom(s)`))),
    h("div.toolbar", {}, border.swatches, border.style),
    h("p.hint#status", {}, ""),
    // no navegador o rodapé já tem "Baixar"
    isNativeApp() ? h("button.button.wide.save", { type: "button", onclick: () => void saveAll() }, "Salvar na galeria") : null,
    grid,
    h("section.upload", {},
      h("label.field.wide", {}, "Nome da custom no Mudae", titleInput),
      result),
    h("footer.actions.split", {},
      h("button.button", { type: "button", onclick: () => void shareFiles([...built]) },
        isNativeApp() ? "Compartilhar" : "Baixar"),
      sendButton));
  uploadUi = { result, button: sendButton };
  queueMicrotask(() => {
    rebuild();
    showUpload(); // voltou para a tela: mostra o envio em andamento ou o último resultado
    if (state.upload?.running && showingUpload(state.upload)) notice.show(state.upload.progress, "progress");
  });
  return view;
}

// ── Configurações ───────────────────────────────────────────────────────

function configView(): HTMLElement {
  const token = h("input", {
    type: "password", value: settings.token, placeholder: "cole aqui o token", autocomplete: "off", spellcheck: false,
    // a cada mudança, e não ao sair do campo: colou o token, a confirmação já aparece
    oninput: () => {
      const value = token.value.trim();
      store.set("imgchestToken", value);
      notice.show(value ? "Token salvo neste aparelho." : "Token apagado deste aparelho.");
    },
  });
  const avoid = h("textarea", {
    rows: 4, value: settings.avoidTags, spellcheck: false,
    onchange: () => store.set("avoidTags", avoid.value.split(/\s+/).filter(Boolean).join(" ")),
  });
  const pageSize = h("select", { onchange: () => store.set("pageSize", Number(pageSize.value)) },
    ...[20, 40, 100, 200].map((n) => h("option", { value: n, selected: n === settings.pageSize }, `${n}`)));
  return h("section.view", {},
    h("header.bar", {},
      h("button.icon", { type: "button", "aria-label": "Voltar", onclick: () => history.back() }, "←"),
      h("div.title", {}, h("strong", {}, "Configurações"))),
    h("section.settings", {},
      h("label.field.wide", {}, "Token do ImgChest", token),
      h("p.hint", {}, "Pegue em imgchest.com › Settings › API. Fica salvo só neste aparelho e só é enviado ao ImgChest."),
      h("div.toolbar", {},
        h("button.button", {
          type: "button",
          onclick: () => {
            token.type = token.type === "password" ? "text" : "password";
          },
        }, "Mostrar/ocultar"),
        h("button.button", {
          type: "button",
          onclick: () => {
            token.value = "";
            store.set("imgchestToken", "");
            notice.show("Token apagado deste aparelho.");
          },
        }, "Esquecer token")),
      // o resto é da busca, que só existe no app
      ...(isNativeApp() ? [
        h("label.field.wide", {}, "Tags que o ★ Auto evita", avoid),
        h("p.hint", {}, "Pesam contra, não excluem. Questionável e explícito ficam sempre de fora. Vazio: não evita nenhuma."),
        h("button.button", {
          type: "button",
          onclick: () => {
            avoid.value = rules.scorer.defaultAvoidTags;
            store.set("avoidTags", null);
          },
        }, "Voltar à lista padrão"),
        h("label.field.wide", {}, "Resultados por página", pageSize),
        h("p.hint", {}, "Mais resultados dão mais candidatos ao ★ Auto em uma página só.")] : [])));
}

// ── Montagem ────────────────────────────────────────────────────────────

const scroll = createScrollMemory();

function render(): void {
  if (["gerar", "enquadrar"].includes(currentView()) && !items().length) history.replaceState(null, "", "#busca");
  // página recarregada em Escolher: sem busca nenhuma, não há grade para mostrar
  if (currentView() === "escolher" && !state.tags) history.replaceState(null, "", "#busca");
  if (currentView() === "escolhidas" && !state.selected.size) history.replaceState(null, "", "#busca");
  const view = currentView();
  if (view === "escolher" && state.gridPending) {
    state.gridPending = false;
    void runSearch(state.page); // já desenha a tela
    return;
  }
  if (view === "escolher" || view === "enquadrar" || view === "gerar") state.lastView = view;
  if (scroll.beforeRender()) {
    notice.clear(); // tela nova: o aviso era da anterior
    if (view === "enquadrar") openedFraming();
  }
  if (view !== "gerar") generation++; // saiu da tela: para de gerar
  const screens: Record<View, () => HTMLElement> = {
    busca: searchView,
    escolher: chooseView,
    escolhidas: pickedView,
    enquadrar: frameView,
    gerar: generateView,
    config: configView,
  };
  root.replaceChildren(screens[view]());
  notice.element.classList.toggle("above-actions", root.querySelector(".actions") !== null);
  // outra página ou outra busca é outro conteúdo, mesmo sem trocar de tela
  scroll.afterRender(view === "escolher" ? `escolher:${state.searchId}:${state.page}` : view);
  scheduleSave();
  promptUpdate();
}

export function startApp(): void {
  root.after(notice.element);
  window.addEventListener("hashchange", render);
  // erro não tratado em qualquer tela: aparece na faixa de avisos (no celular não há console)
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason as Error | undefined;
    if (reason?.name !== "AbortError") notice.show(`Erro inesperado: ${reason?.message ?? String(event.reason)}`, "error");
  });
  window.addEventListener("error", (event) => notice.show(`Erro inesperado: ${event.message}`, "error"));
  if (isNativeApp()) {
    handleBackButton();
    void lookForUpdate();
    window.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void lookForUpdate();
    });
  }
  // saiu do app ou trocou de aba: pode ser a última chance de gravar
  window.addEventListener("visibilitychange", saveNow);
  window.addEventListener("pagehide", saveNow);
  state.resume = readSession(store.get<unknown>("session", null));
  if (state.resume?.upload) state.upload = { ...state.resume.upload, running: null, progress: "" };
  const params = new URLSearchParams(location.search);
  // ?q=tags abre já buscando (links de busca); ?auto=N roda o ★ Auto em seguida
  const query = isNativeApp() ? params.get("q") : null;
  render();
  if (query) {
    state.search.query = query;
    void startSearch().then(() => {
      const auto = Number(params.get("auto"));
      if (auto > 0) {
        state.autoCount = Math.trunc(auto);
        void runAuto();
      }
    });
  }
}
