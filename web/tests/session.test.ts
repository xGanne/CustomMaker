// @vitest-environment happy-dom
/** Continuar de onde parou: o formato salvo e o app fechado e aberto de novo (rede simulada). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Post } from "../src/core/danbooru";
import { packSession, readSession, UPLOAD_INTERRUPTED, type SessionData } from "../src/core/session";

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
  encodeInBackground: () => Promise.resolve(new Uint8Array(1)),
  renderInBackground: () => Promise.resolve({ width: 225, height: 350, data: new Uint8ClampedArray(225 * 350 * 4) }),
}));
vi.mock("../src/core/borders", () => ({ loadMasks: () => ({}), applyBorder: (raster: unknown) => raster }));

const post = (id: number): Post => ({
  id, rating: "g", file_ext: "jpg", image_width: 1000, image_height: 1500,
  file_url: `https://exemplo/${id}.jpg`, preview_file_url: "", tag_string: "muitas tags que o app nao usa depois",
});

const dados = (): SessionData => ({
  search: { query: "hatsune_miku", rating: "Geral", sort: "Mais recentes", portraitOnly: true },
  tags: "hatsune_miku rating:g",
  page: 3,
  posts: [post(7), post(2)],
  origins: new Map([[7, "hatsune_miku"], [2, "kagamine_rin"]]),
  photos: 0,
  framings: new Map([["post:7", { pos: [-3.5, 4], size: [300, 450] }], ["post:99", { pos: [0, 0], size: [1, 1] }]]),
  editIndex: 1,
  view: "enquadrar",
  draft: { items: "post:7|post:2", title: "Miku" },
  upload: { items: "post:7|post:2", title: "Miku", links: ["https://img/1"], errors: [], running: false },
});
const idaEVolta = (session: SessionData) => readSession(JSON.parse(JSON.stringify(packSession(session))));

describe("formato da sessão", () => {
  it("ida e volta mantém a ordem, os ajustes e o envio; guarda só o que o app usa", () => {
    const lida = idaEVolta(dados())!;
    expect(lida.posts.map((p) => p.id)).toEqual([7, 2]);
    expect(lida.posts[0].file_url).toBe("https://exemplo/7.jpg");
    expect(lida.posts[0].tag_string).toBeUndefined();
    expect([...lida.framings]).toEqual([["post:7", { pos: [-3.5, 4], size: [300, 450] }]]);
    const { posts: _p, framings: _f, ...resto } = dados();
    expect(lida).toMatchObject(resto);
  });

  it("nada escolhido e nada enviado: não há o que salvar", () => {
    expect(packSession({ ...dados(), posts: [], upload: null })).toBeNull();
  });

  it("envio no ar vira interrompido, nunca concluído", () => {
    const lida = idaEVolta({ ...dados(), upload: { ...dados().upload!, links: [], running: true } })!;
    expect(lida.upload).toMatchObject({ running: false, links: [], errors: [UPLOAD_INTERRUPTED] });
  });

  it("outra versão e dados corrompidos são ignorados", () => {
    const salvo = packSession(dados()) as Record<string, unknown>;
    expect(readSession({ ...salvo, version: 0 })).toBeNull();
    for (const lixo of [null, 3, "x", [], {}, { version: salvo.version }, { ...salvo, posts: "x", upload: 4 }]) {
      expect(readSession(lixo)).toBeNull();
    }
  });

  it("um pedaço estragado não derruba o resto", () => {
    const salvo = packSession(dados()) as Record<string, unknown>;
    const lida = readSession({
      ...salvo, posts: [null, { id: "x" }, { id: 7, file_url: 5 }], page: -2, view: "outra", editIndex: "a",
      search: { query: 1, rating: "nada" }, draft: { title: 3 }, origins: [4, ["x", 1]], upload: { title: "Miku", links: [1] },
      framings: [["post:7", { pos: [null, 1], size: [1, 1] }], 5],
    })!;
    expect(lida.posts).toEqual([{ id: 7 }]);
    expect(lida).toMatchObject({ page: 1, view: "escolher", editIndex: 0, draft: null, upload: null });
    expect(lida.search).toMatchObject({ query: "", rating: "Geral" });
    expect(lida.framings.size).toBe(0);
    expect([...lida.origins]).toEqual([[7, ""]]);
  });

  it("sessão de antes da bandeja: as imagens são todas da última busca", () => {
    const { origins: _o, ...salvo } = packSession(dados()) as Record<string, unknown>;
    expect([...readSession(salvo)!.origins.values()]).toEqual(["hatsune_miku", "hatsune_miku"]);
  });
});

// ── o app fechado e aberto de novo ────────────────────────────────────────

const pausa = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = <T extends HTMLElement>(css: string) => document.querySelector<T>(css);
const achar = (texto: string | RegExp) => [...document.querySelectorAll("button")].find((b) =>
  typeof texto === "string" ? b.textContent === texto : texto.test(b.textContent ?? ""));
async function tocar(texto: string | RegExp): Promise<void> {
  const botao = achar(texto);
  if (!botao) throw new Error(`não achei o botão ${texto}`);
  botao.click();
  await pausa();
}

const ouvintes: [string, EventListener][] = [];
const ouvir = window.addEventListener.bind(window);
window.addEventListener = ((tipo: string, fn: EventListener) => {
  ouvintes.push([tipo, fn]);
  ouvir(tipo, fn);
}) as typeof window.addEventListener;

async function abrir(hash = "#busca"): Promise<void> {
  for (const [tipo, fn] of ouvintes.splice(0)) window.removeEventListener(tipo, fn);
  vi.resetModules();
  history.replaceState(null, "", hash);
  document.body.innerHTML = '<main id="app"></main>';
  const { startApp } = await import("../src/ui/app");
  startApp();
  await pausa();
}
/** O Android tira o app da memória: só o que já foi gravado sobra. */
async function fecharEAbrir(hash?: string): Promise<void> {
  await pausa(450);
  await abrir(hash);
}
async function buscar(): Promise<void> {
  const campo = $<HTMLInputElement>("input[type=search]")!;
  campo.value = "hatsune_miku";
  campo.dispatchEvent(new Event("input"));
  await tocar("Buscar");
}
async function marcar(quantas: number): Promise<void> {
  for (let i = 0; i < quantas; i++) document.querySelectorAll<HTMLElement>(".card")[i].click();
  await pausa();
}
const onde = () => $(".picture")!.style.transform + $(".picture")!.style.width;
function zoom(): void {
  const roda = new WheelEvent("wheel", { deltaY: -300, cancelable: true });
  Object.defineProperties(roda, { clientX: { value: 100 }, clientY: { value: 90 } }); // o happy-dom não preenche
  $(".stage")!.dispatchEvent(roda);
}

