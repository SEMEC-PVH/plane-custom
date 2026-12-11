# SEMEC Bot se apresenta: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o SEMEC Bot manda uma apresentação em privado a quem entra no Slack, uma vez a quem já está (disparo manual), e mostra o mesmo texto na aba "Início".

**Architecture:** um gerador puro de blocos (`src/slack/apresentacao.ts`) usado por dois handlers novos do Bolt (`team_join`, `app_home_opened`) e por um script avulso (`src/apresentar.ts`) que roda dentro do container. Sem estado persistido.

**Tech Stack:** Node 22, TypeScript via tsx, `@slack/bolt` 4 (Socket Mode), testes com `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-10-apresentacao-bot-design.md`

## Global Constraints

- Tudo em `integracoes/ponte-slack/`; textos em português.
- Nenhum escopo novo no app; nada de dado fiscal ou segredo nas mensagens.
- Commits com prefixo `semec:`, sem atribuição a IA; hook de pre-commit pode exigir `--no-verify` (pnpm ausente na máquina).
- Versão nova: `0.3.0` (package.json, `PONTE_SLACK_RELEASE` no compose da `semec` e da `stack`).
- O envio para a equipe toda (`--enviar`) só com o OK do Pedro.
- Testes: `npm test` e `npm run typecheck` na pasta da ponte.

## Review Focus

- Usuário que entra sendo bot ou app (`is_bot`) não recebe nada → teste na Task 2.
- `app_home_opened` da aba "messages" não chama `views.publish` → teste na Task 2.
- Falha do Slack ao enviar a um membro no disparo não interrompe os demais e aparece no relatório → teste na Task 3.
- `users.list` paginado (mais de uma página) junta todos os membros → teste na Task 3.
- Dois projetos no mesmo canal: o canal aparece uma vez só → teste na Task 1.

---

### Task 1: Gerador da apresentação

**Files:**
- Create: `integracoes/ponte-slack/src/slack/apresentacao.ts`
- Test: `integracoes/ponte-slack/teste/apresentacao.test.ts`

**Interfaces:**
- Produces: `export type Apresentacao = { text: string; blocks: unknown[] }` e `export function apresentacao(canais: string[]): Apresentacao` — `canais` são ids de canal (`C…`), já na ordem desejada; a função remove repetidos.

- [ ] **Step 1: testes**
  - `apresentacao(["C1","C2","C1"])`: `text` não vazio e começa com "Oi, eu sou o SEMEC Bot"; o JSON dos blocos contém `<#C1>` e `<#C2>` uma vez cada.
  - Os blocos mencionam "Pegar pra mim", "Criar issue no Plane", "Gitea", "#reunioes" e "#ferramentas".
  - `apresentacao([])` não quebra e omite a linha de canais.
- [ ] **Step 2:** `npm test` → FAIL (módulo inexistente).
- [ ] **Step 3:** implementar com blocos `header` + `section` (mrkdwn) + `divider`, nas 7 seções da spec. Canais: linha "Canais dos sistemas: <#C1> <#C2>".
- [ ] **Step 4:** `npm test` e `npm run typecheck` → PASS.
- [ ] **Step 5:** commit `semec: ponte-slack: texto de apresentação do bot`.

### Task 2: Handlers `team_join` e `app_home_opened`

**Files:**
- Modify: `integracoes/ponte-slack/src/slack/app.ts`
- Test: `integracoes/ponte-slack/teste/app.test.ts`

**Interfaces:**
- Consumes: `apresentacao(canais)` da Task 1.
- Produces (exportadas de `app.ts`, testáveis sem Bolt):
  - `canaisDosProjetos(cfg: Config): string[]` — `cfg.projetos.map(p => p.canal)`.
  - `boasVindas(chat: Postar com blocks, usuario: { id: string; is_bot?: boolean; deleted?: boolean }, ap: Apresentacao, log): Promise<void>` — ignora bot/apagado; `postMessage({ channel: id, text, blocks })`; erro só no log; nunca lança.
  - `publicarInicio(views: { publish(a: { user_id: string; view: unknown }): Promise<unknown> }, evento: { user: string; tab?: string }, ap, log): Promise<void>` — só com `tab === "home"`; view `{ type: "home", blocks }`; erro só no log.

