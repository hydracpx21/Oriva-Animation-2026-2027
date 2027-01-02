export type WhatsNewCategory = 'engine' | 'multiplayer' | 'export' | 'animation' | 'sync' | 'hud';

export interface WhatsNewItem {
  id: string;
  category: WhatsNewCategory;
  tag: string;
  title: string;
  description: string;
  highlight?: boolean;
}

export const WHATS_NEW_ITEMS: WhatsNewItem[] = [
  {
    id: 'runtime-real-export',
    category: 'export',
    tag: 'Exportação',
    title: 'Jogos HTML5 completos e integrados',
    description:
      'Exportação com áudio real (Web Audio API), física com raycast, colisões e triggers, altura de terreno, IA com fuga, partículas, pós-processamento, suporte a gamepad/touch e multiplayer.',
    highlight: true,
  },
  {
    id: 'multiplayer-sync-rooms',
    category: 'multiplayer',
    tag: 'Multiplayer',
    title: 'Salas mais estáveis e sincronização de entidades',
    description:
      'Reconexão automática mesmo em salas cheias, validação segura de eventos de rede e replicação de entidades preservada para quem entra depois. API Net e SpatialAudio ampliadas no PrismScript.',
    highlight: true,
  },
  {
    id: 'spatial-audio-postfx',
    category: 'engine',
    tag: 'Runtime',
    title: 'Áudio espacial 3D e pós-processamento via script',
    description:
      'Ciclo de vida completo do áudio 3D no runtime independente, consultas de terreno e ajustes dinâmicos de névoa, bloom, exposição e efeitos de câmera.',
  },
  {
    id: 'model-anim-drag',
    category: 'animation',
    tag: 'Animação',
    title: 'Arraste animações direto de modelos 3D',
    description:
      'Selecione um modelo animado e arraste suas faixas com mouse ou toque diretamente para a área de trabalho para extraí-las no editor de Animação, preservando os clipes originais.',
  },
  {
    id: 'bottom-dock-clean',
    category: 'hud',
    tag: 'Editor',
    title: 'Barra inferior contextual e HUD no Play',
    description:
      'Acesso direto a Saída, Depurador, Áudio e Animação sem ocupar espaço extra, além de HUD 2D totalmente renderizado e interativo durante o Play em PC e celular.',
  },
  {
    id: 'cloud-account-sync',
    category: 'sync',
    tag: 'Sincronização',
    title: 'Projetos na nuvem por conta e configurações rápidas',
    description:
      'Acesse seus projetos de qualquer dispositivo com autenticação real e isolamento por conta. Ajuste idioma, tema, cores, escala da interface e rede direto pelo topo.',
  },
];

export const LATEST_WHATS_NEW_ID = WHATS_NEW_ITEMS[0]?.id ?? '';
export const WHATS_NEW_SEEN_KEY = 'prism_whats_new_seen_id';
