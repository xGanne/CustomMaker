// @vitest-environment happy-dom
/** Escolhidas de várias buscas e cores da borda, com o app inteiro montado (rede e render simulados). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";

const rede = vi.hoisted(() => ({ searchPosts: vi.fn(), uploadCustoms: vi.fn() }));
// a busca só existe no app Android
vi.mock("../src/core/network", () => ({ isNativeApp: () => true, danbooruBase: () => "https://exemplo" }));
vi.mock("../src/core/danbooru", async (original) => ({ ...(await original<object>()), searchPosts: rede.searchPosts }));
vi.mock("../src/core/imgchest", async (original) => ({ ...(await original<object>()), uploadCustoms: rede.uploadCustoms }));
vi.mock("../src/core/images", () => {
  const imagem = () => Promise.resolve({ width: 1000, height: 1500, data: new Uint8ClampedArray(4) });
  return { fetchImage: imagem, decodeImage: imagem };
});
vi.mock("../src/core/render-client", () => ({
  renderInBackground: () => Promise.resolve({ width: 225, height: 350, data: new Uint8ClampedArray(4) }),
  encodeInBackground: () => Promise.resolve(new Uint8Array(1)),
}));
vi.mock("../src/core/borders", () => ({ loadMasks: () => ({}), applyBorder: (raster: unknown) => raster }));

/** Miku: posts 1 a 40; Rin: 101 a 140. */
const post = (id: number): Post => ({
  id, rating: "g", file_ext: "jpg", image_width: 1000, image_height: 1500, file_url: `https://exemplo/${id}.jpg`, preview_file_url: "",
});
const pausa = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = <T extends HTMLElement>(css: string) => document.querySelector<T>(css);
const achar = (texto: string | RegExp) => [...document.querySelectorAll("button")].find((b) =>
  typeof texto === "string" ? b.textContent === texto || b.getAttribute("aria-label") === texto : texto.test(b.textContent ?? ""));
async function tocar(texto: string | RegExp): Promise<void> {
  const botao = achar(texto);
  if (!botao) throw new Error(`não achei o botão ${texto}`);
  botao.click();
  await pausa();
}
async function ir(tela: string): Promise<void> {
  location.hash = tela;
  await pausa();
}
async function buscar(tags: string): Promise<void> {
  await ir("busca");
  const campo = $<HTMLInputElement>("input[type=search]")!;
  campo.value = tags;
  campo.dispatchEvent(new Event("input"));
  await tocar("Buscar");
}
const marcar = (...posicoes: number[]) => posicoes.forEach((i) => document.querySelectorAll<HTMLElement>(".card")[i].click());
const aviso = () => $("#aviso:not([hidden]) .notice-text")?.textContent ?? "";

const ouvintes: [string, EventListener][] = [];
const ouvir = window.addEventListener.bind(window);
window.addEventListener = ((tipo: string, fn: EventListener) => {
  ouvintes.push([tipo, fn]);
  ouvir(tipo, fn);
}) as typeof window.addEventListener;

async function abrir(): Promise<void> {
  for (const [tipo, fn] of ouvintes.splice(0)) window.removeEventListener(tipo, fn);
  vi.resetModules();
  history.replaceState(null, "", "#busca");
  document.body.innerHTML = '<main id="app"></main>';
  const { startApp } = await import("../src/ui/app");
  startApp();
  await pausa();
}

beforeEach(async () => {
  window.dispatchEvent(new Event("pagehide")); // o app do teste anterior não grava mais nada depois
  localStorage.clear();
  localStorage.setItem("custommaker:imgchestToken", '"exemplo"');
  rede.searchPosts.mockReset().mockImplementation((tags: string) =>
    Promise.resolve(Array.from({ length: 40 }, (_, i) => post((tags.includes("rin") ? 101 : 1) + i))));
  rede.uploadCustoms.mockReset().mockResolvedValue({ links: ["https://img/1"], errors: [] });
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(new ArrayBuffer(8))));
  await abrir();
});

const ordem = () => [...document.querySelectorAll<HTMLElement>(".pick")].map((item) => Number(item.dataset.id));
const pegar = (id: number) => $(`.pick[data-id="${id}"]`)!.click();
const titulo = () => $<HTMLInputElement>(".upload input")!.value;

