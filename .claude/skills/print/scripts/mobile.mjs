/**
 * Abre o app web em tamanho de celular num Edge/Chrome invisível, segue os passos
 * e salva os prints. Chamado pelo print.py. Danbooru e ImgChest simulados: nenhum
 * pedido sai para a internet.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const config = JSON.parse(fs.readFileSync(process.argv[2], "utf-8"));
const [portaApp, portaNavegador] = config.portas;
const url = `http://localhost:${portaApp}/`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const amostras = fs.readdirSync(config.amostras).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort();
const navegador = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((p) => fs.existsSync(p));

// o Vite pode estar em web/node_modules mesmo quando a base é a cópia "antes"
function acharVite(pasta) {
  for (let atual = pasta; ; atual = path.dirname(atual)) {
    const arquivo = path.join(atual, "node_modules/vite/bin/vite.js");
    if (fs.existsSync(arquivo)) return arquivo;
    if (path.dirname(atual) === atual) throw new Error("Vite não encontrado: rode npm ci em web/.");
  }
}

const TIPOS = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

/** Build pronto servido como arquivos: o servidor de desenvolvimento recarrega a página no meio do roteiro. */
async function servirApp() {
  const site = path.join(config.temp, `site_${path.basename(config.saida)}`);
  execFileSync(process.execPath, [acharVite(config.base), "build", "--outDir", site, "--emptyOutDir", "--logLevel", "error"],
    { cwd: config.base, stdio: "inherit" });
  servidor = http.createServer((pedido, resposta) => {
    const nome = decodeURIComponent(new URL(pedido.url, url).pathname).slice(1) || "index.html";
    fs.readFile(path.join(site, nome), (erro, corpo) => {
      resposta.writeHead(erro ? 404 : 200, { "Content-Type": TIPOS[path.extname(nome)] ?? "application/octet-stream" });
      resposta.end(corpo);
    });
  });
  await new Promise((resolve) => servidor.listen(portaApp, "localhost", resolve));
}

let servidor, edge, ws, proximo = 0;
let imgchestRecusa = false;
const conferencias = {}; // nome do print -> [{ diz, passou }]
const pedidos = new Map();
const enviar = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++proximo;
  pedidos.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

