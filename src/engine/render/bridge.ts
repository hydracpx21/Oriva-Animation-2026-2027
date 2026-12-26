import type { EditorRenderer } from './editorRenderer';
import { clock } from '../../store/clock';

let current: EditorRenderer | null = null;

export function setViewportRenderer(r: EditorRenderer | null) {
  current = r;
}

export function getViewportRenderer(): EditorRenderer | null {
  return current;
}

export async function captureThumbnail(width = 640, height = 360): Promise<string | undefined> {
  if (!current) return undefined;
  try {
    return await current.captureImage(width, height, Math.round(clock.frame));
  } catch {
    return undefined;
  }
}

let contextMenuOpener: ((x: number, y: number) => void) | null = null;

export function setViewportContextMenuOpener(fn: ((x: number, y: number) => void) | null) {
  contextMenuOpener = fn;
}

export function openViewportContextMenu(x: number, y: number) {
  contextMenuOpener?.(x, y);
}

