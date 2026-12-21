# Catty — redesign de Seu progresso
Implementação para a homologação RC 1 (base `db79aa1`, branch `katy-homologacao-rc1`), conforme o plano aprovado de 21/12/2026.

## Escopo
- Dashboard responsivo com indicadores, atividade de 7/30 dias, habilidades sem avaliação fictícia, recomendação e CTA para a conversa existente.
- Memória com cartões, pesquisa sem distinção de acentos/caixa, categorias, inclusão manual em modal, revisão de frases (mostrar resposta, avançar/voltar) e exclusão confirmada.
- Estados de carregamento, indisponibilidade, erro/retry, vazio e operação pendente. O histórico de falas da visita continua disponível para visitantes.
- Navegação, assets da Catty, login, sessão, configuração, instalação PWA e políticas SQL originais preservados. Não há migration ou novo serviço.

## Dados
`practice_sessions.ended_at` não nulo define a sessão concluída. O gráfico agrupa por dia civil do fuso local; a sequência inclui hoje se houve prática, senão termina ontem. O contador usa os registros concluídos disponíveis para o proprietário; datas inválidas/futuras não são colocadas no gráfico. Leituras têm filtro explicito de proprietário, ordenação determinística e páginas de 200 registros, sem o limite anterior de 50 correções. RLS existente continua sendo a barreira de autorização no banco. Nenhum histórico integral de voz é armazenado.

Avaliações de competências não têm fonte estruturada: permanecem “Sem avaliação”. Revisão usa apenas correções salvas, sem pontuação ou avaliação automática. A transcrição atual não fornece correções estruturadas verificáveis; a captura automática foi mantida fora do escopo, com cadastro manual consentido. Em caso de crescimento elevado do volume de sessões/memória, avaliar agregação paginada no servidor com uma migration separada.

## Validação local
Assemble a RC em uma pasta temporária, como o script de build do kit (sem baixar componentes de infraestrutura):
```bash
app=$(mktemp -d)
cp -a src server public supabase scripts tests package.json package-lock.json tsconfig.json vite.config.ts index.html .env.example "$app/"
cp -a staging/katy/overlay/. "$app/"
cd "$app"
npm ci --ignore-scripts
npm run lint
npm run build
TZ=America/Sao_Paulo node --import tsx --test tests/progress.test.mjs
TZ=America/New_York node --import tsx --test tests/progress.test.mjs
npm test
```

Browser: iniciar Vite na pasta montada com `VITE_SUPABASE_URL=https://catty-test.supabase.co` e `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test`. Em outro terminal, executar `python staging/katy/test-progress-browser.py` a partir do repositório, com Playwright para Python e Chromium instalado. O script intercepta a API e usa exclusivamente fixtures sintéticas. `CHROMIUM_PATH`, `CATTY_TEST_URL` e `CATTY_TEST_ARTIFACTS` são opcionais.

### Resultado observado
- ESLint e TypeScript/Vite + postbuild: aprovados.
- 5 testes de progresso: aprovados em São Paulo e Nova York.
- Chromium: fluxos de contagem, alternância 7/30 dias, salvar/erro/retry, recarregar, busca, filtro, revisão, cancelamento/exclusão e CTA aprovados; larguras 320, 375, 768, 1024 e 1440 px sem overflow horizontal, inclusive gráfico de 30 dias. Uma segunda conta simulada vê somente seus registros e zero sessões; visitante mantém dados indisponíveis e métricas da visita.
- Suíte completa: 45 aprovados, 3 falhas, 2 ignorados (testes live opt-in). Reexecutada na base de RC com mesmo conjunto: mesmas três falhas legadas: mensagens de quota/chave Gemini, exigência do Gemini quando há chave OpenAI legada e regex de inserção de sessão autenticada que espera uma forma antiga do código. Não alteradas pelo redesign.
- Inspeção visual do desktop/mobile com dados sintéticos: sem clipping horizontal após ajuste de cabeçalho restrito a Progresso. O carregamento externo de Pacifico não ficou disponível no navegador isolado (fallback tipográfico; CSS original preservado).

As verificações de persistência e isolamento do browser e unitários têm backend simulado; não equivalem a teste real de RLS, migrações, Gemini Live, PWA em aparelho físico ou homologação Vercel. Não houve alteração de credenciais, implantação ou publicação de produção.
