// @vitest-environment happy-dom
/** Textos, site no navegador, versão nova e galeria, com o app inteiro montado (Android e rede simulados). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";

const celular = vi.hoisted(() => ({ app: true, versao: "1.0.16", salvar: vi.fn(), searchPosts: vi.fn() }));
vi.mock("../src/core/network", () => ({ isNativeApp: () => celular.app, danbooruBase: () => "https://exemplo" }));
vi.mock("../src/core/danbooru", async (original) => ({ ...(await original<object>()), searchPosts: celular.searchPosts }));
vi.mock("../src/core/images", () => {
  const imagem = () => Promise.resolve({ width: 1000, height: 1500, data: new Uint8ClampedArray(4) });
  return { fetchImage: imagem, decodeImage: imagem };
});
vi.mock("../src/core/render-client", () => ({
  renderInBackground: () => Promise.resolve({ width: 225, height: 350, data: new Uint8ClampedArray(4) }),
  encodeInBackground: () => Promise.resolve(new Uint8Array(1)),
}));
vi.mock("../src/core/borders", () => ({ loadMasks: () => ({}), applyBorder: (raster: unknown) => raster }));
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(), exitApp: vi.fn(), getInfo: () => Promise.resolve({ version: celular.versao }) },
}));
vi.mock("@capacitor/core", async (original) => ({
  ...(await original<object>()),
  registerPlugin: () => ({ save: celular.salvar }),
}));

const post = (id: number): Post => ({
  id, rating: "g", file_ext: "jpg", image_width: 1000, image_height: 1500, file_url: `https://exemplo/${id}.jpg`, preview_file_url: "",
  tag_string: "1girl solo", tag_string_character: "miku", fav_count: 90,
});
const pausa = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = <T extends HTMLElement>(css: string) => document.querySelector<T>(css);
const texto = () => $("#app")!.textContent ?? "";
const aviso = () => $("#aviso:not([hidden]) .notice-text")?.textContent ?? "";
const achar = (rotulo: string | RegExp) => [...document.querySelectorAll("button")].find((b) =>
  typeof rotulo === "string" ? b.textContent === rotulo : rotulo.test(b.textContent ?? ""));
async function tocar(rotulo: string | RegExp): Promise<void> {
  const botao = achar(rotulo);
  if (!botao) throw new Error(`não achei o botão ${rotulo}`);
  botao.click();
  await pausa();
}
async function ir(tela: string): Promise<void> {
  history.replaceState(null, ""); // a entrada nova nasce sem estado, como no navegador
  location.hash = tela;
  await pausa();
}

const ouvintes: [string, EventListener][] = [];
const ouvir = window.addEventListener.bind(window);
window.addEventListener = ((tipo: string, fn: EventListener) => {
  ouvintes.push([tipo, fn]);
  ouvir(tipo, fn);
}) as typeof window.addEventListener;

async function abrir(): Promise<void> {
  window.dispatchEvent(new Event("pagehide")); // o app anterior não grava mais nada depois
  for (const [tipo, fn] of ouvintes.splice(0)) window.removeEventListener(tipo, fn);
  vi.resetModules();
  history.replaceState(null, "", "#busca");
  document.body.innerHTML = '<main id="app"></main>';
  const { startApp } = await import("../src/ui/app");
  startApp();
  await pausa();
}
async function gerar(quantas: number): Promise<void> {
  const campo = $<HTMLInputElement>("input[type=search]")!;
  campo.value = "hatsune_miku";
  campo.dispatchEvent(new Event("input"));
  await tocar("Buscar");
  [...document.querySelectorAll<HTMLElement>(".card")].slice(0, quantas).forEach((card) => card.click());
  await ir("gerar");
  await pausa(40);
}

const pedidos = vi.fn();
beforeEach(async () => {
  window.dispatchEvent(new Event("pagehide"));
  localStorage.clear();
  Object.assign(celular, { app: true, versao: "1.0.16" });
  celular.salvar.mockReset().mockResolvedValue({});
  celular.searchPosts.mockReset().mockResolvedValue(Array.from({ length: 40 }, (_, i) => post(i + 1)));
  pedidos.mockReset().mockImplementation(() => Promise.resolve(new Response(new ArrayBuffer(8))));
  vi.stubGlobal("fetch", (url: string) => pedidos(String(url)));
});

describe("textos", () => {
  it("Gerar não mostra tempos nem explicação longa", async () => {
    await abrir();
    await gerar(2);
    expect($("#status")!.textContent).toBe("2 de 2 custom(s) prontas.");
    expect($(".title .hint")).toBeNull();
  });

  it("a dica dos gestos aparece só nas primeiras vezes que Enquadrar abre", async () => {
    await abrir();
    await gerar(3);
    const dica = () => texto().includes("toque duplo");
    for (let vez = 1; vez <= 3; vez++) {
      await ir("escolher");
      await ir("enquadrar");
      expect(dica()).toBe(true);
      await tocar(/^Próxima/); // a mesma vez: a dica continua
      expect(dica()).toBe(true);
    }
    await ir("escolher");
    await ir("enquadrar");
    expect(dica()).toBe(false);
  });

  it("o aviso do Auto fala do botão que existe", async () => {
    await abrir();
    await gerar(0);
    await ir("escolher");
    await tocar("Escolher");
    await pausa(60);
    expect(aviso()).toContain("toque em Enquadrar");
    expect(aviso()).not.toContain("Gerar");
  });
});

describe("site no navegador", () => {
  beforeEach(async () => {
    celular.app = false;
    await abrir();
  });

  it("oferece as fotos e o app, e não uma busca que não funciona", async () => {
    expect($("input[type=search]")).toBeNull();
    expect($(".button.primary input[type=file]")).toBeTruthy();
    expect($<HTMLAnchorElement>("a.button")!.href).toMatch(/releases\/download\/android-teste\/CustomMaker\.apk$/);
    await ir("config");
    expect(texto()).toContain("Token do ImgChest");
    expect(texto()).not.toContain("★ Auto");
  });

  it("link de busca (?q=) abre a tela inicial, sem erro", async () => {
    history.replaceState(null, "", "?q=hatsune_miku#busca");
    await abrir();
    history.replaceState(null, "", location.pathname);
    expect(celular.searchPosts).not.toHaveBeenCalled();
    expect(aviso()).toBe("");
  });
});

describe("versão nova do app", () => {
  const publicada = (versao: string) => pedidos.mockImplementation((url: string) => Promise.resolve(
    url.includes("api.github.com")
      ? new Response(JSON.stringify({ body: `APK assinado, versão ${versao}, do commit abc1234. Para instalar...` }))
      : new Response(new ArrayBuffer(8))));
  const consultas = () => pedidos.mock.calls.filter(([url]) => url.includes("api.github.com")).length;

  const janela = () => $<HTMLDialogElement>("dialog[open]");
  const passouOPrazo = () => localStorage.setItem("custommaker:update",
    JSON.stringify({ ...JSON.parse(localStorage.getItem("custommaker:update")!), checkedAt: 1 }));

  it("ao abrir, a janela leva direto ao arquivo da versão nova", async () => {
    publicada("1.0.20");
    await abrir();
    expect(janela()!.textContent).toContain("1.0.20");
    const link = janela()!.querySelector("a")!;
    expect(link.href).toMatch(/CustomMaker\.apk$/);
    link.addEventListener("click", (evento) => evento.preventDefault()); // o teste não navega
    link.click();
    expect(janela()).toBeNull();
    await abrir(); // baixou mas ainda não instalou: lembra de novo
    expect(janela()).toBeTruthy();
  });

  it("Agora não: a janela só volta na versão seguinte, e o cartão continua na tela inicial", async () => {
    publicada("1.0.20");
    await abrir();
    await tocar("Agora não");
    expect(janela()).toBeNull();
    await abrir();
    expect(janela()).toBeNull();
    expect($<HTMLAnchorElement>(".update a")!.href).toMatch(/CustomMaker\.apk$/);
    passouOPrazo();
    publicada("1.0.21");
    await abrir();
    expect(janela()!.textContent).toContain("1.0.21");
  });

  it("voltar ao app consulta de novo, sem interromper quem está trabalhando", async () => {
    publicada("1.0.16");
    await abrir();
    await gerar(1);
    passouOPrazo();
    publicada("1.0.20");
    window.dispatchEvent(new Event("visibilitychange"));
    await pausa();
    expect(janela()).toBeNull(); // está em Gerar
    await ir("busca");
    expect(janela()!.textContent).toContain("1.0.20");
    await tocar("Agora não");
    await ir("config");
    await ir("busca");
    expect(janela()).toBeNull();
  });

  it("não consulta de novo em seguida, e sem internet vale o que já se sabe", async () => {
    publicada("1.0.20");
    await abrir();
    await abrir();
    expect(consultas()).toBe(1);
    passouOPrazo();
    pedidos.mockImplementation(() => Promise.reject(new Error("sem internet")));
    await abrir();
    expect(janela()).toBeTruthy();
  });

  it("o botão voltar do Android fecha a janela em vez de sair do app", async () => {
    const { App } = await import("@capacitor/app");
    publicada("1.0.20");
    await abrir();
    const [, aoVoltar] = vi.mocked(App.addListener).mock.calls.at(-1) as unknown as [string, (e: { canGoBack: boolean }) => void];
    aoVoltar({ canGoBack: false });
    expect(janela()).toBeNull();
    expect(App.exitApp).not.toHaveBeenCalled();
  });

  it("mesma versão, mais antiga, sem internet ou resposta estranha: nada aparece", async () => {
    for (const versao of ["1.0.16", "1.0.9", "sem número"]) {
      localStorage.clear();
      publicada(versao);
      await abrir();
      expect($(".update")).toBeNull();
      expect(janela()).toBeNull();
    }
    localStorage.clear();
    pedidos.mockImplementation(() => Promise.reject(new Error("sem internet")));
    await abrir();
    expect($(".update")).toBeNull();
    expect(aviso()).toBe("");
  });

  it("no site não consulta nada", async () => {
    celular.app = false;
    publicada("1.0.20");
    await abrir();
    expect(consultas()).toBe(0);
  });

  it("o texto que o CI publica tem a versão no formato que o app lê", async () => {
    const { publishedVersion } = await import("../src/core/update");
    const { readFileSync } = await import("node:fs");
    const ci = readFileSync("../.github/workflows/android.yml", "utf-8");
    const notas = /notes="(.*)"/.exec(ci)![1].replace("${{ github.run_number }}", "42");
    expect(publishedVersion(notas)).toBe("1.0.42");
  });
});

describe("salvar na galeria", () => {
  const nomes = () => celular.salvar.mock.calls.map(([arquivo]) => arquivo.name);

  it("salva todas, avisa onde estão e conta como usadas", async () => {
    await abrir();
    await gerar(3);
    await tocar("Salvar na galeria");
    await pausa(40);
    expect(nomes()).toEqual(["1_custom.png", "2_custom.png", "3_custom.png"]);
    expect(aviso()).toContain("3 customs salvas");
    await ir("escolher");
    expect(document.querySelectorAll(".used")).toHaveLength(3);
  });

  it("parou no meio: diz quantas foram salvas e por quê", async () => {
    celular.salvar.mockResolvedValueOnce({}).mockRejectedValue(new Error("sem espaço"));
    await abrir();
    await gerar(3);
    await tocar("Salvar na galeria");
    await pausa(40);
    expect(nomes()).toHaveLength(2);
    expect(aviso()).toContain("1 de 3");
    expect(aviso()).toContain("sem espaço");
  });

  it("toque repetido não salva em dobro", async () => {
    await abrir();
    await gerar(2);
    achar("Salvar na galeria")!.click();
    achar("Salvar na galeria")!.click();
    await pausa(60);
    expect(nomes()).toHaveLength(2);
  });

  it("no site o botão não aparece (lá existe Baixar)", async () => {
    celular.app = false;
    await abrir();
    const campo = $<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(campo, "files", { value: [new File(["x"], "a.png")] });
    campo.dispatchEvent(new Event("change"));
    await pausa();
    await ir("gerar");
    expect(achar("Salvar na galeria")).toBeUndefined();
    expect(achar("Baixar")).toBeDefined();
  });
});
