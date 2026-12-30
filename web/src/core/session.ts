/**
 * O trabalho em andamento, guardado no aparelho: o Android pode tirar o app da
 * memória enquanto a pessoa está no Discord.
 *
 * Funções puras: `packSession` monta o que vai para o armazenamento e `readSession`
 * confere o que veio dele. Fotos do celular não cabem ali: só a quantidade fica.
 */
import type { Post, SearchOptions } from "./danbooru";
import type { Framing } from "./framing";
import { rules } from "./rules";

/** Muda quando o formato deixa de ser compatível: sessões de outra versão são ignoradas. */
const VERSION = 1;

export const UPLOAD_INTERRUPTED = "Envio interrompido: confira no ImgChest antes de reenviar.";

const VIEWS = ["escolher", "enquadrar", "gerar"] as const;
export type SessionView = (typeof VIEWS)[number];

export interface SessionUpload {
  items: string;
  title: string;
  links: string[];
  errors: string[];
  running: boolean;
}

export interface SessionData {
  search: SearchOptions;
  tags: string;
  page: number;
  posts: Post[];
  /** de que busca veio cada post escolhido (id -> tags digitadas) */
  origins: Map<number, string>;
  /** quantas fotos do celular estavam em uso */
  photos: number;
  /** por imagem ("post:<id>") */
  framings: Map<string, Framing>;
  editIndex: number;
  view: SessionView;
  draft: { items: string; title: string } | null;
  upload: SessionUpload | null;
}

/** Só o que o app usa de um post já escolhido (as tags são a maior parte do tamanho). */
const TEXT_FIELDS = ["rating", "file_ext", "file_url", "large_file_url", "preview_file_url"] as const;
const NUMBER_FIELDS = ["image_width", "image_height"] as const;

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === "string" ? value : "");
const asInt = (value: unknown, min: number): number => (Number.isInteger(value) && (value as number) >= min ? (value as number) : min);
const isPair = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every((n) => Number.isFinite(n));

function readPost(raw: unknown): Post | null {
  if (!isObject(raw) || !Number.isInteger(raw.id)) return null;
  const post: Post = { id: raw.id as number };
  for (const field of TEXT_FIELDS) if (typeof raw[field] === "string") post[field] = raw[field] as string;
  for (const field of NUMBER_FIELDS) if (Number.isFinite(raw[field])) post[field] = raw[field] as number;
  return post;
}

function readSearch(raw: unknown): SearchOptions {
  const search = isObject(raw) ? raw : {};
  const option = (value: unknown, options: object, fallback: string) =>
    typeof value === "string" && Object.keys(options).includes(value) ? value : fallback;
  return {
    query: asText(search.query),
    rating: option(search.rating, rules.danbooru.ratingTags, "Geral"),
    sort: option(search.sort, rules.danbooru.sortTags, "Mais recentes"),
    portraitOnly: search.portraitOnly === true,
  };
}

function readUpload(raw: unknown): SessionUpload | null {
  if (!isObject(raw)) return null;
  const texts = (value: unknown) => asList(value).filter((text): text is string => typeof text === "string");
  const [links, errors] = [texts(raw.links), texts(raw.errors)];
  if (!links.length && !errors.length) return null;
  return { items: asText(raw.items), title: asText(raw.title), links, errors, running: false };
}

/** O que gravar; null = nada escolhido nem enviado, não há o que continuar. */
export function packSession(data: SessionData): object | null {
  if (!data.posts.length && !data.photos && !data.upload) return null;
  const { upload } = data;
  return {
    ...data,
    version: VERSION,
    posts: data.posts.map(readPost),
    origins: data.posts.map(({ id }) => [id, data.origins.get(id) ?? ""]),
    framings: data.posts.flatMap(({ id }) => {
      const framing = data.framings.get(`post:${id}`);
      return framing ? [[`post:${id}`, framing]] : [];
    }),
    // se o app fechar agora, ninguém fica sabendo como o envio terminou
    upload: upload?.running ? { ...upload, running: false, errors: [UPLOAD_INTERRUPTED] } : upload,
  };
}

/** Lê o que foi gravado; null = nada, outra versão ou dados sem nada aproveitável. */
export function readSession(raw: unknown): SessionData | null {
  if (!isObject(raw) || raw.version !== VERSION) return null;
  const posts = asList(raw.posts).map(readPost).filter((post): post is Post => post !== null);
  const photos = asInt(raw.photos, 0);
  const upload = readUpload(raw.upload);
  if (!posts.length && !photos && !upload) return null;
  const framings = new Map<string, Framing>();
  for (const entry of asList(raw.framings)) {
    const [key, framing] = asList(entry);
    if (typeof key !== "string" || !isObject(framing)) continue;
    const { pos, size } = framing;
    if (isPair(pos) && isPair(size) && size[0] > 0 && size[1] > 0) framings.set(key, { pos, size });
  }
  const search = readSearch(raw.search);
  // sem a origem gravada: a seleção era sempre da última busca
  const origins = new Map(posts.map(({ id }) => [id, search.query.trim()]));
  for (const entry of asList(raw.origins)) {
    const [id, query] = asList(entry);
    if (origins.has(id as number) && typeof query === "string") origins.set(id as number, query);
  }
  const { draft } = raw;
  return {
    search,
    tags: asText(raw.tags),
    page: asInt(raw.page, 1),
    posts,
    origins,
    photos,
    framings,
    editIndex: asInt(raw.editIndex, 0),
    view: VIEWS.find((view) => view === raw.view) ?? "escolher",
    draft: isObject(draft) && typeof draft.title === "string" ? { items: asText(draft.items), title: draft.title } : null,
    upload,
  };
}
