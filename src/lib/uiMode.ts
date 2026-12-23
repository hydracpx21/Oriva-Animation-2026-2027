export type UiMode = 'desktop' | 'mobile';

export function detectUiMode(): UiMode {
  if (typeof window === 'undefined') return 'desktop';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse || window.innerWidth <= 800 ? 'mobile' : 'desktop';
}
