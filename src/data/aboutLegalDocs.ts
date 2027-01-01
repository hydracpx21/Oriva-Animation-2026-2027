/**
 * Documentos Institucionais & Legais Oficiais da PRISM ENGINE.
 *
 * SOMENTE LEITURA: Todos os textos (Sobre, Créditos & Licenças, Termos de Uso
 * e Política de Privacidade) são permanentes e definidos exclusivamente no código-fonte.
 * Não há persistência em localStorage, importação ou edição pela interface.
 */

import { OFFICIAL_CREDITS } from './officialCredits';

export type AboutLegalTab = 'about' | 'credits' | 'terms' | 'privacy';

export interface LegalSection {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

export interface CreditMember {
  readonly id: string;
  readonly role: string;
  readonly name: string;
  readonly detail: string;
}

export interface ThirdPartyLicense {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly role: string;
  readonly license: string;
  readonly copyright: string;
  readonly notice: string;
  readonly url: string;
}

export interface LegalDocument {
  readonly title: string;
  readonly lastUpdated: string;
  readonly statusNote: string;
  readonly sections: readonly LegalSection[];
}

export interface PrismInstitutionalDocs {
  readonly lastUpdated: string;
  readonly identity: {
    readonly appName: string;
    readonly engineVersion: string;
    readonly packageVersion: string;
    readonly primaryTech: string;
    readonly developer: string;
    readonly owner: string;
    readonly director: string;
    readonly supportName: string;
    readonly region: string;
    readonly collaboration: string;
    readonly technologyLicense: string;
    readonly copyrightYear: string;
  };
  readonly about: {
    readonly tagline: string;
    readonly description: string;
    readonly highlights: readonly string[];
    readonly copyrightNotice: string;
  };
  readonly credits: {
    readonly intro: string;
    readonly team: readonly CreditMember[];
    readonly thirdPartyIntro: string;
    readonly thirdPartyLicenses: readonly ThirdPartyLicense[];
  };
  readonly terms: LegalDocument;
  readonly privacy: LegalDocument;
}

export const OFFICIAL_INSTITUTIONAL_DOCS: PrismInstitutionalDocs = Object.freeze({
  lastUpdated: '2027-01-01',
  identity: Object.freeze({
    appName: OFFICIAL_CREDITS.appName,
    engineVersion: '2026.1.0-lts',
    packageVersion: '1.1.3',
    primaryTech: 'Godot Engine (MIT) · React + Three.js + PRISM Script',
    developer: OFFICIAL_CREDITS.studio,
    owner: OFFICIAL_CREDITS.studio,
    director: OFFICIAL_CREDITS.director,
    supportName: OFFICIAL_CREDITS.support,
    region: OFFICIAL_CREDITS.region,
    collaboration: OFFICIAL_CREDITS.collaboration,
    technologyLicense: OFFICIAL_CREDITS.technology,
    copyrightYear: '2026–2027',
  }),
  about: Object.freeze({
    tagline:
      'Engine oficial de criação, modelagem, animação e desenvolvimento de jogos 2D e 3D.',
    description:
      'A PRISM ENGINE, desenvolvida pela DMC Studio Power sob direção de Carlos Anderson e apoio de Lucas Oliveira, é uma plataforma integrada para criação 2D e 3D em tempo real. Reúne modelagem, animação, rigging, física, materiais PBR, shaders, terreno, água, vegetação, áudio espacial, IA, navegação, scripting visual (Blueprints) e linguagem oficial PRISM Script (PS), com otimização para PC e Android.',
    highlights: Object.freeze([
      'Registro oficial de 1.274 recursos únicos de desenvolvimento 2D e 3D (274 nativos + 1.000 recursos profissionais expandidos) integrados ao runtime.',
      'Projetos locais reais com pasta dedicada no armazenamento e manifesto Projeto.prism sincronizado em tempo real.',
      'Editor 2D e 3D em tempo real com renderização WebGL (Three.js), iluminação, câmeras, shaders, terreno, água e vegetação.',
      'Sistema completo de animação, timeline, curvas, rigging, áudio espacial, IA e navegação com execução via API Resources.* em PRISM Script (PS).',
      'Arquitetura de nós e coleção oficial de ícones SVG baseados em Godot Engine (MIT License), preservando os avisos de licença.',
      'Desenvolvimento colaborativo e controle de versão via GitHub, unindo Japão 🇯🇵 e Brasil 🇧🇷.',
    ]),
    copyrightNotice:
      '© 2026–2027 DMC Studio Power · PRISM ENGINE. Todos os direitos reservados.',
  }),
  credits: Object.freeze({
    intro: OFFICIAL_CREDITS.intro,
    team: Object.freeze(
      OFFICIAL_CREDITS.entries.map((e) =>
        Object.freeze({
          id: e.id,
          role: e.role,
          name: e.value,
          detail: e.detail,
        }),
      ),
    ),
    thirdPartyIntro: OFFICIAL_CREDITS.thirdPartyIntro,
    thirdPartyLicenses: OFFICIAL_CREDITS.thirdPartyLicenses,
  }),
  terms: Object.freeze({
    title: 'Termos de Uso',
    lastUpdated: '2027-01-01',
    statusNote:
      'Registro oficial permanente da PRISM ENGINE (DMC Studio Power). Documento somente leitura, modificável exclusivamente no código-fonte.',
    sections: Object.freeze([
      Object.freeze({
        id: 't_1',
        title: '1. Titularidade e Identificação Oficial',
        body: 'A PRISM ENGINE é um software mantido pela DMC Studio Power, sob direção de Carlos Anderson, com apoio de Lucas Oliveira e colaboração internacional entre Japão 🇯🇵 e Brasil 🇧🇷 via GitHub.',
      }),
      Object.freeze({
        id: 't_2',
        title: '2. Licença de Uso e Projetos Criados',
        body: 'A PRISM ENGINE é disponibilizada para criação, edição, animação, simulação e desenvolvimento de jogos e experiências 2D e 3D em PC e Android. Os projetos originais, cenas, scripts e conteúdos criados por você pertencem integralmente a você.',
      }),
      Object.freeze({
        id: 't_3',
        title: '3. Tecnologias de Código Aberto e Atribuição MIT',
        body: 'A engine utiliza tecnologias consolidadas de código aberto, incluindo Godot Engine (MIT License) e sua coleção oficial de ícones SVG de editor, além de React, Three.js, Zustand, Lucide React, JSZip, mp4-muxer, Express e Vite. Os avisos de direitos autorais e textos de licença exigidos permanecem preservados na aba Créditos & Licenças e em /icons/editor/LICENSE.txt.',
      }),
      Object.freeze({
        id: 't_4',
        title: '4. Ativos e Recursos de Terceiros',
        body: 'Ao importar modelos 3D, texturas, áudios, fontes, bibliotecas ou scripts externos para um projeto, cabe ao usuário verificar e cumprir a licença original de cada ativo antes de redistribuir ou publicar obras comerciais.',
      }),
      Object.freeze({
        id: 't_5',
        title: '5. Integridade do Registro Oficial',
        body: 'Os créditos oficiais, informações institucionais, Termos de Uso e Política de Privacidade desta compilação são registros permanentes e somente leitura, não podendo ser alterados ou sobrescritos pela interface do aplicativo.',
      }),
      Object.freeze({
        id: 't_6',
        title: '6. Atualizações e Evolução da Plataforma',
        body: 'Recursos do editor, APIs de PRISM Script (PS), componentes de runtime e integrações opcionais podem ser aprimorados ou expandidos pela DMC Studio Power ao longo do ciclo oficial de desenvolvimento no GitHub.',
      }),
    ]),
  }),
  privacy: Object.freeze({
    title: 'Política de Privacidade',
    lastUpdated: '2027-01-01',
    statusNote:
      'Registro oficial permanente da PRISM ENGINE (DMC Studio Power). Documento somente leitura, modificável exclusivamente no código-fonte.',
    sections: Object.freeze([
      Object.freeze({
        id: 'p_1',
        title: '1. Armazenamento Local de Projetos (Projeto.prism)',
        body: 'Os projetos criados na PRISM ENGINE são armazenados diretamente em pastas locais no ambiente configurado do servidor, identificados pelo arquivo Projeto.prism. Criações, edições, renomeações e exclusões são sincronizadas em tempo real com o disco local, com backups automáticos para recuperação.',
      }),
      Object.freeze({
        id: 'p_2',
        title: '2. Preferências Locais do Editor',
        body: 'Configurações de interface, idioma, atalhos, desempenho e preferências visuais são mantidas localmente no navegador (localStorage). Documentos oficiais (Sobre, Créditos, Termos de Uso e Privacidade) não são armazenados nem sobrescritos por dados locais do usuário.',
      }),
      Object.freeze({
        id: 'p_3',
        title: '3. Coleta de Dados e Serviços Externos',
        body: 'A PRISM ENGINE prioriza operação local e não comercializa dados pessoais. Serviços externos ou recursos de rede (como verificação de atualizações, colaboração ou links oficiais do GitHub e comunidade) só são acionados quando utilizados explicitamente pelo usuário.',
      }),
      Object.freeze({
        id: 'p_4',
        title: '4. Permissões de Dispositivo (Câmera e Microfone)',
        body: 'O acesso a câmera ou microfone é solicitado exclusivamente quando o usuário ativa manualmente ferramentas que dependem desses sensores, como captura facial, rastreamento ou gravação/análise de áudio para lip sync.',
      }),
      Object.freeze({
        id: 'p_5',
        title: '5. Segurança e Responsabilidade sobre Projetos',
        body: 'Como os projetos permanecem sob controle direto no armazenamento local, recomenda-se manter cópias de segurança externas ou versionamento próprio (por exemplo, via GitHub) para preservar arquivos importantes.',
      }),
    ]),
  }),
});

export type OrviaInstitutionalDocs = PrismInstitutionalDocs;

export function getOfficialInstitutionalDocs(): PrismInstitutionalDocs {
  return OFFICIAL_INSTITUTIONAL_DOCS;
}

export function getImmutableCreditsSnapshot(): PrismInstitutionalDocs['credits'] {
  return OFFICIAL_INSTITUTIONAL_DOCS.credits;
}

export function openAboutLegal(tab: AboutLegalTab = 'about'): void {
  window.dispatchEvent(new CustomEvent('prism:open-about', { detail: { tab } }));
}
