import type { BoardProject } from "../types/board";

type Listener = () => void;

const imageCache = new Map<string, HTMLImageElement>();
const loadingSet = new Set<string>();
const listeners = new Set<Listener>();

function notifyLoaded() {
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeImageCache(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const SAFE_IMAGE_SRC_RE =
  /^(?:blob:|data:image\/(?:png|jpeg|jpg|webp|gif);base64,)/i;

/**
 * Only allows local `blob:` URLs or raster `data:image/*;base64,` URIs.
 * Blocks external `http:`/`https:`, `file:`, and active `image/svg+xml` URLs
 * from untrusted `.lboard` projects.
 */
export function isSafeImageSrc(src: string): boolean {
  return typeof src === "string" && SAFE_IMAGE_SRC_RE.test(src.trim());
}

/**
 * Returns a decoded HTMLImageElement synchronously if already cached,
 * or kicks off decoding and notifies listeners when ready.
 */
export function getCachedImage(src: string): HTMLImageElement | null {
  if (!src || !isSafeImageSrc(src)) return null;
  const existing = imageCache.get(src);
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }
  if (!loadingSet.has(src) && typeof Image !== "undefined") {
    loadingSet.add(src);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      loadingSet.delete(src);
      imageCache.set(src, img);
      notifyLoaded();
    };
    img.onerror = () => {
      loadingSet.delete(src);
    };
    img.src = src;
    imageCache.set(src, img);
    if (img.complete && img.naturalWidth > 0) {
      loadingSet.delete(src);
      return img;
    }
  }
  return null;
}

/**
 * Ensures every inserted raster image in a project is decoded into the cache
 * before running synchronous canvas exports (PDF, MP4, PNG/JPG, OTIO composite).
 */
export async function preloadProjectImages(
  project: BoardProject
): Promise<void> {
  const urls = new Set<string>();
  for (const scene of project.scenes) {
    for (const panel of scene.panels) {
      for (const layer of panel.layers) {
        for (const stroke of layer.strokes) {
          if (
            stroke.kind === "image" &&
            stroke.image?.src &&
            isSafeImageSrc(stroke.image.src)
          ) {
            urls.add(stroke.image.src);
          }
        }
      }
    }
  }
  if (urls.size === 0) return;

  await Promise.all(
    Array.from(urls).map(
      (src) =>
        new Promise<void>((resolve) => {
          const cached = getCachedImage(src);
          if (cached) {
            resolve();
            return;
          }
          const img = new Image();
          img.onload = () => {
            imageCache.set(src, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        })
    )
  );
}
