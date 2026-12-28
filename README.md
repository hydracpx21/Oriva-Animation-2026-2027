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

