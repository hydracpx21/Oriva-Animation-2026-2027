export type AboutLegalTab = 'about' | 'credits' | 'terms' | 'privacy';

export interface LegalSection {
  id: string;
  title: string;
  body: string;
}

export interface CreditMember {
  id: string;
  role: string;
  name: string;
  detail: string;
}

export interface ThirdPartyLicense {
  id: string;
  name: string;
  version: string;
  role: string;
  license: string;
  copyright: string;
  notice: string;
  url: string;
}

export interface LegalDocument {
  title: string;
  lastUpdated: string;
  statusNote: string;
  sections: LegalSection[];
}

export interface PrismInstitutionalDocs {
  lastUpdated: string;
  identity: {
    appName: string;
    engineVersion: string;
    packageVersion: string;
    primaryTech: string;
    developer: string;
    owner: string;
    supportName: string;
    copyrightYear: string;
    contactEmail: string;
    privacyEmail: string;
    website: string;
    headquarters: string;
  };
  about: {
    tagline: string;
    description: string;
    highlights: string[];
    copyrightNotice: string;
  };
  credits: {
    intro: string;
    team: CreditMember[];
    thirdPartyIntro: string;
    thirdPartyLicenses: ThirdPartyLicense[];
  };
  terms: LegalDocument;
  privacy: LegalDocument;
}

const STORAGE_KEY = 'prism:institutional-docs:v1';
const LEGACY_STORAGE_KEY = 'orvia:institutional-docs:v1';

