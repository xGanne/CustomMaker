// @vitest-environment happy-dom
/** Rolagem entre telas, com o app inteiro montado (rede simulada). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";

const rede = vi.hoisted(() => ({ searchPosts: vi.fn(), uploadCustoms: vi.fn() }));
vi.mock("../src/core/danbooru", async (original) => ({ ...(await original<object>()), searchPosts: rede.searchPosts }));
vi.mock("../src/core/imgchest", async (original) => ({ ...(await original<object>()), uploadCustoms: rede.uploadCustoms }));
vi.mock("../src/core/images", () => ({
  fetchImage: () => Promise.reject(new Error("sem internet")),
  decodeImage: () => Promise.reject(new Error("sem internet")),
}));

const posts = (page: number) =>
  Array.from({ length: 40 }, (_, i) => ({ id: page * 1000 + i, rating: "g", preview_file_url: "" }) as unknown as Post);
const pausa = () => new Promise((resolve) => setTimeout(resolve, 20));
const $ = <T extends HTMLElement>(css: string) => document.querySelector<T>(css);

function botao(texto: string | RegExp): HTMLButtonElement {
  const achado = [...document.querySelectorAll("button")].find((b) =>
    typeof texto === "string" ? b.textContent === texto || b.getAttribute("aria-label") === texto : texto.test(b.textContent ?? ""));
  if (!achado) throw new Error(`não achei o botão ${texto}`);
  return achado;
}

async function tocar(texto: string | RegExp): Promise<void> {
  botao(texto).click();
  await pausa();
}

/** O happy-dom não tem histórico de verdade: volta à entrada anterior como o navegador faz. */
const entradas: { hash: string; state: unknown }[] = [];
async function voltar(): Promise<void> {
  const { hash, state } = entradas.pop()!;
  history.replaceState(state, "", hash);
  window.dispatchEvent(new Event("hashchange"));
  await pausa();
}
async function avancar(texto: string | RegExp): Promise<void> {
  entradas.push({ hash: location.hash || "#busca", state: history.state });
  history.replaceState(null, ""); // a entrada nova nasce sem estado, como no navegador
  await tocar(texto);
}

async function abrirResultados(): Promise<void> {
  const campo = $<HTMLInputElement>("input[type=search]")!;
  campo.value = "hatsune_miku";
  campo.dispatchEvent(new Event("input"));
  await avancar("Buscar");
}

/** Cada teste monta um app novo: os ouvintes do anterior saem, senão ele também reagiria. */
const ouvintes: [string, EventListener][] = [];
const ouvir = window.addEventListener.bind(window);
window.addEventListener = ((tipo: string, fn: EventListener) => {
  ouvintes.push([tipo, fn]);
  ouvir(tipo, fn);
}) as typeof window.addEventListener;

beforeEach(async () => {
  for (const [tipo, fn] of ouvintes.splice(0)) window.removeEventListener(tipo, fn);
  vi.resetModules();
  entradas.length = 0;
  localStorage.clear();
  history.replaceState(null, "", "#busca");
  document.body.innerHTML = '<main id="app"></main>';
  window.scrollTo(0, 0);
  rede.searchPosts.mockReset().mockImplementation((_tags: string, page: number) => Promise.resolve(posts(page)));
  rede.uploadCustoms.mockReset();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const { startApp } = await import("../src/ui/app");
  startApp();
});

describe("rolagem", () => {
  it("página nova abre no topo; marcar uma imagem não mexe", async () => {
    await abrirResultados();
    window.scrollTo(0, 900);
    $(".card")!.click();
    expect(window.scrollY).toBe(900);
    await tocar("Próxima →");
    expect($(".title .hint")!.textContent).toContain("página 2");
    expect(window.scrollY).toBe(0);
  });

  it("página que falhou mantém o lugar", async () => {
    await abrirResultados();
    window.scrollTo(0, 900);
    rede.searchPosts.mockRejectedValueOnce(new Error("sem internet"));
    await tocar("Próxima →");
    expect(window.scrollY).toBe(900);
  });

  it("tela nova abre no topo e voltar devolve o ponto da grade", async () => {
    await abrirResultados();
    $(".card")!.click();
    window.scrollTo(0, 700);
    await avancar(/^Enquadrar/);
    expect(window.scrollY).toBe(0);
    window.scrollTo(0, 150);
    await voltar();
    expect($(".grid")).toBeTruthy();
    expect(window.scrollY).toBe(700);
  });
});