describe("escolhidas de várias buscas", () => {
  beforeEach(async () => {
    await buscar("hatsune_miku");
    marcar(0, 1);
  });

  it("busca nova mantém as escolhidas, e a bandeja mostra todas", async () => {
    await buscar("kagamine_rin");
    expect(achar("Enquadrar (2)")).toBeDefined();
    marcar(0);
    await tocar("Escolhidas (3)");
    expect(ordem()).toEqual([1, 2, 101]);
    await tocar("Enquadrar (3)");
    expect($(".title")!.textContent).toContain("1 de 3");
  });

  it("muda a ordem e remove; Desfazer devolve ao mesmo lugar", async () => {
    marcar(2);
    await tocar("Escolhidas (3)");
    expect(achar("Remover")!.disabled).toBe(true); // nada tocado ainda
    pegar(3);
    expect(achar("Depois →")!.disabled).toBe(true);
    await tocar("← Antes");
    expect(ordem()).toEqual([1, 3, 2]);
    await tocar("Primeira");
    expect(ordem()).toEqual([3, 1, 2]);
    expect(achar("← Antes")!.disabled).toBe(true);
    pegar(1);
    await tocar("Remover");
    expect(ordem()).toEqual([3, 2]);
    await tocar("Desfazer");
    expect(ordem()).toEqual([3, 1, 2]);
    await tocar("Enquadrar (3)");
    await tocar(/^Gerar/);
    await tocar("Enviar ao ImgChest");
    await pausa(60);
    expect(rede.uploadCustoms.mock.calls[0][0].map((f: { name: string }) => f.name)).toEqual(
      ["3_custom.png", "1_custom.png", "2_custom.png"]);
  });

  it("remover todas não trava: explica, e Desfazer funciona", async () => {
    await tocar("Escolhidas (2)");
    for (const id of [1, 2]) {
      pegar(id);
      await tocar("Remover");
    }
    expect($(".view")!.textContent).toContain("Nenhuma imagem escolhida");
    expect(achar("Enquadrar (0)")!.disabled).toBe(true);
    await tocar("Desfazer");
    expect(ordem()).toEqual([2]);
  });

  it("Limpar oferece desfazer, sem perder o que foi marcado depois", async () => {
    await tocar("Limpar");
    expect(aviso()).toContain("2 imagens");
    marcar(5);
    await tocar("Desfazer");
    expect(document.querySelectorAll('.card[aria-pressed="true"]')).toHaveLength(3);
    await tocar("Escolhidas (3)");
    expect(ordem()).toEqual([1, 2, 6]);
    expect($("#aviso:not([hidden])")).toBeNull();
  });

  it("só sugere o nome quando todas vieram da mesma busca", async () => {
    await buscar("kagamine_rin");
    await ir("gerar");
    expect(titulo()).toBe("Hatsune Miku"); // as escolhidas são da busca anterior
    await ir("escolher");
    marcar(0);
    await ir("gerar");
    expect(titulo()).toBe("");
  });

  it("a tela inicial leva às escolhidas", async () => {
    await ir("busca");
    await tocar("Ver escolhidas (2)");
    expect(ordem()).toEqual([1, 2]);
  });

  it("depois de enviar, a busca seguinte começa do zero, com desfazer", async () => {
    await ir("gerar");
    await pausa(40);
    await tocar("Enviar ao ImgChest");
    await pausa(60);
    await buscar("kagamine_rin");
    expect(achar("Enquadrar (0)")).toBeDefined();
    expect(aviso()).toContain("já enviadas");
    await tocar("Desfazer");
    expect(achar("Enquadrar (2)")).toBeDefined();
  });

  it("reabrir o app lembra de que busca veio cada uma", async () => {
    await buscar("kagamine_rin");
    marcar(0);
    window.dispatchEvent(new Event("pagehide"));
    await abrir();
    expect($(".resume")!.textContent).toContain("3 imagens escolhidas de 2 buscas");
    await tocar("Continuar");
    await ir("gerar");
    expect(titulo()).toBe("");
  });

  it("bandeja vazia por endereço (página recarregada) volta ao início", async () => {
    window.dispatchEvent(new Event("pagehide"));
    localStorage.clear();
    await abrir();
    await ir("escolhidas");
    expect($("input[type=search]")).toBeTruthy();
  });
});