const DEFAULT_DOCS: PrismInstitutionalDocs = {
  lastUpdated: '2026-12-28',
  identity: {
    appName: 'PRISM ENGINE',
    engineVersion: '2026.1.0-lts',
    packageVersion: '1.1.3',
    primaryTech: 'React + Three.js + PRISM Script',
    developer: 'PRISM',
    owner: 'PRISM ENGINE',
    supportName: 'PRISM Support',
    copyrightYear: '2026',
    contactEmail: '',
    privacyEmail: '',
    website: '',
    headquarters: '',
  },
  about: {
    tagline: 'Criação, modelagem, animação e desenvolvimento de jogos 2D e 3D.',
    description:
      'A PRISM ENGINE é um ambiente integrado para modelagem, animação, materiais em nós, scripting visual e PRISM Script (PS), áudio, física e exportação de projetos 2D e 3D diretamente no navegador.',
    highlights: [
      'Editor 2D e 3D em tempo real com renderização WebGL via Three.js.',
      'Sistema de animação com timeline, editor de curvas, rigging e lip sync.',
      'Scripting visual (Blueprints) e linguagem oficial PRISM Script (PS) com compilador bytecode e VM próprios.',
      'Gerenciamento de projetos .prism com estrutura organizada de cenas e ativos.',
    ],
    copyrightNotice: '© 2026 PRISM ENGINE. Todos os direitos reservados.',
  },
  credits: {
    intro:
      'A PRISM ENGINE é construída com tecnologias abertas amplamente consolidadas para gráficos, áudio, interface e empacotamento.',
    team: [
      {
        id: 'prism-core',
        role: 'Direção & Desenvolvimento',
        name: 'PRISM ENGINE',
        detail: 'Arquitetura do editor, pipeline 2D/3D, sistema de projetos e interface.',
      },
    ],
    thirdPartyIntro:
      'Lista das principais bibliotecas de código aberto utilizadas nesta compilação.',
    thirdPartyLicenses: [
      {
        id: 'react',
        name: 'React',
        version: '19.0.0',
        role: 'Interface',
        license: 'MIT',
        copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
        notice: 'Distribuído sob a licença MIT.',
        url: 'https://github.com/facebook/react/blob/main/LICENSE',
      },
      {
        id: 'three',
        name: 'Three.js',
        version: '0.171.0',
        role: 'Renderização 3D',
        license: 'MIT',
        copyright: 'Copyright © 2010-2025 three.js authors.',
        notice: 'Motor WebGL para renderização de cenas, materiais, luzes e animação 3D.',
        url: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE',
      },
      {
        id: 'zustand',
        name: 'Zustand',
        version: '5.0.2',
        role: 'Estado',
        license: 'MIT',
        copyright: 'Copyright (c) 2019 Paul Henschel.',
        notice: 'Gerenciamento reativo de estado da aplicação.',
        url: 'https://github.com/pmndrs/zustand/blob/main/LICENSE',
      },
      {
        id: 'lucide-react',
        name: 'Lucide React',
        version: '0.469.0',
        role: 'Ícones',
        license: 'ISC',
        copyright: 'Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022.',
        notice: 'Biblioteca de ícones vetoriais da interface.',
        url: 'https://github.com/lucide-icons/lucide/blob/main/LICENSE',
      },
      {
        id: 'jszip',
        name: 'JSZip',
        version: '3.10.2',
        role: 'Empacotamento',
        license: 'MIT / GPLv3',
        copyright: 'Copyright (c) Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso.',
        notice: 'Compactação e exportação de projetos.',
        url: 'https://github.com/Stuk/jszip/blob/main/LICENSE.markdown',
      },
      {
        id: 'mp4-muxer',
        name: 'mp4-muxer',
        version: '5.2.2',
        role: 'Vídeo',
        license: 'MIT',
        copyright: 'Copyright (c) Vanilagy.',
        notice: 'Multiplexação de renderizações em formato MP4 no cliente.',
        url: 'https://github.com/Vanilagy/mp4-muxer/blob/main/LICENSE',
      },
      {
        id: 'express',
        name: 'Express',
        version: '5.3.0',
        role: 'Servidor',
        license: 'MIT',
        copyright: 'Copyright (c) 2009-2014 TJ Holowaychuk, StrongLoop, Inc.',
        notice: 'Camada HTTP para APIs de projeto, autenticação local e integrações.',
        url: 'https://github.com/expressjs/express/blob/master/LICENSE',
      },
      {
        id: 'vite',
        name: 'Vite',
        version: '6.0.5',
        role: 'Build',
        license: 'MIT',
        copyright: 'Copyright (c) 2019-present Yuxi (Evan) You and Vite contributors.',
        notice: 'Ferramenta de desenvolvimento e empacotamento frontend.',
        url: 'https://github.com/vitejs/vite/blob/main/LICENSE',
      },
      {
        id: 'godot-editor-icons',
        name: 'Godot Editor Icons (SVG)',
        version: '4.x (master)',
        role: 'Ícones de Editor',
        license: 'MIT',
        copyright: 'Copyright (c) 2014-present Godot Engine contributors (see AUTHORS.md). Copyright (c) 2007-2014 Juan Linietsky, Ariel Manzur.',
        notice: 'Ícones vetoriais SVG distribuídos sob a licença MIT. Texto integral da licença preservado em /icons/editor/LICENSE.txt.',
        url: 'https://github.com/godotengine/godot/tree/master/editor/icons',
      },
    ],
  },
  terms: {
    title: 'Termos de Uso',
    lastUpdated: '2026-12-28',
    statusNote:
      'Documento institucional editável localmente. Revise e personalize conforme as necessidades legais do seu projeto.',
    sections: [
      {
        id: 't_1',
        title: '1. Uso do Software',
        body: 'A PRISM ENGINE é disponibilizada para criação, edição, animação e desenvolvimento de projetos 2D e 3D. Você permanece titular dos projetos e conteúdos originais criados na ferramenta.',
      },
      {
        id: 't_2',
        title: '2. Ativos de Terceiros',
        body: 'Ao importar modelos, texturas, áudios ou bibliotecas externas, verifique a licença original de cada recurso antes de redistribuir ou publicar obras comerciais.',
      },
      {
        id: 't_3',
        title: '3. Atualizações e Disponibilidade',
        body: 'Recursos, APIs e integrações opcionais podem ser atualizados ou ajustados ao longo do ciclo de evolução da plataforma.',
      },
    ],
  },
  privacy: {
    title: 'Política de Privacidade',
    lastUpdated: '2026-12-28',
    statusNote:
      'Documento institucional editável localmente. Atualize os canais de contato e práticas específicas antes da publicação.',
    sections: [
      {
        id: 'p_1',
        title: '1. Armazenamento de Projetos e Preferências',
        body: 'Preferências de interface e documentos institucionais editados são armazenados localmente no navegador (localStorage). Projetos sincronizados ficam organizados na pasta de dados configurada pelo servidor.',
      },
      {
        id: 'p_2',
        title: '2. Integrações Externas',
        body: 'Verificação de atualizações ou recursos assistivos só são enviados quando acionados pelo usuário.',
      },
      {
        id: 'p_3',
        title: '3. Permissões de Dispositivo',
        body: 'Acesso a câmera ou microfone é utilizado exclusivamente quando ativado em ferramentas de captura facial, rastreamento ou áudio.',
      },
    ],
  },
};

