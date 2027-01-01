# Over-Studio-Animation
Professional 3D animation software for modeling, sculpting, character creation, rigging, cinematic cameras, animation, visual effects, lighting, and high-quality rendering. Designed for anime, cartoons, and cinematic 3D productions.

## Aplicativo Android (APK)

O APK empacota a engine completa (interface, editor e projetos) direto no dispositivo.

- Orientação travada em **paisagem** e tela **cheia** (barras do sistema ocultas).
- Contas funcionam **sem servidor**: cadastro e login reais com hash PBKDF2-SHA256,
  sessão persistida por 30 dias no próprio aparelho.
- Projetos, arquivos e configurações ficam no armazenamento local do aplicativo.
- Atualizações são verificadas direto nas releases oficiais do GitHub.

Build e publicação: crie uma tag `vX.Y.Z` (ou rode o workflow *Android Release APK*):
`.github/workflows/android-release.yml` gera o APK assinado e publica na release.


## Aplicativo para PC (Windows)

O instalador `.exe` roda a mesma engine com o servidor embutido no próprio aplicativo
(`dist-electron/server.cjs`), sem precisar de Node instalado na máquina.

```bash
npm install
npm run desktop:dev     # janela Electron apontando para o dev server
npm run build           # gera dist/ (interface) antes do empacotamento
npm run desktop:build   # gera release/desktop/PRISM-ENGINE-<versao>-Setup.exe
npm run desktop:build -- --linux --dir   # versão descompactada para testes
```

- O app sobe em `127.0.0.1` numa porta livre, em modo produção, e guarda os dados em
  `%APPDATA%/PRISM ENGINE`.
- Instalador NSIS por usuário (não exige administrador), com atalhos na área de trabalho
  e no menu Iniciar.
- Links externos abrem no navegador do sistema; a navegação interna fica restrita ao
  servidor embutido.

Workflow: `.github/workflows/desktop-release.yml` compila o instalador no `windows-latest`
e anexa o `.exe` + `.sha256` na release informada.

## Atualização automática (APK e EXE)

O aplicativo verifica a release mais recente do repositório e se atualiza por cima,
preservando projetos e contas.

- `server/updaterRouter.ts` consulta `api.github.com/repos/<owner>/<repo>/releases/latest`
  e devolve apenas ativos de hosts oficiais (`github.com`, `objects.githubusercontent.com`).
- `src/updater/updateService.ts` escolhe o ativo da plataforma: `PRISM-ENGINE-*.apk`
  no Android e `PRISM-ENGINE-*-Setup.exe` no desktop.
- O download mostra progresso, confere o **SHA-256** publicado ao lado do arquivo e instala:
  - Android: intent de instalação do APK (é preciso permitir "instalar apps desconhecidos").
  - Windows: executa o instalador NSIS em modo silencioso.

Ao publicar uma versão nova, suba **os dois arquivos** na release
(`PRISM-ENGINE-<versao>.apk` e `PRISM-ENGINE-<versao>-Setup.exe`, cada um com `.sha256`).

## Programa beta

- Builds `x.y.z-beta.n` mostram o selo **BETA** na barra superior e o painel
  *Programa beta* (`src/beta/betaProgram.ts`, `src/components/beta/BetaProgram.tsx`).
- O período de testes termina em **01/02/2027**; a partir dessa data o painel informa o
  encerramento oficial do beta.
- A versão exibida no painel vem de `package.json`: faça o bump antes de cada build.

## Assinatura

- O APK é assinado com `release/prism-release.jks` (fora do controle de versão) e a senha
  fica em `release/keystore-password.txt`. Guarde as duas: sem essa keystore não é possível
  publicar atualizações que instalem por cima.
- No CI a keystore vem dos secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`. Sem eles o workflow falha de propósito.
- O instalador do Windows não tem certificado Authenticode; o SmartScreen pode pedir
  confirmação ("Mais informações" → "Executar assim mesmo").