beforeEach(async () => {
  await pausa(350); // gravação atrasada do teste anterior
  localStorage.clear();
  localStorage.setItem("custommaker:imgchestToken", '"exemplo"');
  rede.searchPosts.mockReset().mockImplementation((_tags: string, page: number) =>
    Promise.resolve(Array.from({ length: 40 }, (_, i) => post(page * 1000 + i))));
  rede.uploadCustoms.mockReset().mockResolvedValue({ links: ["https://img/1", "https://img/2"], errors: [] });
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(new ArrayBuffer(8))));
  await abrir();
});

describe("desfazer no enquadramento", () => {
  const toque = (tipo: string, x: number, y = 100) => {
    const evento = new Event(tipo);
    Object.defineProperties(evento, { pointerId: { value: 1 }, clientX: { value: x }, clientY: { value: y } });
    $(".stage")!.dispatchEvent(evento);
  };
  const arrastar = (de: number, ate: number) => {
    toque("pointerdown", de);
    for (let x = de; x <= ate; x += 5) toque("pointermove", x);
    toque("pointerup", ate);
  };
  const desfazer = () => achar("Desfazer")!;
  beforeEach(async () => {
    await buscar();
    await marcar(2);
    await tocar(/^Enquadrar/);
    $(".stage")!.setPointerCapture = () => {};
  });

  it("sem ajuste, não há o que desfazer", () => {
    expect(desfazer().disabled).toBe(true);
  });

  it("o toque duplo reencaixa, e Desfazer devolve o ajuste; o arrasto inteiro é um passo", async () => {
    const encaixe = onde();
    arrastar(100, 160);
    const ajuste = onde();
    expect(ajuste).not.toBe(encaixe);
    for (let i = 0; i < 2; i++) {
      toque("pointerdown", 100);
      toque("pointerup", 100);
    }
    expect(onde()).toBe(encaixe);
    desfazer().click();
    expect(onde()).toBe(ajuste);
    desfazer().click();
    expect(onde()).toBe(encaixe);
    expect(desfazer().disabled).toBe(true);
  });

  it("Encaixar o que já está encaixado não vira um passo", async () => {
    await tocar("Encaixar");
    expect(desfazer().disabled).toBe(true);
  });

  it("cada imagem tem os seus passos, mesmo trocando de imagem", async () => {
    arrastar(100, 160);
    await tocar("Próxima ▶");
    expect(desfazer().disabled).toBe(true);
    await tocar("◀ Anterior");
    expect(desfazer().disabled).toBe(false);
  });
});

