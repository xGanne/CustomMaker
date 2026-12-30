/**
 * Trabalho pesado em segundo plano (Web Worker): o Lanczos de uma foto grande e a
 * gravação do PNG travariam a tela. Sem Worker (testes), roda aqui mesmo.
 */
import { encodePng } from "./png";
import { renderToBorder, type Point } from "./render";
import type { Raster } from "./raster";

export type Job =
  | { kind: "render"; source: Raster; pos: Point; size: Point; bordaPos: Point }
  | { kind: "png"; raster: Raster };
export type WorkerRequest = Job & { id: number };

type Reply = { id: number; result: unknown } | { id: number; error: string };

let worker: Worker | null | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (result: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === "undefined"
      ? null
      : new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const reply = event.data;
      const job = pending.get(reply.id);
      if (!job) return;
      pending.delete(reply.id);
      if ("error" in reply) job.reject(new Error(reply.error));
      else job.resolve(reply.result);
    };
    worker.onerror = (event) => {
      // o Worker não subiu (ou quebrou): os pedidos em aberto e os próximos rodam aqui
      event.preventDefault();
      worker?.terminate();
      worker = null;
      for (const job of pending.values()) job.reject(new Error("worker indisponível"));
      pending.clear();
    };
  }
  return worker;
}

/**
 * Faz `job` no Worker, ou `here` se ele não existir ou falhar. As imagens são
 * copiadas para o Worker (não transferidas): aqui elas continuam utilizáveis.
 */
async function inBackground<T>(job: Job, here: () => T | Promise<T>): Promise<T> {
  const target = getWorker();
  if (!target) return here();
  try {
    return await new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
      const request: WorkerRequest = { ...job, id };
      target.postMessage(request);
    });
  } catch {
    return here();
  }
}

/** renderToBorder fora da tela. */
export function renderInBackground(source: Raster, pos: Point, size: Point, bordaPos: Point): Promise<Raster> {
  return inBackground({ kind: "render", source, pos, size, bordaPos }, () => renderToBorder(source, pos, size, bordaPos));
}

/** encodePng fora da tela. */
export function encodeInBackground(raster: Raster): Promise<Uint8Array> {
  return inBackground({ kind: "png", raster }, () => encodePng(raster));
}
