/** PNG gerado no Worker: mesmos bytes, e o plano B quando ele não funciona (Worker simulado). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodePng } from "../src/core/png";
import { createRaster } from "../src/core/raster";

const raster = createRaster(37, 23);
for (let i = 0; i < raster.data.length; i++) raster.data[i] = (i * 37 + (i >> 2) * 11) % 256;

/** Liga o cliente ao código de verdade do Worker, no mesmo processo. */
async function ligarWorker(falha = false): Promise<ReturnType<typeof vi.fn>> {
  const enviados = vi.fn();
  const dentro = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: (_: unknown) => {} };
  vi.stubGlobal("self", dentro);
  await import("../src/core/render.worker");
  vi.stubGlobal("Worker", class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    constructor() {
      dentro.postMessage = (data) => this.onmessage?.({ data });
    }
    postMessage(data: unknown): void {
      enviados(data);
      if (falha) queueMicrotask(() => this.onerror?.({ preventDefault: () => {} }));
      else dentro.onmessage?.({ data: structuredClone(data) });
    }
    terminate(): void {}
  });
  return enviados;
}

beforeEach(() => void vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("PNG fora da tela", () => {
  it("sai do Worker com os mesmos bytes, e a custom continua utilizável aqui", async () => {
    const enviados = await ligarWorker();
    const { encodeInBackground } = await import("../src/core/render-client");
    const png = await encodeInBackground(raster);
    expect(enviados).toHaveBeenCalledTimes(1);
    expect(Buffer.from(png).equals(Buffer.from(await encodePng(raster)))).toBe(true);
    expect(raster.data.length).toBe(37 * 23 * 4); // copiada, não transferida
  });

  it("o render e o PNG pedidos juntos não se misturam", async () => {
    await ligarWorker();
    const { encodeInBackground, renderInBackground } = await import("../src/core/render-client");
    const [png, custom] = await Promise.all([
      encodeInBackground(raster), renderInBackground(raster, [0, 0], [225, 350], [0, 0]),
    ]);
    expect(png[1]).toBe(80); // "P" de PNG
    expect([custom.width, custom.height]).toEqual([225, 350]);
  });

  it("Worker que quebrou ou não existe: gera aqui mesmo", async () => {
    const enviados = await ligarWorker(true);
    const quebrado = await import("../src/core/render-client");
    const esperado = Buffer.from(await encodePng(raster));
    expect(Buffer.from(await quebrado.encodeInBackground(raster)).equals(esperado)).toBe(true);
    expect(enviados).toHaveBeenCalledTimes(1);
    vi.resetModules();
    vi.stubGlobal("Worker", undefined);
    const sem = await import("../src/core/render-client");
    expect(Buffer.from(await sem.encodeInBackground(raster)).equals(esperado)).toBe(true);
  });
});