describe("imagem em tela cheia", () => {
  const janela = () => $<HTMLDialogElement>("dialog.viewer");
  const cartao = (i: number) => document.querySelectorAll<HTMLElement>(".card")[i];
  const dedo = (alvo: HTMLElement, tipo: string, x = 0, y = 0) =>
    alvo.dispatchEvent(new PointerEvent(tipo, { clientX: x, clientY: y, isPrimary: true, button: 0, bubbles: true }));
  const soltar = (alvo: HTMLElement) => {
    dedo(alvo, "pointerup");
    alvo.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
  };
  const segurar = async (alvo: HTMLElement) => {
    dedo(alvo, "pointerdown");
    await pausa(500);
  };
  const posicao = () => janela()!.querySelector(".viewer-info")!.textContent;
  beforeEach(() => buscar("hatsune_miku"));

  it("segurar abre sem marcar; toque rápido só marca", async () => {
    await segurar(cartao(2));
    soltar(cartao(2));
    expect(posicao()).toContain("3 de 40");
    expect(achar("Enquadrar (0)")).toBeDefined();
    janela()!.close();
    expect(janela()).toBeNull();
    dedo(cartao(2), "pointerdown");
    soltar(cartao(2));
    await pausa(500);
    expect(janela()).toBeNull();
    expect(achar("Enquadrar (1)")).toBeDefined();
  });

  it("rolar a página com o dedo na imagem não abre", async () => {
    dedo(cartao(0), "pointerdown");
    dedo(cartao(0), "pointermove", 0, 40);
    await pausa(500);
    dedo(cartao(1), "pointerdown");
    dedo(cartao(1), "pointercancel");
    await pausa(500);
    expect(janela()).toBeNull();
  });

  it("escolher e passar de imagem sem sair da tela cheia", async () => {
    await segurar(cartao(0));
    expect(achar("◀")!.disabled).toBe(true);
    await tocar("Escolher esta");
    const foto = janela()!.querySelector<HTMLElement>(".viewer-picture")!;
    dedo(foto, "pointerdown", 300);
    dedo(foto, "pointerup", 100);
    expect(posicao()).toContain("2 de 40");
    await tocar("Escolher esta");
    await tocar("✓ Escolhida");
    await tocar("◀");
    expect(achar("✓ Escolhida")).toBeDefined();
    janela()!.close();
    expect(achar("Enquadrar (1)")).toBeDefined();
    expect(cartao(0).getAttribute("aria-pressed")).toBe("true");
  });

  it("sem internet a miniatura continua, com o motivo", async () => {
    await segurar(cartao(0));
    const grande = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    await tocar("▶");
    const imagem = grande.mock.contexts.at(-1) as unknown as HTMLImageElement;
    grande.mockRestore();
    imagem.dispatchEvent(new Event("error"));
    expect(janela()!.textContent).toContain("Não foi possível carregar");
    expect(janela()!.querySelectorAll(".viewer-picture img")).toHaveLength(1);
  });

  it("a dica some depois do primeiro uso; sair da tela fecha", async () => {
    expect($("#dica-tela-cheia")).toBeTruthy();
    await segurar(cartao(0));
    expect($("#dica-tela-cheia")).toBeNull();
    await ir("busca");
    expect(janela()).toBeNull();
    await ir("escolher");
    expect($("#dica-tela-cheia")).toBeNull();
  });

  it("nas Escolhidas também abre, sem soltar a imagem escolhida", async () => {
    marcar(0, 1);
    await ir("escolhidas");
    await segurar(cartao(1));
    soltar(cartao(1));
    expect(posicao()).toContain("2 de 2");
    expect(cartao(1).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("cores em bolinhas", () => {
  const marcada = () => [...document.querySelectorAll(".swatch.on")].map((b) => b.getAttribute("aria-label"));
  const seletor = () => $<HTMLInputElement>("input[type=color]")!;
  beforeEach(async () => {
    await buscar("hatsune_miku");
    marcar(0);
    await ir("enquadrar");
  });

  it("escolher marca só uma, e a personalizada acompanha", async () => {
    expect(marcada()).toEqual(["Blue"]);
    await tocar("Red");
    expect(marcada()).toEqual(["Red"]);
    expect($('[aria-label="Red"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(seletor().value).toBe("#f38ba8");
    await ir("gerar");
    expect(marcada()).toEqual(["Red"]);
  });

  it("cor personalizada marca a última bolinha", () => {
    seletor().value = "#123456";
    seletor().dispatchEvent(new Event("input"));
    expect(document.querySelectorAll(".swatch.on")).toHaveLength(1);
    expect($(".swatch.on input[type=color]")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("custommaker:color")!)).toBe("#123456");
  });

  it("cores iguais com dois nomes viram uma bolinha só", () => {
    const cores = [...document.querySelectorAll<HTMLElement>("button.swatch")].map((b) => b.dataset.color);
    expect(new Set(cores).size).toBe(cores.length);
    expect(achar("Green / Lime")).toBeDefined();
  });
});
