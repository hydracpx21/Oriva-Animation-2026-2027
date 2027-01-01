/**
 * Créditos Oficiais Permanentes da PRISM ENGINE.
 *
 * SOMENTE LEITURA: Este arquivo é a única fonte oficial dos créditos.
 * Não há persistência em localStorage, importação ou permissão de edição pela interface.
 * Para alterar qualquer informação, edite diretamente este arquivo no código-fonte.
 */

export interface OfficialCreditEntry {
  readonly id: string;
  readonly role: string;
  readonly value: string;
  readonly detail: string;
  readonly badge?: string;
}

export interface OfficialThirdPartyLicense {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly role: string;
  readonly license: string;
  readonly copyright: string;
  readonly notice: string;
  readonly url: string;
}

export const OFFICIAL_CREDITS = Object.freeze({
  appName: 'PRISM ENGINE',
  studio: 'DMC Studio Power',
  director: 'Carlos Anderson',
  support: 'Lucas Oliveira',
  region: 'Japão 🇯🇵 e Brasil 🇧🇷',
  technology: 'Godot Engine (MIT License)',
  collaboration: 'GitHub',
  intro:
    'Reconhecimento oficial permanente à direção, apoio, região, tecnologia e colaboração responsáveis pela PRISM ENGINE.',
  entries: Object.freeze<OfficialCreditEntry[]>([
    Object.freeze({
      id: 'studio',
      role: 'Estúdio',
      value: 'DMC Studio Power',
      detail: 'Estúdio responsável pela direção criativa, produto e visão da PRISM ENGINE.',
      badge: 'OFICIAL',
    }),
    Object.freeze({
      id: 'director',
      role: 'Diretor',
      value: 'Carlos Anderson',
      detail: 'Direção geral, arquitetura de sistemas e desenvolvimento principal.',
    }),
    Object.freeze({
      id: 'support',
      role: 'Apoio',
      value: 'Lucas Oliveira',
      detail: 'Apoio estratégico, testes, validação e suporte ao projeto.',
    }),
    Object.freeze({
      id: 'region',
      role: 'Região',
      value: 'Japão 🇯🇵 e Brasil 🇧🇷',
      detail: 'Colaboração internacional unindo engenharia e criatividade entre Japão e Brasil.',
    }),
    Object.freeze({
      id: 'technology',
      role: 'Tecnologia',
      value: 'Godot Engine (MIT License)',
      detail: 'Arquitetura de nós, recursos de editor e coleção oficial de ícones SVG sob licença MIT.',
      badge: 'MIT',
    }),
    Object.freeze({
      id: 'collaboration',
      role: 'Colaboração',
      value: 'GitHub',
      detail: 'Controle de versão, histórico de desenvolvimento e distribuição colaborativa.',
    }),
  ]),
  thirdPartyIntro:
    'Principais tecnologias de código aberto e atribuições de licença preservadas nesta compilação.',
  thirdPartyLicenses: Object.freeze<OfficialThirdPartyLicense[]>([
    Object.freeze({
      id: 'godot-engine-mit',
      name: 'Godot Engine & Editor Icons',
      version: '4.x',
      role: 'Tecnologia & Ícones',
      license: 'MIT',
      copyright:
        'Copyright (c) 2014-present Godot Engine contributors (see AUTHORS.md). Copyright (c) 2007-2014 Juan Linietsky, Ariel Manzur.',
      notice:
        'Ícones vetoriais SVG e referências de design distribuídos sob a licença MIT. Texto integral da licença preservado em /icons/editor/LICENSE.txt.',
      url: 'https://github.com/godotengine/godot/blob/master/LICENSE.txt',
    }),
    Object.freeze({
      id: 'react',
      name: 'React',
      version: '19.0.0',
      role: 'Interface',
      license: 'MIT',
      copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
      notice: 'Distribuído sob a licença MIT.',
      url: 'https://github.com/facebook/react/blob/main/LICENSE',
    }),
    Object.freeze({
      id: 'three',
      name: 'Three.js',
      version: '0.171.0',
      role: 'Renderização 3D',
      license: 'MIT',
      copyright: 'Copyright © 2010-2025 three.js authors.',
      notice: 'Motor WebGL para renderização de cenas, materiais, luzes e animação 3D.',
      url: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE',
    }),
    Object.freeze({
      id: 'zustand',
      name: 'Zustand',
      version: '5.0.2',
      role: 'Estado',
      license: 'MIT',
      copyright: 'Copyright (c) 2019 Paul Henschel.',
      notice: 'Gerenciamento reativo de estado da aplicação.',
      url: 'https://github.com/pmndrs/zustand/blob/main/LICENSE',
    }),
    Object.freeze({
      id: 'lucide-react',
      name: 'Lucide React',
      version: '0.469.0',
      role: 'Ícones',
      license: 'ISC',
      copyright: 'Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022.',
      notice: 'Biblioteca de ícones vetoriais da interface.',
      url: 'https://github.com/lucide-icons/lucide/blob/main/LICENSE',
    }),
    Object.freeze({
      id: 'jszip',
      name: 'JSZip',
      version: '3.10.2',
      role: 'Empacotamento',
      license: 'MIT / GPLv3',
      copyright:
        'Copyright (c) Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso.',
      notice: 'Compactação e exportação de projetos.',
      url: 'https://github.com/Stuk/jszip/blob/main/LICENSE.markdown',
    }),
    Object.freeze({
      id: 'mp4-muxer',
      name: 'mp4-muxer',
      version: '5.2.2',
      role: 'Vídeo',
      license: 'MIT',
      copyright: 'Copyright (c) Vanilagy.',
      notice: 'Multiplexação de renderizações em formato MP4 no cliente.',
      url: 'https://github.com/Vanilagy/mp4-muxer/blob/main/LICENSE',
    }),
    Object.freeze({
      id: 'express',
      name: 'Express',
      version: '5.3.0',
      role: 'Servidor',
      license: 'MIT',
      copyright: 'Copyright (c) 2009-2014 TJ Holowaychuk, StrongLoop, Inc.',
      notice: 'Camada HTTP para APIs de projeto, autenticação local e integrações.',
      url: 'https://github.com/expressjs/express/blob/master/LICENSE',
    }),
    Object.freeze({
      id: 'vite',
      name: 'Vite',
      version: '6.0.5',
      role: 'Build',
      license: 'MIT',
      copyright: 'Copyright (c) 2019-present Yuxi (Evan) You and Vite contributors.',
      notice: 'Ferramenta de desenvolvimento e empacotamento frontend.',
      url: 'https://github.com/vitejs/vite/blob/main/LICENSE',
    }),
  ]),
  footerNote: 'DMC Studio Power · PRISM ENGINE · Créditos permanentes (somente leitura).',
});
