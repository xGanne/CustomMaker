/**
 * Service worker do site (nunca do app Android): abre sem internet depois da primeira visita.
 *
 * Com internet a página vem sempre da rede, então uma versão nova aparece na primeira
 * abertura. O que está guardado é uma versão inteira e só serve quando a rede falha.
 * vite.config.ts troca as duas constantes abaixo a cada build.
 */
const VERSION = "__VERSION__";
const FILES = ["__FILES__"];

const PREFIX = "custommaker-"; // o endereço é dividido com outros sites do mesmo usuário
const CACHE = PREFIX + VERSION;
const NETWORK_WAIT_MS = 4000;

self.addEventListener("install", (event) => {
  // "reload": não guarda uma cópia velha que estivesse no cache do navegador
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))));
  // sem skipWaiting: a versão anterior continua inteira para as páginas já abertas
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) =>
    Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)))));
});

async function saved(request) {
  const cache = await caches.open(CACHE);
  return cache.match(request.mode === "navigate" ? "index.html" : request);
}

/** Rede primeiro; guardado se ela falhar ou demorar demais. */
async function networkFirst(request) {
  const network = fetch(request);
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(resolve, NETWORK_WAIT_MS);
  });
  try {
    const response = await Promise.race([network, slow]);
    if (response) return response;
  } catch {
    return (await saved(request)) ?? Response.error();
  } finally {
    clearTimeout(timer);
  }
  network.catch(() => {}); // a guardada já serve: uma falha tardia não importa
  return (await saved(request)) ?? network;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  // em assets/ o nome muda junto com o conteúdo: o guardado nunca está velho
  const hashed = request.url.startsWith(`${self.registration.scope}assets/`);
  event.respondWith(hashed ? saved(request).then((hit) => hit ?? fetch(request)) : networkFirst(request));
});
