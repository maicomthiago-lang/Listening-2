# Listen

Aplicativo PWA e Android para identificar faixas, organizar metadados e baixar audio/video do YouTube com `yt-dlp`. O projeto combina a interface e o backend Flask do Listen com Capacitor e armazenamento de historico SQLite no APK.

## Execucao local

Requer Python 3.14 de 64 bits.

```powershell
py -3.14 -m pip install -r requirements.txt
Copy-Item .env.example .env
# Configure AUDD_API_TOKEN no .env, se quiser reconhecimento real
py -3.14 server.py
```

Abra http://127.0.0.1:8000. O AudD e necessario somente para reconhecimento. `yt-dlp` e `imageio-ffmpeg` sao instalados pelas dependencias Python; FFmpeg e usado para converter audio em MP3 e remuxar video MP4.

## Download de midia

Na faixa identificada, escolha **Baixar audio/video**, informe a URL https de um video do YouTube, selecione audio ou video e confirme. O servidor usa `yt-dlp`; audio e convertido para MP3 e video e limitado a resolucao escolhida e salvo em MP4. O PWA inicia um download do navegador. Em Android, o Capacitor transfere o arquivo em fluxo para `Documentos/Listen/<pasta>/` e mantem o historico no SQLite privado do aplicativo.

Salve apenas conteudo que voce tenha direito de baixar.

### Deploy

O backend local ou um servidor proprio pode enviar arquivos grandes. A Vercel limita a resposta das funcoes a cerca de 4,5 MB; este app rejeita arquivos acima de 4 MiB para evitar uma falha generica 500. Para producao, hospede o endpoint `/api/download` em um servidor proprio e configure `window.LISTEN_DOWNLOAD_API_BASE` em `index.html` com a URL HTTPS do backend. Para o APK, configure `NATIVE_API_BASE` no inicio de `static/app.js`. Para chamadas do PWA em outro dominio, inclua a origem do PWA em `LISTEN_ALLOWED_ORIGINS` no servidor.

No Android, execute `npm install`, `npm run build` e `npx cap sync android`; depois abra com `npm run android:open`. Android Studio, Android SDK e Java 21 sao necessarios para gerar o APK. O banco SQLite fica no armazenamento privado do app e e criado em runtime; nao e um arquivo embutido no APK.

Configure `AUDD_API_TOKEN`, `FLASK_SECRET_KEY` e, para playlist YouTube, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` nas variaveis de ambiente. Nao publique arquivos `.env`.

## Testes

```powershell
py -3.14 -m unittest discover -s tests -v
npm run build
npm run test:storage
npx cap sync android
```

A suite testa a API de download com `yt-dlp` simulado, alem dos demais endpoints. O teste real confirma acesso ao YouTube, conversao e entrega de audio/video. A instalacao do APK e SQLite foram testados no emulador; o download de midia no APK requer configurar a URL HTTPS de um backend acessivel pelo aparelho/emulador.
