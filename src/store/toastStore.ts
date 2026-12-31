import { create } from 'zustand';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  title: string;
  message: string;
  variant: ToastVariant;
  duration: number;
  createdAt: number;
}

export interface ToastOptions {
  title?: string;
  variant?: ToastVariant;
  duration?: number;
}

const DEFAULT_TITLES: Record<ToastVariant, string> = {
  success: 'Concluído',
  info: 'Notificação',
  warning: 'Atenção',
  error: 'Erro',
};

function inferVariant(message: string): ToastVariant {
  const m = message.toLowerCase();
  if (/erro|falha|inválid|não foi possível|não encontrado|bloquead/.test(m)) return 'error';
  if (/atenção|configure|selecione|nenhum|aviso|alerta|obrigat/.test(m)) return 'warning';
  if (/salvo|salva|exportad|importad|renderizad|instalad|aplicad|adicionad|criad|conectad|gerad|copiad|restaurad/.test(m)) return 'success';
  return 'info';
}

function inferTitle(message: string, variant: ToastVariant): string {
  const m = message.toLowerCase();
  if (m.includes('projeto salvo')) return 'Projeto salvo';
  if (m.includes('exportad')) return 'Exportação concluída';
  if (m.includes('importad')) return 'Importação concluída';
  if (m.includes('renderizad')) return 'Render concluído';
  if (m.includes('impulso')) return 'Física em tempo real';
  if (m.includes('extensão') || m.includes('plugin')) return 'Plugins';
  if (m.includes('equipe') || m.includes('colabora')) return 'Colaboração';
  if (m.includes('webhook')) return 'Webhook';
  if (m.includes('keyframe')) return 'Animação';
  if (m.includes('adicionad') || m.includes('criad')) return 'Cena atualizada';
  if (m.includes('excluíd') || m.includes('removid')) return 'Item removido';
  if (m.includes('duplicad')) return 'Item duplicado';
  return DEFAULT_TITLES[variant];
}

let seq = 1;

interface ToastStore {
  items: ToastItem[];
  push: (message: string, options?: ToastOptions | ToastVariant) => number;
  dismiss: (id: number) => void;
  clear: () => void;
}

export const useToastStore = create<ToastStore>((set) => ({
  items: [],
  push: (message, options) => {
    const opts: ToastOptions = typeof options === 'string' ? { variant: options } : (options ?? {});
    const variant = opts.variant ?? inferVariant(message);
    const title = opts.title ?? inferTitle(message, variant);
    const duration = opts.duration ?? (variant === 'error' ? 4800 : 3200);
    const id = seq++;
    const item: ToastItem = { id, title, message, variant, duration, createdAt: Date.now() };
    set((s) => ({
      // Keep max 4 visible notifications, newest on top.
      items: [item, ...s.items].slice(0, 4),
    }));
    return id;
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
  clear: () => set({ items: [] }),
}));

export function notify(message: string, options?: ToastOptions | ToastVariant) {
  return useToastStore.getState().push(message, options);
}
