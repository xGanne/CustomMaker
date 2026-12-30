/** Nomes dos arquivos e o compartilhar do Android (plugins simulados). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { customFileNames } from "../src/core/names";
import { shareNative } from "../src/ui/native";

const android = vi.hoisted(() => ({ pasta: new Map<string, string>(), share: vi.fn() }));
vi.mock("@capacitor/app", () => ({ App: {} }));
vi.mock("@capacitor/clipboard", () => ({ Clipboard: {} }));
vi.mock("@capacitor/share", () => ({ Share: { share: android.share } }));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Filesystem: {
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      await Promise.resolve();
      android.pasta.set(path, data);
      return { uri: `file://${path}` };
    },
    rmdir: async ({ path }: { path: string }) => {
      if (!android.pasta.size) throw new Error("Folder does not exist.");
      for (const nome of android.pasta.keys()) if (nome.startsWith(`${path}/`)) android.pasta.delete(nome);
    },
  },
}));

const png = (name: string) => ({ name, png: new Blob([name]) });

beforeEach(() => {
  android.pasta.clear();
  android.share.mockReset().mockResolvedValue({});
});

describe("nomes das customs", () => {
  it("numera as repetidas e não mexe nas outras", () => {
    expect(customFileNames(["IMG", "gato", "IMG", "IMG"])).toEqual([
      "IMG_custom.png", "gato_custom.png", "IMG_custom_2.png", "IMG_custom_3.png",
    ]);
    expect(customFileNames([])).toEqual([]);
  });

  it("maiúsculas não diferenciam arquivos em toda pasta do celular", () => {
    expect(customFileNames(["img", "IMG"])).toEqual(["img_custom.png", "IMG_custom_2.png"]);
  });
});

describe("compartilhar no Android", () => {
  it("a primeira vez funciona sem a pasta existir", async () => {
    await shareNative([png("a.png")]);
    expect(android.share).toHaveBeenCalledWith({ title: "a.png", files: ["file://customs/a.png"] });
  });

  it("as customs do compartilhamento anterior saem do cache", async () => {
    await shareNative([png("a.png"), png("b.png")]);
    await shareNative([png("c.png")]);
    expect([...android.pasta.keys()]).toEqual(["customs/c.png"]);
  });

  it("toque repetido não apaga os arquivos que estão sendo preparados", async () => {
    const primeiro = shareNative([png("a.png"), png("b.png")]);
    await expect(shareNative([png("c.png")])).rejects.toThrow("ainda preparando");
    await primeiro;
    expect(android.share).toHaveBeenCalledTimes(1);
    expect([...android.pasta.keys()]).toEqual(["customs/a.png", "customs/b.png"]);
  });

  it("falhou ao gravar: a próxima tentativa funciona", async () => {
    const quebrado = { name: "a.png", png: { arrayBuffer: () => Promise.reject(new Error("sem espaço")) } as unknown as Blob };
    await expect(shareNative([quebrado])).rejects.toThrow("sem espaço");
    await shareNative([png("b.png")]);
    expect(android.share).toHaveBeenCalledTimes(1);
  });
});
