/**
 * Cooperative main-thread yielding and chunked binary helpers so heavy file
 * parsing/importing never freezes desktop or mobile UIs.
 */

export function isCompactMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const touchCapable = (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0)
    || window.matchMedia?.('(pointer: coarse)')?.matches;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || Boolean(touchCapable && window.innerWidth <= 1024);
}

export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => resolve();
      ch.port2.postMessage(null);
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export function createFrameBudget(budgetMs = 10) {
  let lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return async function maybeYield(): Promise<void> {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastYield >= budgetMs) {
      await yieldToMainThread();
      lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  };
}

export async function fileToDataUrlAsync(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo do dispositivo.'));
    reader.readAsDataURL(file);
  });
}

export async function bytesToBase64Async(bytes: Uint8Array): Promise<string> {
  const budget = createFrameBudget(10);
  const chunk = 0x4000; // 16 KB safe across all mobile JS engines
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    let str = '';
    for (let j = 0; j < slice.length; j++) {
      str += String.fromCharCode(slice[j]);
    }
    parts.push(str);
    if ((i & 0x3ffff) === 0 && i > 0) {
      await budget();
    }
  }
  return btoa(parts.join(''));
}

export async function dataUrlToBytesAsync(dataUrl: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return { mime: 'application/octet-stream', bytes: new Uint8Array(0) };
  const header = dataUrl.slice(0, comma);
  const mimeMatch = /^data:([^;]+)/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const raw = atob(dataUrl.slice(comma + 1));
  const len = raw.length;
  const bytes = new Uint8Array(len);
  const budget = createFrameBudget(10);
  for (let i = 0; i < len; i++) {
    bytes[i] = raw.charCodeAt(i);
    if ((i & 0x3ffff) === 0 && i > 0) await budget();
  }
  return { mime, bytes };
}
