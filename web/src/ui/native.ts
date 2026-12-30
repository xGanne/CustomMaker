/**
 * Integração com o Android (Capacitor). No navegador nada disto é usado.
 *
 * O navegador interno do app não faz downloads (<a download>) nem tem o menu de
 * compartilhar da web: os PNGs vão para o cache do app e abrem o menu de
 * compartilhar do Android (Discord, Arquivos, Fotos, Drive...).
 */
import { App } from "@capacitor/app";
import { Clipboard } from "@capacitor/clipboard";
import { registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface PngFile {
  name: string;
  png: Blob;
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000; // String.fromCharCode com muitos argumentos estoura a pilha
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Grava os PNGs no cache, no lugar dos do compartilhamento anterior. */
async function writeToCache(files: PngFile[]): Promise<string[]> {
  // na primeira vez a pasta não existe e o rmdir falha: não há o que limpar
  await Filesystem.rmdir({ path: "customs", directory: Directory.Cache, recursive: true }).catch(() => undefined);
  const uris: string[] = [];
  for (const file of files) {
    const written = await Filesystem.writeFile({
      path: `customs/${file.name}`,
      data: await toBase64(file.png),
      directory: Directory.Cache,
      recursive: true,
    });
    uris.push(written.uri);
  }
  return uris;
}

let preparing = false;

/** Abre o menu de compartilhar do Android com os PNGs. */
export async function shareNative(files: PngFile[]): Promise<void> {
  if (preparing) throw new Error("ainda preparando as customs do toque anterior.");
  preparing = true;
  let uris: string[];
  try {
    uris = await writeToCache(files);
  } finally {
    preparing = false;
  }
  await Share.share({ title: files.length === 1 ? files[0].name : `${files.length} customs`, files: uris });
}

/** android/.../GalleryPlugin.java */
const Gallery = registerPlugin<{ save(file: { name: string; data: string }): Promise<void> }>("Gallery");

/** Grava um PNG na galeria, em Imagens/CustomMaker. */
export async function saveToGallery(file: PngFile): Promise<void> {
  await Gallery.save({ name: file.name, data: await toBase64(file.png) });
}

/** Copia texto (no app pelo Android; no navegador pela API da web). */
export async function copyText(text: string): Promise<void> {
  // o plugin também funciona no navegador (usa a API da web por baixo)
  await Clipboard.write({ string: text });
}

/** Versão instalada do app ("1.0.16"). */
export async function appVersion(): Promise<string> {
  return (await App.getInfo()).version;
}

/**
 * Botão "voltar" do Android: fecha a janela aberta ou volta uma tela (o histórico do #hash); na primeira
 * tela, fecha o app (sem isto, o voltar ali não fazia nada).
 */
export function handleBackButton(): void {
  void App.addListener("backButton", ({ canGoBack }) => {
    const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
    if (dialog) dialog.close();
    else if (canGoBack) history.back();
    else void App.exitApp();
  });
}
