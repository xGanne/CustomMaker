/** Site instalável: o service worker de verdade (src/sw.js) com cache e rede simulados. */
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "https://exemplo.github.io/CustomMaker/";
type Pedido = { url: string; method: string; mode?: string };
const guardados = new Map<string, Map<string, string>>();
const rede = vi.fn();

function ligar(versao: string) {
  const ouvintes = new Map<string, (evento: unknown) => void>();
  const self = { addEventListener: (tipo: string, fn: (evento: unknown) => void) => ouvintes.set(tipo, fn), registration: { scope: SITE } };
  const caches = {
    open: async (nome: string) => {
      if (!guardados.has(nome)) guardados.set(nome, new Map());
      const cache = guardados.get(nome)!;
      return {
        addAll: async (pedidos: Pedido[]) => pedidos.forEach(({ url }) => cache.set(url, `${versao}:${url}`)),
        match: async (pedido: Pedido | string) => cache.get(new URL(typeof pedido === "string" ? pedido : pedido.url, SITE).href),
      };
    },
    keys: async () => [...guardados.keys()],
    delete: async (nome: string) => guardados.delete(nome),
  };
  class Request {
    url: string;
    constructor(arquivo: string) {
      this.url = new URL(arquivo, SITE).href;
    }
  }
  const fonte = readFileSync("src/sw.js", "utf-8").replace("__VERSION__", versao)
    .replace('["__FILES__"]', JSON.stringify(["index.html", "assets/a.js", "generated/m.bin"]));
  new Function("self", "caches", "fetch", "Request", "Response", fonte)(self, caches, rede, Request, { error: () => "erro" });
  const esperar = async (tipo: string) => {
    let fim: unknown;
    ouvintes.get(tipo)!({ waitUntil: (p: unknown) => (fim = p) });
    await fim;
  };
  return {
    instalar: () => esperar("install"),
    ativar: () => esperar("activate"),
    /** undefined = o service worker não se mete neste pedido */
    pedir: (caminho: string, extra: Partial<Pedido> = {}) => {
      let resposta: Promise<unknown> | undefined;
      const request = { url: new URL(caminho, SITE).href, method: "GET", ...extra };
      ouvintes.get("fetch")!({ request, respondWith: (p: Promise<unknown>) => (resposta = p) });
      return resposta;
    },
  };
}
const abrir = { mode: "navigate" };

beforeEach(() => {
  guardados.clear();
  rede.mockReset().mockImplementation(async (pedido: Pedido) => `rede:${pedido.url}`);
});

describe("site instalado", () => {
  it("sem internet abre a versão guardada, com qualquer endereço da página", async () => {
    const sw = ligar("v1");
    await sw.instalar();
    rede.mockRejectedValue(new Error("sem internet"));
    expect(await sw.pedir("", abrir)).toBe(`v1:${SITE}index.html`);
    expect(await sw.pedir("?q=x", abrir)).toBe(`v1:${SITE}index.html`);
    expect(await sw.pedir("generated/m.bin")).toBe(`v1:${SITE}generated/m.bin`);
    expect(await sw.pedir("nao-existe.png")).toBe("erro");
  });

  it("com internet a página vem da rede: ninguém fica preso na versão antiga", async () => {
    const sw = ligar("v1");
    await sw.instalar();
    expect(await sw.pedir("", abrir)).toBe(`rede:${SITE}`);
    expect(await sw.pedir("generated/m.bin")).toBe(`rede:${SITE}generated/m.bin`);
    expect(await sw.pedir("assets/a.js")).toBe(`v1:${SITE}assets/a.js`); // nome muda com o conteúdo
    expect(await sw.pedir("assets/nova.js")).toBe(`rede:${SITE}assets/nova.js`);
  });

  it("rede lenta: depois de 4 segundos abre a guardada", async () => {
    vi.useFakeTimers();
    try {
      const sw = ligar("v1");
      await sw.instalar();
      rede.mockReturnValue(new Promise(() => {}));
      const resposta = sw.pedir("", abrir);
      await vi.advanceTimersByTimeAsync(4100);
      expect(await resposta).toBe(`v1:${SITE}index.html`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("versão nova apaga só os guardados deste site", async () => {
    await ligar("v1").instalar();
    guardados.set("outro-projeto", new Map());
    const novo = ligar("v2");
    await novo.instalar();
    await novo.ativar();
    expect([...guardados.keys()].sort()).toEqual(["custommaker-v2", "outro-projeto"]);
  });

  it("envio ao ImgChest e outros sites passam direto", () => {
    const sw = ligar("v1");
    expect(sw.pedir("https://api.imgchest.com/v1/post", { method: "POST" })).toBeUndefined();
    expect(sw.pedir("https://exemplo.github.io/OutroSite/")).toBeUndefined();
  });

  it("os ícones do manifest existem", () => {
    const { icons } = JSON.parse(readFileSync("public/manifest.webmanifest", "utf-8")) as { icons: { src: string }[] };
    for (const { src } of icons) expect(existsSync(`public/${src}`)).toBe(true);
  });
});