- [ ] **Step 1: testes** — `boasVindas` envia para `U1` com `blocks`; não envia para `is_bot: true` nem `deleted: true`; erro do `postMessage` vira 1 linha de log sem lançar. `publicarInicio` publica com `tab: "home"` (`view.type === "home"`) e não publica com `tab: "messages"`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** implementar as funções e registrar em `criarApp`: `app.event("team_join", ({ event, client }) => boasVindas(client.chat, event.user, ap, log))` e `app.event("app_home_opened", ({ event, client }) => publicarInicio(client.views, event, ap, log))`, com `ap = apresentacao(canaisDosProjetos(cfg))` calculado uma vez.
- [ ] **Step 4:** `npm test` e `npm run typecheck` → PASS.
- [ ] **Step 5:** commit `semec: ponte-slack: boas-vindas a quem entra e aba Início`.

### Task 3: Disparo único para quem já está

**Files:**
- Create: `integracoes/ponte-slack/src/apresentar.ts`
- Test: `integracoes/ponte-slack/teste/apresentar.test.ts`

**Interfaces:**
- Consumes: `apresentacao` e `Apresentacao` (Task 1). Não reusa `boasVindas`, porque o disparo precisa saber quem falhou.
- Produces:
  - `type Membro = { id: string; name?: string; real_name?: string; is_bot?: boolean; deleted?: boolean }`
  - `listarMembros(users: { list(a: { cursor?: string; limit: number }): Promise<{ members?: Membro[]; response_metadata?: { next_cursor?: string } }> }): Promise<Membro[]>` — segue `next_cursor` até vazio.
  - `paraApresentar(membros: Membro[]): Membro[]` — tira `is_bot`, `deleted` e `id === "USLACKBOT"`.
  - `apresentarA(chat, membros, ap, { esperar: (ms: number) => Promise<void> }): Promise<{ enviados: string[]; falhas: { id: string; erro: string }[] }>` — sequencial, `esperar(1000)` entre envios, continua após falha.
  - Bloco `main` (só quando executado direto, `import.meta.url` == argv[1]): lê `SLACK_BOT_TOKEN` e `PROJETOS_JSON` (padrão `./projetos.json`), usa `new WebClient` de `@slack/web-api` (vem com o Bolt; importar de `@slack/bolt` se o pacote não for dependência direta). Sem `--enviar`: imprime "Simulação: N pessoas" e os nomes. Com `--enviar`: envia e imprime o relatório; sai com código 1 se houver falhas.

- [ ] **Step 1: testes** — `listarMembros` com duas páginas junta tudo; `paraApresentar` filtra bot, apagado e Slackbot; `apresentarA` com falha no 2º de 3 → `enviados` com 2, `falhas` com o id e a mensagem, e `esperar` chamado entre envios.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npm test` e `npm run typecheck` → PASS.
- [ ] **Step 5:** commit `semec: ponte-slack: disparo único da apresentação`.

### Task 4: Manifesto, documentação e versão 0.3.0

**Files:**
- Modify: `integracoes/ponte-slack/slack-app-manifest.yml` — `features.app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false }`; `settings.event_subscriptions.bot_events: [team_join, app_home_opened]`.
- Modify: `integracoes/ponte-slack/GUIA-SLACK.md` — no passo 2, os eventos e a aba Início; em "Como usar no dia a dia", a apresentação e o comando `docker exec <container> node --import tsx src/apresentar.ts [--enviar]`.
- Modify: `integracoes/ponte-slack/README.md` — uma linha sobre a apresentação.
- Modify: `integracoes/ponte-slack/package.json` e `package-lock.json` → `0.3.0`; `deployments/semec/docker-compose.yml` → `PONTE_SLACK_RELEASE:-0.3.0`.

- [ ] **Step 1:** editar; `npm test` e `npm run typecheck` → PASS.
- [ ] **Step 2:** commit `semec: ponte-slack: apresentação do bot (0.3.0)`.

### Task 5: Publicar (operação, com o Pedro)

- [ ] Na página do app A0CR8TA7L4E (navegador): App Home → ligar Home Tab; Event Subscriptions → ligar e adicionar `team_join` e `app_home_opened`; reinstalar o app.
- [ ] Build e push de `git.portovelho.ro.gov.br/semec/plane-ponte-slack:0.3.0` (`git -c core.autocrlf=false archive` da pasta, como no 0.2.0).
- [ ] Push da `semec` (gitea e origin) com o OK do Pedro; copiar o compose para a `stack`, push; Pedro faz "Pull and redeploy".
- [ ] Conferir: abrir a aba Início do SEMEC Bot mostra a apresentação; log sem erro.
- [ ] Rodar a simulação no container, mostrar a lista ao Pedro; só com o OK dele rodar `--enviar` e conferir pelo MCP do Slack.
