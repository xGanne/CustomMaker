// @vitest-environment happy-dom
/** Conta-gotas de Enquadrar: a cor sai do pixel da imagem que está sob o dedo. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BORDA_POS, type Framing } from "../src/core/framing";
import { createRaster, pixelHex } from "../src/core/raster";
import { rules } from "../src/core/rules";
import { createEditor, type Editor } from "../src/ui/editor";

// palco do tamanho exato da borda + margem: 1 px da tela = 1 px da custom
const LARGURA = rules.border.width + 48;
const ALTURA = rules.border.height + 48;

/** 100x100: metade esquerda vermelha, direita azul. */
const imagem = createRaster(100, 100);
for (let i = 0; i < 100 * 100; i++) imagem.data.set(i % 100 < 50 ? [220, 30, 40, 255] : [1, 2, 200, 255], i * 4);

let editor: Editor;
let mudou: ReturnType<typeof vi.fn<(framing: Framing, sameGesture: boolean) => void>>;
let pegou: ReturnType<typeof vi.fn<(color: string) => void>>;
/** dedo em (x, y) da imagem, que está no canto da borda com o dobro do tamanho */
const dedo = (tipo: string, x: number, y: number, pointerId = 1) =>
  editor.element.dispatchEvent(new PointerEvent(tipo, { clientX: 24 + x * 2 + 1, clientY: 24 + y * 2 + 1, pointerId }));
const lupa = () => editor.element.querySelector<HTMLElement>(".loupe")!;

beforeEach(async () => {
  mudou = vi.fn<(framing: Framing, sameGesture: boolean) => void>();
  pegou = vi.fn<(color: string) => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly avisar: () => void) {}
    observe() { this.avisar(); }
  });
  vi.stubGlobal("ImageData", class {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, LARGURA, ALTURA));
  HTMLElement.prototype.setPointerCapture = () => {};
  editor = createEditor({
    source: Promise.resolve(imagem),
    framing: { pos: [...BORDA_POS], size: [200, 200] },
    overlay: createRaster(1, 1),
    onChange: mudou,
  });
  await new Promise((resolve) => setTimeout(resolve));
});

describe("conta-gotas", () => {
  it("lê o pixel; fora da imagem não há cor", () => {
    expect(pixelHex(imagem, 49.9, 0)).toBe("#dc1e28");
    expect(pixelHex(imagem, 50, 99)).toBe("#0102c8");
    expect(pixelHex(imagem, -0.1, 0)).toBeNull();
    expect(pixelHex(imagem, 0, 100)).toBeNull();
  });

  it("a lupa segue o dedo e soltar entrega a cor, sem mover a imagem", () => {
    editor.pickColor(pegou);
    dedo("pointerdown", 10, 10);
    expect(lupa().textContent).toBe("#DC1E28");
    dedo("pointermove", 50, 10);
    expect(lupa().textContent).toBe("#0102C8");
    dedo("pointerup", 50, 10);
    expect(pegou.mock.calls).toEqual([["#0102c8"]]);
    expect(lupa().hidden).toBe(true);
    expect(mudou).not.toHaveBeenCalled();
    // desligou sozinho: arrastar volta a mover a imagem
    dedo("pointerdown", 10, 10);
    dedo("pointermove", 40, 10);
    dedo("pointerup", 40, 10);
    expect(pegou).toHaveBeenCalledTimes(1);
    expect(mudou).toHaveBeenCalledTimes(1);
  });

  it("soltar fora da imagem, ou o sistema tirar o dedo, não escolhe e continua ligado", () => {
    editor.pickColor(pegou);
    dedo("pointerdown", 10, 10);
    dedo("pointermove", 10, 120);
    expect(lupa().hidden).toBe(true);
    dedo("pointerup", 10, 120);
    dedo("pointerdown", 10, 10);
    dedo("pointercancel", 10, 10);
    expect(pegou).not.toHaveBeenCalled();
    dedo("pointerdown", 10, 10);
    dedo("pointerup", 10, 10);
    expect(pegou).toHaveBeenCalledWith("#dc1e28");
  });

  it("dois dedos dão zoom em vez de escolher", () => {
    editor.pickColor(pegou);
    dedo("pointerdown", 10, 10, 1);
    dedo("pointerdown", 40, 10, 2);
    dedo("pointermove", 60, 10, 2);
    dedo("pointerup", 60, 10, 2);
    dedo("pointermove", 20, 10, 1);
    dedo("pointerup", 20, 10, 1);
    expect(pegou).not.toHaveBeenCalled();
    expect(mudou).toHaveBeenCalledTimes(1);
  });

  it("cancelar desliga a lupa", () => {
    editor.pickColor(pegou);
    editor.pickColor(null);
    dedo("pointerdown", 10, 10);
    expect(lupa().hidden).toBe(true);
  });
});