describe("reabrir o app", () => {
  it("primeira vez: nada a continuar", () => {
    expect($(".resume")).toBeNull();
  });

  it("fechado em Enquadrar: volta com a seleção, a imagem e o ajuste", async () => {
    await buscar();
    await marcar(3);
    await tocar(/^Enquadrar/);
    await tocar("Próxima ▶");
    const encaixe = onde();
    zoom();
    const ajuste = onde();
    expect(ajuste).not.toBe(encaixe);
    await fecharEAbrir("#enquadrar");
    expect($(".resume")!.textContent).toContain("3 imagens");
    await tocar("Continuar");
    expect($(".title")!.textContent).toContain("2 de 3");
    expect(onde()).toBe(ajuste);
  });

  it("grava na hora ao sair do app", async () => {
    await buscar();
    await marcar(1);
    window.dispatchEvent(new Event("visibilitychange"));
    await abrir();
    expect($(".resume")!.textContent).toContain("1 imagem");
  });

  it("voltar de Enquadrar mostra a grade da mesma página, com as marcadas", async () => {
    await buscar();
    await tocar("Próxima →");
    await marcar(2);
    await tocar(/^Enquadrar/);
    await fecharEAbrir();
    await tocar("Continuar");
    rede.searchPosts.mockClear();
    location.hash = "escolher"; // o happy-dom não tem histórico de verdade
    await pausa();
    expect(rede.searchPosts.mock.calls[0][1]).toBe(2);
    expect(document.querySelectorAll('.card[aria-pressed="true"]')).toHaveLength(2);
  });

  it("sem internet ao continuar: explica e deixa tentar de novo", async () => {
    await buscar();
    await marcar(2);
    await fecharEAbrir();
    rede.searchPosts.mockRejectedValueOnce(new Error("sem internet"));
    await tocar("Continuar");
    expect($(".view")!.textContent).toContain("sem internet");
    expect(achar(/^Enquadrar \(2\)/)!.disabled).toBe(false);
    await tocar("Tentar de novo");
    expect(document.querySelectorAll(".card")).toHaveLength(40);
  });

  it("começar de novo apaga o que estava salvo", async () => {
    await buscar();
    await marcar(1);
    await fecharEAbrir();
    await tocar("Começar de novo");
    expect($(".resume")).toBeNull();
    await fecharEAbrir();
    expect($(".resume")).toBeNull();
  });

  it("buscar sem escolher nada não apaga o que estava salvo", async () => {
    await buscar();
    await marcar(2);
    await fecharEAbrir();
    await buscar();
    await fecharEAbrir();
    expect($(".resume")!.textContent).toContain("2 imagens");
  });

  it("o último comando continua disponível, na tela inicial e em Gerar", async () => {
    await buscar();
    await marcar(1);
    await tocar(/^Enquadrar/);
    await tocar(/^Gerar/);
    await tocar("Enviar ao ImgChest");
    await pausa(100);
    expect($(".command")!.textContent).toContain("$ai Hatsune Miku");
    await fecharEAbrir();
    expect($(".resume .command")!.textContent).toContain("$ai Hatsune Miku");
    await tocar("Continuar");
    expect($(".upload .command")!.textContent).toContain("https://img/2");
  });

  it("fechado no meio do envio: avisa que foi interrompido", async () => {
    rede.uploadCustoms.mockReturnValue(new Promise(() => {}));
    await buscar();
    await marcar(1);
    await tocar(/^Enquadrar/);
    await tocar(/^Gerar/);
    await tocar("Enviar ao ImgChest");
    await fecharEAbrir();
    expect($(".resume")!.textContent).toContain("Envio interrompido");
    expect($(".resume .command")).toBeNull();
  });

  it("fotos do celular: avisa que precisam ser escolhidas de novo", async () => {
    const campo = $<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(campo, "files", { value: [new File(["x"], "a.png"), new File(["y"], "b.png")] });
    campo.dispatchEvent(new Event("change"));
    await fecharEAbrir();
    expect($(".resume")!.textContent).toContain("2 fotos do celular");
    expect(achar("Continuar")).toBeUndefined();
    await tocar("Dispensar");
    expect($(".resume")).toBeNull();
  });
});
