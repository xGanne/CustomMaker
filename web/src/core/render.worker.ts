/// <reference lib="webworker" />
/** Faz o render e o PNG da custom fora da tela (ver render-client.ts). */
import { encodePng } from "./png";
import { renderToBorder } from "./render";
import type { WorkerRequest } from "./render-client";

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const job = event.data;
  const { id } = job;
  try {
    if (job.kind === "png") {
      const png = await encodePng(job.raster);
      self.postMessage({ id, result: png }, [png.buffer as ArrayBuffer]);
      return;
    }
    const result = renderToBorder(job.source, job.pos, job.size, job.bordaPos);
    self.postMessage({ id, result }, [result.data.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
