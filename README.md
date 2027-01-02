# PS ENGINE

Engine completa de animação e criação 2D/3D para PC e Android: modelagem, escultura, criação de personagem, rigging, câmeras cinematográficas, animação, efeitos visuais, iluminação e render de alta qualidade. Feita para produções de anime, cartoon e cinema 3D.

**Versão oficial:** 1.2.0 — repositório `hydracpx21/Prism-Engine`

## Downloads oficiais

Baixe sempre pela página de releases: <https://github.com/hydracpx21/Prism-Engine/releases/latest>

| Plataforma | Arquivo | Observação |
| --- | --- | --- |
| Android | `PS-ENGINE-v1.2.0.apk` | Assinado com a chave oficial; instala por cima da versão anterior |
| Windows (PC) | `PS-ENGINE-1.2.0-Setup.exe` | Instalador NSIS, x64 |
| Verificação | `*.sha256` | Hash SHA-256 publicado ao lado de cada arquivo |

## Atualização automática dentro do aplicativo

A engine consulta a release oficial e avisa quando existe versão nova.

- **Android:** baixa o APK pelo próprio app, valida o SHA-256 e abre o instalador do sistema.
- **PC:** baixa o `Setup.exe` pelo app, valida o SHA-256 e abre o instalador.
- O servidor interno (`server/updaterRouter.ts`) resolve os assets da release e o cliente
  (`src/updater/updateService.ts` + `src/components/updater/UpdateModal.tsx`) faz o download
  com progresso e verificação de integridade.
- Repositório configurável por `PRISM_GITHUB_REPO` (servidor).

## Android (APK)

O APK empacota a engine completa (interface, editor e projetos) direto no dispositivo.

- Orientação travada em **paisagem** e tela **cheia** (barras do sistema ocultas).
- Contas funcionam **sem servidor**: cadastro e login reais com hash PBKDF2-SHA256,
  sessão persistida por 30 dias no próprio aparelho.
- Projetos, arquivos e configurações ficam no armazenamento local do aplicativo.

## PC (instalador)

O aplicativo desktop roda a mesma engine em uma janela Electron com servidor interno embutido.

```bash
npm install
npm run desktop:exe   # gera release/desktop/PS-ENGINE-<versao>-Setup.exe
```

## Desenvolvimento

```bash
npm install
npm run dev      # servidor + interface em http://localhost:3000
npm run build    # build de produção (dist/)
npm run lint     # checagem de tipos
```

Build e publicação: crie uma tag `vX.Y.Z` (ou rode os workflows *Android Release APK* e
*Desktop Release*) — `.github/workflows/android-release.yml` e
`.github/workflows/desktop-release.yml` geram os artefatos `PS-ENGINE-*` com SHA-256 e
publicam na release correspondente.

© PS ENGINE — todos os direitos reservados.
