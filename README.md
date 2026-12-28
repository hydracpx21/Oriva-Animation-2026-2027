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

### Assinatura fixa do APK

O Android só aceita atualização por cima se todos os builds usarem a mesma chave. Gere
o keystore uma única vez e cadastre como secrets do repositório:

```bash
keytool -genkeypair -v -keystore orvia-release.jks -storetype JKS \
  -keyalg RSA -keysize 2048 -validity 10000 -alias orvia

gh secret set ANDROID_KEYSTORE_BASE64 --body "$(base64 -w0 orvia-release.jks)"
gh secret set ANDROID_KEYSTORE_PASSWORD --body "<senha do keystore>"
gh secret set ANDROID_KEY_ALIAS --body orvia
gh secret set ANDROID_KEY_PASSWORD --body "<senha da chave>"
```

Sem esses secrets o workflow gera uma chave descartável a cada execução: o APK instala
normalmente, mas a próxima versão exige desinstalar antes.
Guarde o `orvia-release.jks` fora do repositório — ele está no `.gitignore`.

