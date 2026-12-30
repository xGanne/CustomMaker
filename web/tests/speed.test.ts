// @vitest-environment happy-dom
/** Trabalho que o app não repete: grade, próxima imagem e cor da borda (rede e render simulados). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";

const rede = vi.hoisted(() => ({ searchPosts: vi.fn(), fetchImage: vi.fn(), applyBorder: vi.fn(), uploadCustoms: vi.fn() }));
// a busca só existe no app Android
vi.mock("../src/core/network", () => ({ isNativeApp: () => true, danbooruBase: () => "https://exemplo" }));
vi.mock("../src/core/danbooru", async (original) => ({ ...(await original<object>()), searchPosts: rede.searchPosts }));
vi.mock("../src/core/imgchest", async (original) => ({ ...(await original<object>()), uploadCustoms: rede.uploadCustoms }));
vi.mock("../src/core/images", () => ({ fetchImage: rede.fetchImage, decodeImage: rede.fetchImage }));
vi.mock("../src/core/render-client", () => ({
  renderInBackground: () => Promise.resolve({ width: 225, height: 350, data: new Uint8ClampedArray(4) }),
  encodeInBackground: () => Promise.resolve(new Uint8Array(1)),
}));
vi.mock("../src/core/borders", () => ({ loadMasks: () => ({}), applyBorder: rede.applyBorder }));

const post = (id: number): Post => ({ id, rating: "g", file_ext: "jpg", file_url: `https://exemplo/${id}.jpg`, preview_file_url: "" });
const imagem = { width: 1000, height: 1500, data: new Uint8ClampedArray(4) };
const pausa = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = <T extends HTMLElement>(css: string) => document.querySelector<T>(css);
const cards = () => [...document.querySelectorAll<HTMLElement>(".card")];
const achar = (texto: RegExp) => [...document.querySelectorAll("button")].find((b) => texto.test(b.textContent ?? ""))!;
async function tocar(texto: RegExp): Promise<void> {
  achar(texto).click();
  await pausa();
}
const ouvintes: [string, EventListener][] = [];
const ouvir = window.addEventListener.bind(window);
window.addEventListener = ((tipo: string, fn: EventListener) => {
  ouvintes.push([tipo, fn]);
  ouvir(tipo, fn);
}) as typeof window.addEventListener;

beforeEach(async () => {
  for (const [tipo, fn] of ouvintes.splice(0)) window.removeEventListener(tipo, fn);
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem("custommaker:imgchestToken", '"exemplo"');
  history.replaceState(null, "", "#busca");
  document.body.innerHTML = '<main id="app"></main>';
  rede.searchPosts.mockReset().mockResolvedValue(Array.from({ length: 40 }, (_, i) => post(i + 1)));
  rede.fetchImage.mockReset().mockResolvedValue(imagem);
  rede.applyBorder.mockReset().mockImplementation((raster: unknown) => raster);
  rede.uploadCustoms.mockReset().mockResolvedValue({ links: ["https://img/1"], errors: [] });
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(new ArrayBuffer(8))));
  const { startApp } = await import("../src/ui/app");
  startApp();
  const campo = $<HTMLInputElement>("input[type=search]")!;
  campo.value = "hatsune_miku";
  campo.dispatchEvent(new Event("input"));
  await tocar(/^Buscar$/);
});

describe("marcar uma miniatura", () => {
  it("muda só o card, o contador e os botões", async () => {
    const antes = cards();
    antes[3].click();
    antes[5].click();
    expect(cards().every((card, i) => card === antes[i])).toBe(true);
    expect(antes.map((card) => card.getAttribute("aria-pressed")).filter((v) => v === "true")).toHaveLength(2);
    expect(antes[3].querySelectorAll(".tick")).toHaveLength(1);
    expect(achar(/^Escolhidas \(2\)/)).toBeDefined();
    expect(achar(/^Enquadrar/).textContent).toBe("Enquadrar (2)");
    expect(achar(/^Enquadrar/).disabled).toBe(false);
    antes[3].click();
    expect(antes[3].querySelector(".tick")).toBeNull();
    await tocar(/^Limpar$/);
    expect(cards()[5]).toBe(antes[5]);
    expect(document.querySelector('.card[aria-pressed="true"], .tick')).toBeNull();
    expect(achar(/^Enquadrar/).disabled).toBe(true);
    expect(achar(/^Limpar$/).disabled).toBe(true);
  });
});

async function enquadrar(quantas: number): Promise<void> {
  cards().slice(0, quantas).forEach((_, i) => cards()[i].click());
  await tocar(/^Enquadrar/);
}
const baixadas = () => rede.fetchImage.mock.calls.map(([url]) => Number(/(\d+)\.jpg/.exec(url)![1]));

describe("próxima imagem", () => {
  it("é baixada enquanto a atual está na tela, uma só à frente", async () => {
    await enquadrar(4);
    expect(baixadas()).toEqual([1, 2]);
    await tocar(/^Próxima/);
    expect(baixadas()).toEqual([1, 2, 3]); // a 2 já estava aberta
  });

  it("só começa depois que a atual abriu", async () => {
    let abrir: (imagem: unknown) => void = () => {};
    rede.fetchImage.mockReturnValueOnce(new Promise((resolve) => (abrir = resolve)));
    await enquadrar(3);
    expect(baixadas()).toEqual([1]);
    abrir(imagem);
    await pausa();
    expect(baixadas()).toEqual([1, 2]);
  });

  it("falhou antes da hora: não avisa, e é baixada de novo ao abrir", async () => {
    rede.fetchImage.mockResolvedValueOnce(imagem).mockRejectedValueOnce(new Error("sem internet"));
    await enquadrar(2);
    expect($("#aviso:not([hidden])")).toBeNull();
    await tocar(/^Próxima/);
    expect(baixadas()).toEqual([1, 2, 2]);
    expect($(".stage-hint")).toBeNull();
  });
});

describe("cor personalizada em Gerar", () => {
  const arrastarCor = async () => {
    const cor = $<HTMLInputElement>("input[type=color]")!;
    for (const valor of ["#110000", "#220000", "#330000", "#440000"]) {
      cor.value = valor;
      cor.dispatchEvent(new Event("input"));
      await pausa(30);
    }
  };
  const cores = () => rede.applyBorder.mock.calls.map((chamada) => chamada[2]);
  beforeEach(async () => {
    await enquadrar(2);
    await tocar(/^Gerar/);
    await pausa(60);
    rede.applyBorder.mockClear();
  });

  it("um arrasto inteiro gera uma vez, com a última cor", async () => {
    await arrastarCor();
    await pausa(350);
    expect(cores()).toEqual(["#440000", "#440000"]);
    expect($("#status")!.textContent).toContain("2 de 2");
  });

  it("enviar logo depois de mudar espera as customs com a cor nova", async () => {
    await arrastarCor();
    await tocar(/^Enviar/);
    expect(rede.uploadCustoms).not.toHaveBeenCalled();
    await pausa(400);
    expect(cores()).toEqual(["#440000", "#440000"]);
    expect(rede.uploadCustoms.mock.calls[0][0]).toHaveLength(2);
  });

  it("sair da tela logo depois de mudar não gera nada", async () => {
    await arrastarCor();
    location.hash = "config";
    await pausa(350);
    expect(cores()).toEqual([]);
  });
});
