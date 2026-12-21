# Katy — kit Render para homologação restrita

Candidato `4683e23` sobre a base de produção `b6c1cc0`, sem alterar a main. O script monta o aplicativo em diretório separado aplicando apenas os arquivos em `overlay/`.
Este kit se destina a um repositório separado ou a uma branch explicitamente
escolhida e a um **novo** serviço de teste; não importe para o serviço Catty
público. Não cria, copia ou conecta a nenhum banco da conta Supabase. O
PostgreSQL é local e efêmero; a reinicialização descarta dados de teste.

- Plano: Free. Use a raiz do repositório (Root Directory vazio). Build: `bash staging/katy/build.sh`. Start: `cd staging/katy && node homologacao-local.mjs`.
- Health: `/__health`. Auto-deploy: desligado.
- Defina `CATTY_STAGE_MODE=render`, `CATTY_STAGE_INVITE` com segredo forte de
  pelo menos 24 caracteres e senha **exclusiva de teste** em
  `CATTY_DEMO_PASSWORD` (16+ caracteres). Não versione os valores.
- Depois da tela do código, entre na Katy como `qa_catty_b` com a senha de teste.
- A prévia permite testar interface, login, preferências e memória separadamente.
  O cadastro e a recuperação são testados localmente via Mailpit, não expostos
  na prévia. Não existe caixa de e-mail pública.
- Gemini Live e WebSocket **não** estão expostos neste kit. Este candidato de
  prévia não testa voz real nem substitui homologação em aparelhos físicos.
