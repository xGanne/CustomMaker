/**
 * Tela de enquadrar: a borda fica parada no centro e a imagem se move por baixo.
 *
 * Durante o gesto a imagem anda só por CSS (transform na GPU): fica fluido em
 * qualquer celular. A imagem mostrada é a mesma (já reduzida) que vira a custom. A borda por cima é desenhada com as mesmas máscaras da
 * custom final. A custom exata sai depois, do enquadramento (posição e tamanho),
 * pelo mesmo render do PC.
 */
import { BORDA_POS, fitFraming, pan, zoomAt, type Framing } from "../core/framing";
import { pixelHex, type Raster } from "../core/raster";
import { rules } from "../core/rules";
import { h } from "./dom";

export interface EditorOptions {
  /** a imagem que vira a custom (a tela mostra exatamente estes pixels) */
  source: Promise<Raster>;
  /** enquadramento salvo; null = encaixe automático quando a imagem carregar */
  framing: Framing | null;
  /** borda (225x350, transparente no meio) já na cor e estilo atuais */
  overlay: Raster;
  /** chamado ao fim de cada gesto; `sameGesture` = continua o anterior (roda do mouse girando) */
  onChange: (framing: Framing, sameGesture: boolean) => void;
  onError?: (message: string) => void;
}

export interface Editor {
  element: HTMLElement;
  setOverlay: (overlay: Raster) => void;
  /** volta ao encaixe automático */
  fit: () => void;
  /** mostra um enquadramento já conhecido (desfazer), sem chamar onChange */
  show: (framing: Framing) => void;
  /**
   * Liga o conta-gotas: o dedo passa a mostrar a lupa, e soltar sobre a imagem entrega a cor e
   * desliga. null desliga sem escolher.
   */
  pickColor: (onPick: ((color: string) => void) | null) => void;
}

const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 10;
const WHEEL_PAUSE_MS = 400;
/** lupa do conta-gotas: 11x11 pixels da imagem, ampliados */
const LOUPE_PIXELS = 11;
const LOUPE_ZOOM = 11;
/** distância entre o dedo e a lupa, para ele não a cobrir */
const LOUPE_GAP_PX = 44;