export type OrviaInstitutionalDocs = PrismInstitutionalDocs;

function cloneDefaults(): PrismInstitutionalDocs {
  return JSON.parse(JSON.stringify(DEFAULT_DOCS)) as PrismInstitutionalDocs;
}

export function loadInstitutionalDocs(): PrismInstitutionalDocs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return cloneDefaults();
    const parsed = JSON.parse(raw) as Partial<PrismInstitutionalDocs>;
    if (!parsed.identity || !parsed.about || !parsed.credits || !parsed.terms || !parsed.privacy) {
      return cloneDefaults();
    }
    const existingIds = new Set((parsed.credits.thirdPartyLicenses ?? []).map((l) => l.id));
    const missingDefaults = DEFAULT_DOCS.credits.thirdPartyLicenses.filter((l) => !existingIds.has(l.id));
    if (missingDefaults.length > 0) {
      parsed.credits.thirdPartyLicenses = [...(parsed.credits.thirdPartyLicenses ?? []), ...missingDefaults];
    }
    return parsed as PrismInstitutionalDocs;
  } catch {
    return cloneDefaults();
  }
}

export function saveInstitutionalDocs(docs: PrismInstitutionalDocs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(docs));
  } catch {
    // ignore storage quota errors
  }
}

export function resetInstitutionalDocs(): PrismInstitutionalDocs {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // ignore
  }
  return cloneDefaults();
}

export function exportDocsAsJson(docs: PrismInstitutionalDocs): string {
  return JSON.stringify(docs, null, 2);
}

export function exportDocsAsMarkdown(docs: PrismInstitutionalDocs): string {
  const lines: string[] = [
    `# ${docs.identity.appName}`,
    '',
    `> ${docs.about.tagline}`,
    '',
    `- **Versão:** ${docs.identity.engineVersion}`,
    `- **Build:** v${docs.identity.packageVersion}`,
    `- **Tecnologia:** ${docs.identity.primaryTech}`,
    `- **Desenvolvedora:** ${docs.identity.developer}`,
    `- **Atualizado em:** ${docs.lastUpdated}`,
    '',
    '## Sobre',
    '',
    docs.about.description,
    '',
    ...docs.about.highlights.map((h) => `- ${h}`),
    '',
    docs.about.copyrightNotice,
    '',
    '## Créditos & Licenças',
    '',
    docs.credits.intro,
    '',
    ...docs.credits.team.map((m) => `- **${m.role}:** ${m.name} — ${m.detail}`),
    '',
    '### Bibliotecas de Terceiros',
    '',
    ...docs.credits.thirdPartyLicenses.map(
      (l) => `- **${l.name}** (${l.version}) — ${l.license} — ${l.url}`,
    ),
    '',
    `## ${docs.terms.title}`,
    '',
    `_${docs.terms.statusNote}_`,
    '',
    ...docs.terms.sections.flatMap((s) => [`### ${s.title}`, '', s.body, '']),
    `## ${docs.privacy.title}`,
    '',
    `_${docs.privacy.statusNote}_`,
    '',
    ...docs.privacy.sections.flatMap((s) => [`### ${s.title}`, '', s.body, '']),
  ];
  return lines.join('\n');
}

export function openAboutLegal(tab: AboutLegalTab = 'about'): void {
  window.dispatchEvent(new CustomEvent('prism:open-about', { detail: { tab } }));
}