async function rodar(codigo) {
  const r = await enviar("Runtime.evaluate", { expression: codigo, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "erro na página");
  return r.result.value;
}

function responder(pedido) {
  const { request, requestId } = pedido;
  const alvo = new URL(request.url);
  let corpo, tipo = "application/json", codigoHttp = 200;
  if (alvo.pathname.endsWith("/posts.json")) {
    const pagina = Number(alvo.searchParams.get("page"));
    corpo = JSON.stringify(Array.from({ length: Number(alvo.searchParams.get("limit")) }, (_, i) => ({
      id: pagina * 1000 + i, rating: "gggs"[i % 4], score: 50, fav_count: 90, image_width: 850, image_height: 1200,
      file_ext: "jpg", tag_string: "1girl solo hatsune_miku long_hair smile", tag_string_character: "hatsune_miku",
      preview_file_url: `https://cdn.donmai.us/${i}.jpg`, file_url: `https://cdn.donmai.us/${i}.jpg`,
      large_file_url: `https://cdn.donmai.us/${i}.jpg`,
    })));
  } else if (alvo.pathname.endsWith("/tags.json")) {
    corpo = JSON.stringify([{ name: "hatsune_miku", post_count: 100000 }]);
  } else if (alvo.hostname === "cdn.donmai.us") {
    corpo = fs.readFileSync(path.join(config.amostras, amostras[parseInt(alvo.pathname.slice(1)) % amostras.length]));
    tipo = "image/jpeg";
  } else if (alvo.hostname === "api.imgchest.com") {
    if (imgchestRecusa) codigoHttp = 401;
    corpo = JSON.stringify({ data: { images: [1, 2, 3].map((n) => ({ link: `https://cdn.imgchest.com/files/exemplo${n}.png` })) } });
  } else {
    return enviar("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
  }
  return enviar("Fetch.fulfillRequest", {
    requestId, responseCode: codigoHttp, body: Buffer.from(corpo).toString("base64"),
    responseHeaders: [{ name: "Content-Type", value: tipo }, { name: "Access-Control-Allow-Origin", value: "*" }],
  });
}

// roda na página: acha por CSS ({"css": ...}) ou pelo texto/aria-label ("/regex/" também)
const AJUDA = `window.__achar = (alvo, indice = 0) => {
  const visivel = (e) => e.getClientRects().length > 0;
  let lista;
  if (typeof alvo === "object") { lista = [...document.querySelectorAll(alvo.css)]; indice = alvo.indice ?? 0; }
  else {
    const re = /^\\/.+\\/$/.test(alvo) ? new RegExp(alvo.slice(1, -1)) : null;
    const bate = (t) => (re ? re.test(t ?? "") : (t ?? "").trim() === alvo);
    lista = [...document.querySelectorAll("button,a,label,[role=button]")]
      .filter((e) => bate(e.textContent) || bate(e.getAttribute("aria-label")));
  }
  const e = lista.filter(visivel)[indice];
  if (!e) throw new Error("não achei " + JSON.stringify(alvo) + " na tela " + (location.hash || "inicial"));
  return e;
};
window.__campo = (rotulo) => {
  const l = [...document.querySelectorAll("label")].find((e) => e.textContent.trim().startsWith(rotulo));
  const c = l?.querySelector("input,select,textarea");
  if (!c) throw new Error("não achei o campo " + rotulo);
  return c;
};
window.__valor = (c, v) => { c.value = v; for (const n of ["input", "change"]) c.dispatchEvent(new Event(n, { bubbles: true })); };`;
const js = JSON.stringify;

async function calma() {
  let anterior;
  for (let i = 0; i < 40; i++) {
    const { data } = await enviar("Page.captureScreenshot", { format: "png" });
    if (data === anterior) return;
    anterior = data;
    await dormir(250);
  }
}

async function abrir(destino) {
  await enviar("Page.navigate", { url: destino });
  await esperarApp();
}

async function esperarApp() {
  for (let i = 0; i < 100; i++) {
    if (await rodar("!window.__paginaAntiga && Boolean(document.querySelector('.view'))").catch(() => false)) return;
    await dormir(150);
  }
  throw new Error("o app não abriu.");
}

/** A marca some com a página antiga; sem ela, a espera poderia achar a tela de antes do recarregamento. */
async function recarregar() {
  await rodar("window.__paginaAntiga = true");
  await enviar("Page.reload");
  await esperarApp();
}

/** Espera até 2 s a condição valer. Falhar não para o roteiro: o print mostra como a tela ficou. */
async function conferir({ diz, js: condicao }) {
  for (let i = 0; i < 10; i++) {
    if (await rodar(`Boolean(${condicao})`).catch(() => false)) return { diz, passou: true };
    await dormir(200);
  }
  return { diz, passou: false };
}

async function passo(acao, valor) {
  switch (acao) {
    case "buscar": await rodar(`__valor(document.querySelector("input[type=search]"), ${js(valor)}); document.querySelector("form").requestSubmit()`); break;
    case "marcar": await rodar(`for (let i = 0; i < ${Number(valor)}; i++) __achar({ css: ".card", indice: i }).click()`); break;
    case "clicar": await rodar(`__achar(${js(valor)}).click()`); break;
    case "preencher": await rodar(`__valor(__campo(${js(valor.campo)}), ${js(valor.valor)})`); break;
    case "escolher": await rodar(`{ const c = __campo(${js(valor.campo)}); const o = [...c.options].find((x) => x.text === ${js(valor.opcao)}); if (!o) throw new Error("não achei a opção " + ${js(valor.opcao)}); __valor(c, o.value); }`); break;
    case "tela": await rodar(`location.hash = ${js(valor)}`); break;
    case "voltar": await rodar("history.back()"); break;
    case "rolar": await rodar(`window.scrollTo(0, ${valor === "fim" ? 1e6 : 0})`); break;
    case "recarregar": await recarregar(); break;
    case "tamanho": await tamanho(valor); break;
    case "js": await rodar(valor); break;
    case "imgchest": imgchestRecusa = valor === "recusar"; break;
    case "esperar": await dormir(valor); break;
    default: throw new Error(`passo desconhecido: ${acao}`);
  }
  await dormir(300);
  await calma();
}

const tamanho = ([width, height]) => enviar("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });

async function principal() {
  if (!navegador) throw new Error("Edge ou Chrome não encontrado.");
  await servirApp();
  const perfil = path.join(config.temp, `navegador_${path.basename(config.saida)}`);
  edge = spawn(navegador, ["--headless=new", `--remote-debugging-port=${portaNavegador}`, `--user-data-dir=${perfil}`,
    "--no-first-run", "--disable-gpu", "--disable-web-security", "about:blank"], { stdio: "ignore" });
  let pagina;
  for (let i = 0; i < 100 && !pagina; i++) {
    try {
      pagina = (await (await fetch(`http://127.0.0.1:${portaNavegador}/json`)).json()).find((t) => t.type === "page");
    } catch { await dormir(200); }
  }
  if (!pagina) throw new Error("o navegador não subiu.");
  ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (evento) => {
    const m = JSON.parse(evento.data);
    if (m.method === "Fetch.requestPaused") return void responder(m.params).catch(() => {});
    const p = pedidos.get(m.id);
    if (!p) return;
    pedidos.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
  };
  await enviar("Page.enable");
  await enviar("Fetch.enable", { patterns: [{ urlPattern: "https://*" }] });
  await enviar("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tamanho(config.tamanho ?? [390, 844]);
  const nativo = config.site ? "" : "window.androidBridge = { postMessage() {} };";
  await enviar("Page.addScriptToEvaluateOnNewDocument", { source: nativo + AJUDA });
  await abrir(url);
  if (config.armazenamento) {
    await rodar(`for (const [k, v] of Object.entries(${js(config.armazenamento)})) localStorage.setItem("custommaker:" + k, JSON.stringify(v))`);
    await recarregar();
  }
  for (const item of config.prints) {
    const feitas = conferencias[item.nome] = [];
    for (const p of item.passos ?? []) {
      if (p.conferir) feitas.push(await conferir(p.conferir));
      else await passo(...Object.entries(p)[0]);
    }
    await calma();
    await esperarApp();
    const { data } = await enviar("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(config.saida, `${item.nome}.png`), Buffer.from(data, "base64"));
  }
}

let codigo = 0;
try {
  await principal();
  fs.writeFileSync(path.join(config.saida, "conferencias.json"), js(conferencias));
} catch (erro) {
  console.error(`ERRO: ${erro.message}`);
  codigo = 1;
}
if (ws?.readyState === 1) ws.send(JSON.stringify({ id: ++proximo, method: "Browser.close" }));
await dormir(500);
edge?.kill();
servidor?.close();
process.exit(codigo);