export function createEditor(options: EditorOptions): Editor {
  const { width: W, height: H } = rules.border;
  const image = h("canvas.picture", { width: 1, height: 1 });
  const overlayCanvas = h("canvas", { width: W, height: H });
  const frame = h("div.frame", {}, overlayCanvas);
  const loupeCanvas = h("canvas", { width: LOUPE_PIXELS * LOUPE_ZOOM, height: LOUPE_PIXELS * LOUPE_ZOOM });
  const loupeText = h("span", {});
  const loupe = h("div.loupe", { hidden: true }, loupeCanvas, loupeText);
  const pickHint = h("div.pick-hint", { role: "status", hidden: true }, "Arraste o dedo na imagem e solte na cor");
  const stage = h("div.stage", {}, image, frame, h("div.stage-hint", {}, "Carregando a imagem..."), pickHint, loupe);

  let framing: Framing | null = options.framing;
  let natural: [number, number] | null = null;
  let fitWidth = 0;
  let scale = 1;
  let frameLeft = 0;
  let frameTop = 0;
  let lastWheelAt = -Infinity;

  function drawOverlay(overlay: Raster): void {
    overlayCanvas.getContext("2d")?.putImageData(new ImageData(overlay.data, overlay.width, overlay.height), 0, 0);
  }

  function layout(): void {
    const box = stage.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // margem em volta da borda para ver (e alcançar) o que fica de fora
    scale = Math.min((box.width - 48) / W, (box.height - 48) / H);
    frameLeft = (box.width - W * scale) / 2;
    frameTop = (box.height - H * scale) / 2;
    Object.assign(frame.style, {
      width: `${W * scale}px`,
      height: `${H * scale}px`,
      transform: `translate(${frameLeft}px, ${frameTop}px)`,
    });
    place();
  }

  function place(): void {
    if (!framing) return;
    const [x, y] = framing.pos;
    const [w, hgt] = framing.size;
    image.style.width = `${w * scale}px`;
    image.style.height = `${hgt * scale}px`;
    image.style.transform = `translate(${frameLeft + (x - BORDA_POS[0]) * scale}px, ${frameTop + (y - BORDA_POS[1]) * scale}px)`;
  }

  function commit(sameGesture = false): void {
    if (framing) options.onChange(framing, sameGesture);
  }

  function show(known: Framing): void {
    framing = known;
    lastWheelAt = -Infinity; // girar a roda depois de desfazer é um passo novo
    place();
  }

  function fit(): void {
    if (!natural) return;
    const fitted = fitFraming(natural[0], natural[1]);
    if (!fitted) return;
    framing = fitted;
    place();
    commit();
  }

  /** ponto da tela -> coordenadas da custom */
  function toCustom(clientX: number, clientY: number): [number, number] {
    const box = stage.getBoundingClientRect();
    return [(clientX - box.left - frameLeft) / scale + BORDA_POS[0], (clientY - box.top - frameTop) / scale + BORDA_POS[1]];
  }

  // ── conta-gotas ─────────────────────────────────────────────────────
  let source: Raster | null = null;
  let onPick: ((color: string) => void) | null = null;
  let picked: string | null = null;

  function pickColor(handler: typeof onPick): void {
    onPick = handler;
    picked = null;
    loupe.hidden = true;
    pickHint.hidden = !handler;
    stage.classList.toggle("picking", Boolean(handler));
  }

  /** Lê a cor sob o dedo e mostra a lupa; fora da imagem não há cor. */
  function readColor(clientX: number, clientY: number): void {
    picked = null;
    loupe.hidden = true;
    if (!source || !framing) return;
    const [cx, cy] = toCustom(clientX, clientY);
    const x = Math.floor(((cx - framing.pos[0]) * source.width) / framing.size[0]);
    const y = Math.floor(((cy - framing.pos[1]) * source.height) / framing.size[1]);
    picked = pixelHex(source, x, y);
    if (!picked) return;
    const context = loupeCanvas.getContext("2d");
    const radius = (LOUPE_PIXELS - 1) / 2;
    context?.clearRect(0, 0, loupeCanvas.width, loupeCanvas.height);
    for (let row = 0; context && row < LOUPE_PIXELS; row++) {
      for (let column = 0; column < LOUPE_PIXELS; column++) {
        const color = pixelHex(source, x + column - radius, y + row - radius);
        if (!color) continue;
        context.fillStyle = color;
        context.fillRect(column * LOUPE_ZOOM, row * LOUPE_ZOOM, LOUPE_ZOOM, LOUPE_ZOOM);
      }
    }
    loupeText.textContent = picked.toUpperCase();
    loupe.style.setProperty("--picked", picked);
    loupe.hidden = false;
    // acima do dedo; sem espaço em cima, ao lado dele
    const box = stage.getBoundingClientRect();
    const [fx, fy] = [clientX - box.left, clientY - box.top];
    const [w, hgt] = [loupe.offsetWidth, loupe.offsetHeight];
    const above = fy - LOUPE_GAP_PX - hgt;
    let left = fx - w / 2;
    if (above < 0) left = fx + LOUPE_GAP_PX + w <= box.width ? fx + LOUPE_GAP_PX : fx - LOUPE_GAP_PX - w;
    left = Math.max(4, Math.min(left, box.width - w - 4));
    loupe.style.transform = `translate(${left}px, ${Math.max(4, above)}px)`;
  }

  // ── gestos ──────────────────────────────────────────────────────────
  const pointers = new Map<number, { x: number; y: number }>();
  let gestureMoved = false;
  let zoomed = false;
  let downAt = 0;
  let downPoint = { x: 0, y: 0 };
  let lastTap = { at: 0, x: 0, y: 0 };

  stage.addEventListener("pointerdown", (event) => {
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      gestureMoved = false;
      downAt = event.timeStamp;
      downPoint = { x: event.clientX, y: event.clientY };
      zoomed = false;
      if (onPick) readColor(event.clientX, event.clientY);
    } else {
      // segundo dedo: é zoom, não escolha de cor
      zoomed = true;
      picked = null;
      loupe.hidden = true;
    }
  });

  stage.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous || !framing) return;
    const current = { x: event.clientX, y: event.clientY };
    if (Math.hypot(current.x - downPoint.x, current.y - downPoint.y) > TAP_SLOP_PX) gestureMoved = true;
    if (onPick && pointers.size === 1) {
      if (!zoomed) readColor(current.x, current.y);
    } else if (pointers.size === 1) {
      framing = pan(framing, (current.x - previous.x) / scale, (current.y - previous.y) / scale);
    } else if (pointers.size === 2) {
      const [other] = [...pointers.entries()].filter(([id]) => id !== event.pointerId).map(([, p]) => p);
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(current.x - other.x, current.y - other.y);
      const midBefore = toCustom((previous.x + other.x) / 2, (previous.y + other.y) / 2);
      const midAfter = toCustom((current.x + other.x) / 2, (current.y + other.y) / 2);
      if (before > 0) framing = zoomAt(framing, after / before, midBefore[0], midBefore[1], fitWidth);
      framing = pan(framing, midAfter[0] - midBefore[0], midAfter[1] - midBefore[1]);
    }
    pointers.set(event.pointerId, current);
    place();
  });

  function pointerEnd(event: PointerEvent): void {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size > 0) return;
    if (onPick) {
      const [deliver, color] = [onPick, picked];
      picked = null;
      loupe.hidden = true;
      if (zoomed && gestureMoved) commit();
      // gesto cancelado pelo sistema não escolhe nada
      if (!color || event.type !== "pointerup") return;
      pickColor(null);
      deliver(color);
      return;
    }
    // toque rápido sem arrastar, duas vezes seguidas: encaixe automático
    const isTap = !gestureMoved && event.timeStamp - downAt < 250;
    if (isTap) {
      const near = Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 40;
      if (event.timeStamp - lastTap.at < DOUBLE_TAP_MS && near) {
        lastTap = { at: 0, x: 0, y: 0 };
        fit();
        return;
      }
      lastTap = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    }
    if (gestureMoved) commit();
  }
  stage.addEventListener("pointerup", pointerEnd);
  stage.addEventListener("pointercancel", pointerEnd);
  // o sistema tirou o dedo sem pointerup/pointercancel: sem isto ele ficaria
  // "na tela" e o próximo arrastar com um dedo viraria pinça
  stage.addEventListener("lostpointercapture", pointerEnd);

  // roda do mouse (para testar no PC): zoom em torno do cursor
  stage.addEventListener("wheel", (event) => {
    if (!framing) return;
    event.preventDefault();
    const [cx, cy] = toCustom(event.clientX, event.clientY);
    framing = zoomAt(framing, Math.exp(-event.deltaY * 0.0015), cx, cy, fitWidth);
    place();
    const sameGesture = event.timeStamp - lastWheelAt < WHEEL_PAUSE_MS;
    lastWheelAt = event.timeStamp;
    commit(sameGesture); // a cada passo: clicar em "Gerar" logo depois não perde o último zoom
  }, { passive: false });

  // ── imagem ──────────────────────────────────────────────────────────
  options.source.then(
    (raster) => {
      image.width = raster.width;
      image.height = raster.height;
      image.getContext("2d")?.putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);
      natural = [raster.width, raster.height];
      source = raster;
      fitWidth = fitFraming(natural[0], natural[1])?.size[0] ?? natural[0];
      stage.querySelector(".stage-hint")?.remove();
      if (!framing) {
        fit();
      } else {
        place();
      }
    },
    () => {
      const hint = stage.querySelector(".stage-hint");
      if (hint) hint.textContent = "Não foi possível abrir a imagem.";
      options.onError?.("Não foi possível abrir a imagem.");
    },
  );

  new ResizeObserver(layout).observe(stage);
  drawOverlay(options.overlay);

  return { element: stage, setOverlay: drawOverlay, fit, show, pickColor };
}
