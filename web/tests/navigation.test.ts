// @vitest-environment happy-dom
/** Rolagem, avisos e o caminho até o token, com o app inteiro montado (rede simulada). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";

const rede = vi.hoisted(() => ({ searchPosts: vi.fn(), uploadCustoms: vi.fn() }));
// a busca só existe no app Android
vi.mock("../src/core/network", () => ({ isNativeApp: () => true, danbooruBase: () => "https://exemplo" }));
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
const aviso = () => $("#aviso:not([hidden])")?.textContent ?? "";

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

async function abrirGerar(): Promise<void> {
  await abrirResultados();
  $(".card")!.click();
  await avancar(/^Enquadrar/);
  await avancar(/^Gerar/);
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
  vi.stubGlobal("fetch", () => Promise.reject(new Error("sem internet")));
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

describe("avisos", () => {
  it("falta de título e página que falhou aparecem na faixa, até dispensar", async () => {
    await abrirResultados();
    rede.searchPosts.mockRejectedValueOnce(new Error("caiu"));
    await tocar("Próxima →");
    expect(aviso()).toContain("caiu");
    await tocar("Dispensar aviso");
    expect(aviso()).toBe("");
  });

  it("aviso de uma tela não segue para a outra", async () => {
    await abrirGerar();
    await tocar("Enviar ao ImgChest");
    expect(aviso()).toContain("token do ImgChest");
    await voltar();
    expect(aviso()).not.toContain("token do ImgChest");
  });

  it("busca sem resultado fica escrita na própria tela", async () => {
    rede.searchPosts.mockResolvedValueOnce([]);
    await abrirResultados();
    expect($(".view")!.textContent).toContain("Nenhum resultado");
  });

  it("compartilhar sem nenhuma custom pronta responde", async () => {
    await abrirGerar();
    await tocar("Compartilhar");
    expect(aviso()).toContain("Nenhuma custom pronta");
  });

  it("confirmação some sozinha; erro fica", async () => {
    const { createNotice } = await import("../src/ui/notice");
    vi.useFakeTimers();
    try {
      const notice = createNotice();
      notice.show("Token salvo.");
      vi.advanceTimersByTime(20_000);
      expect(notice.element.hidden).toBe(true);
      notice.show("Falhou.", "error");
      vi.advanceTimersByTime(60_000);
      expect(notice.element.hidden).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("token do ImgChest", () => {
  it("o aviso abre as Configurações, e voltar mantém o título digitado", async () => {
    await abrirGerar();
    const titulo = () => $<HTMLInputElement>(".upload input")!;
    titulo().value = "Miku da neve";
    titulo().dispatchEvent(new Event("input"));
    await tocar("Enviar ao ImgChest");
    expect(aviso()).toContain("token do ImgChest");
    await avancar("Abrir configurações");
    const token = $<HTMLInputElement>("input[type=password]")!;
    token.value = " exemplo ";
    token.dispatchEvent(new Event("input"));
    expect(aviso()).toContain("Token salvo");
    expect(JSON.parse(localStorage.getItem("custommaker:imgchestToken")!)).toBe("exemplo");
    await voltar();
    expect(titulo().value).toBe("Miku da neve");
    expect(document.querySelectorAll(".custom")).toHaveLength(1);
  });

  it("enviar sem nenhuma custom gerada avisa e não envia", async () => {
    localStorage.setItem("custommaker:imgchestToken", '"exemplo"');
    await abrirGerar();
    await tocar("Enviar ao ImgChest");
    expect(aviso()).toContain("nenhuma custom pronta");
    expect(rede.uploadCustoms).not.toHaveBeenCalled();
  });
});
