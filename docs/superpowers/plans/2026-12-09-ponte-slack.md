# Ponte Plane ↔ Slack — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** serviço `ponte-slack` que publica no Slack os avisos de issue do Plane (canal do
projeto e mensagem privada ao responsável) e traz do Slack para o Plane "Criar issue a partir da
mensagem" e "Pegar pra mim"; mais o guia de configuração do Slack e dos webhooks do Gitea.

**Arquitetura:** processo Node único com duas entradas: um servidor HTTP (`node:http`) que recebe
o webhook do Plane, confere a assinatura e transforma o payload em avisos; e um app Slack Bolt em
Socket Mode que trata atalho, formulário e botão. A lógica fica em funções puras (`interpretar`,
`montarMensagem`, `pegarPraMim`, `criarIssueDaMensagem`) com dependências injetadas; Bolt e
`fetch` só aparecem nas bordas.

**Stack:** Node 22, TypeScript, `tsx`, `node:test` (mesmo padrão do worker do `reunioes-semec`),
`@slack/bolt` 4.x. Sem outras dependências de execução.

**Spec:** `docs/superpowers/specs/2026-12-09-slack-design.md` (aprovado). Diagrama:
`docs/superpowers/specs/2026-12-09-slack-diagrama.excalidraw`.

**Fora deste plano:** o aviso do Portal de Reuniões (parte 4 do spec) fica em plano próprio, no
repositório `reunioes-semec`, depois do aceite do Gava.

## Restrições globais

- Tudo em `integracoes/ponte-slack/`; nenhum arquivo do Plane (`apps/`, `packages/`) é alterado.
  A pasta fica fora do workspace do pnpm (não entra em `pnpm-workspace.yaml`); usa `npm` com
  `package-lock.json` próprio.
- Para o Slack vão só: identificador (`SISC-42`), título, estado, prioridade, nomes de pessoas,
  projeto e link. **Nunca** `description`, `description_html`, `description_json`,
  `comment_html`, `comment_json` nem `comment_stripped`.
- Link de issue: `${PLANE_URL}/${workspaceSlug}/browse/${IDENTIFICADOR}-${sequence_id}/`.
- Webhook do Plane: corpo JSON `{event, action, webhook_id, workspace_id, workspace_slug, data,
activity}`; `X-Plane-Signature` = HMAC-SHA256 hex do corpo cru com o segredo do webhook;
  `action` ∈ `create|update|delete`; em `update` vem um POST por campo alterado, com
  `activity.field`, `old_value`, `new_value` e `activity.actor` (`{id, email, display_name, …}`).
  Em `issue`, `data.assignees` vem expandido (`{id, email, display_name, …}`) e `data.state` é
  `{id, name, color, group}`.
- API do Plane: base `${PLANE_API_URL}/api/v1/workspaces/${slug}`, cabeçalho `X-Api-Key`.
- Estado de "Pegar pra mim": o estado chamado `Em andamento`; se o projeto não tiver, o primeiro
  de grupo `started`. Só muda se o grupo atual for `backlog` ou `unstarted`. Responsáveis:
  sempre acrescenta, nunca remove.
- Texto que registra a origem: criação → `Criada por {nome}, via Slack: {permalink}` na
  descrição; pegar → comentário `{nome} pegou esta issue pelo Slack.`
- Segredos só por variável de ambiente; nada de segredo nem e-mail pessoal versionado.
- Commits com prefixo `semec:`, sem nenhuma linha de coautoria ou atribuição a IA. O hook de
  pre-commit roda `oxfmt` e `oxlint --deny-warnings` nos `.ts`: corrija os avisos em vez de pular
  o hook.
- Sem telemetria nem chamada a serviço externo além do Slack e da API do Plane.

## Variáveis de ambiente (definidas na Tarefa 1)

| Variável                                                  | Uso                                                                              |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `SLACK_BOT_TOKEN` (`xoxb-`) / `SLACK_APP_TOKEN` (`xapp-`) | Bolt em Socket Mode                                                              |
| `PLANE_API_URL`                                           | API por dentro da stack, ex. `http://api:8000`                                   |
| `PLANE_URL`                                               | endereço que as pessoas abrem, para os links                                     |
| `PLANE_WORKSPACE`                                         | `semec`                                                                          |
| `PLANE_API_KEY`                                           | chave do usuário "SEMEC Bot" no Plane                                            |
| `PLANE_WEBHOOK_SECRET`                                    | segredo do webhook do Plane                                                      |
| `PROJETOS_JSON`                                           | caminho do arquivo projeto → canal (padrão `./projetos.json`)                    |
| `EMAILS_JSON`                                             | opcional: `{"email-no-plane":"email-no-slack"}` para quem usa e-mails diferentes |
| `PORTA`                                                   | porta HTTP (padrão `3000`)                                                       |

## Foco de revisão

1. **Webhook repetido** (o Celery do Plane reenvia em falha): o mesmo corpo em até 10 minutos
   gera uma mensagem só. Teste na Tarefa 6.
2. **Responsável sem conta no Slack** (e-mail não acha ninguém): os outros responsáveis recebem;
   a ponte registra no log e não cai. Teste na Tarefa 6.
3. **"Pegar pra mim" de quem já é responsável ou em issue já em andamento**: não duplica o
   responsável e não mexe no estado. Teste na Tarefa 4.
4. **Mensagem do Slack com `<`, `&`, só emoji ou com mais de 255 caracteres na primeira linha**:
   título cortado em 255, HTML escapado, título vazio vira `Issue criada pelo Slack`. Teste na
   Tarefa 5.
5. **Plane fora do ar ao clicar**: a pessoa recebe aviso efêmero de erro e a ponte segue de pé.
   Teste na Tarefa 4.

---

### Tarefa 1: esqueleto, configuração e mapa de pessoas

**Arquivos:**

- Criar: `integracoes/ponte-slack/package.json`, `tsconfig.json`, `.gitignore` (`node_modules`,
  `.env`), `projetos.json`, `src/config.ts`, `teste/config.test.ts`

**Interfaces:**

- Produz:
  - `type Projeto = { projectId: string; identificador: string; canal: string }`
  - `type Config = { slackBotToken; slackAppToken; planeApiUrl; planeUrl; workspace; planeApiKey; webhookSecret: string; porta: number; projetos: Projeto[]; emails: Record<string,string> }`
  - `carregarConfig(env: NodeJS.ProcessEnv, lerArquivo: (p: string) => string): Config`
  - `projetoPorId(cfg, projectId): Projeto | undefined`, `projetoPorCanal(cfg, canal): Projeto | undefined`
  - `emailSlackDe(cfg, emailPlane): string` e `emailPlaneDe(cfg, emailSlack): string` (minúsculas; sem exceção cadastrada, devolve o mesmo e-mail)

- [ ] **Passo 1: `package.json`** com `"type": "module"`, `engines.node >= 22`, scripts
      `start: tsx src/index.ts`, `typecheck: tsc --noEmit`, `test: node --import tsx --test teste/*.test.ts`;
      dependências `@slack/bolt@^4`, `tsx`; dev `typescript`, `@types/node@^22`. `npm install`.
- [ ] **Passo 2: `projetos.json`** com todos os projetos do Plane (hoje 9, contando FERR) (ids reais, via MCP do Plane ou
      `GET /projects/`) e `canal` vazio (`""`), a preencher com os ids dos canais do Slack na
      configuração (Tarefa 7). Projeto com `canal` vazio é ignorado.
- [ ] **Passo 3: testes que falham** em `teste/config.test.ts`:
  - `falta variável obrigatória` → `throws` com mensagem que contém o nome (`PLANE_API_KEY`).
  - `PORTA ausente vira 3000`; `EMAILS_JSON ausente vira {}`.
  - `emailSlackDe usa a exceção e ignora maiúsculas`: `{"Ana@gmail.com":"ana@portovelho.ro.gov.br"}` → `emailSlackDe(cfg,"ana@GMAIL.com") === "ana@portovelho.ro.gov.br"`; `emailPlaneDe` faz o inverso.
  - `projetoPorCanal("")` → `undefined` mesmo com projetos de canal vazio.
- [ ] **Passo 4:** `npm test` → falha. **Passo 5:** implementar `src/config.ts`. **Passo 6:** `npm test` e `npm run typecheck` → passam.
- [ ] **Passo 7: commit** `semec: ponte-slack: esqueleto e configuração`.

### Tarefa 2: assinatura e payloads reais do Plane

**Arquivos:**

- Criar: `src/plane/assinatura.ts`, `src/plane/tipos.ts`, `scripts/capturar-webhooks.ts`,
  `teste/fixtures/*.json`, `teste/assinatura.test.ts`

**Interfaces:**

- Produz:
  - `assinaturaValida(corpo: Buffer, assinatura: string | undefined, segredo: string): boolean` (`crypto.timingSafeEqual`; tamanhos diferentes → `false`)
  - `tipos.ts`: `PayloadPlane`, `IssuePlane` (`id, name, sequence_id, project, priority, state: {id,name,group}, assignees: PessoaPlane[]`), `ComentarioPlane` (`id, issue, project, actor`), `PessoaPlane` (`id, email, display_name`), `Atividade` (`field, old_value, new_value, actor`)

- [ ] **Passo 1: capturar payloads reais.** `scripts/capturar-webhooks.ts`: servidor HTTP que
      grava cada POST em `teste/fixtures/<X-Plane-Event>-<action>-<field|criada>-<n>.json` como
      `{ headers, corpo }` (corpo como string crua). Subir a stack local
      (`docker compose -f docker-compose-local.yml -f docker-compose-local.semec.yml up -d`), com
      `WEBHOOK_ALLOWED_HOSTS=host.docker.internal` no `api` e no `worker`; criar no Plane local um
      webhook com segredo `segredo-de-teste` apontando para `http://host.docker.internal:3999/`, com
      `issue` e `issue_comment`. Na interface web: criar issue com 2 responsáveis, mudar estado,
      acrescentar responsável, tirar responsável, comentar.
- [ ] **Passo 2: conferir e registrar** nos fixtures quais nomes de `activity.field` o Plane
      manda para estado e responsáveis (esperado: `state_id` e `assignee_ids`) e ajustar a constante
      `CAMPOS = { estado: [...], responsaveis: [...] }` em `tipos.ts` para aceitar os nomes vistos
      (manter também `state` e `assignees`). Trocar e-mails reais dos fixtures por `@exemplo.gov.br`.
- [ ] **Passo 3: testes que falham:** fixture gravado com `segredo-de-teste` → `true`; um byte
      do corpo trocado → `false`; cabeçalho ausente → `false`; assinatura de outro tamanho → `false`
      (sem lançar exceção).
- [ ] **Passo 4:** implementar; **Passo 5:** `npm test` passa.
- [ ] **Passo 6: commit** `semec: ponte-slack: assinatura do webhook e payloads de exemplo`.

### Tarefa 3: interpretar o webhook e montar as mensagens

**Arquivos:**

- Criar: `src/avisos.ts`, `src/slack/mensagens.ts`, `teste/avisos.test.ts`, `teste/mensagens.test.ts`

**Interfaces:**

- Consome: `Config`, `projetoPorId` (T1); `PayloadPlane`, `CAMPOS` (T2).
- Produz:
  - `type RefIssue = { projectId: string; issueId: string }`
  - `type Aviso =`
    `| { tipo: "issue_criada"; projeto: Projeto; issue: ResumoIssue }`
    `| { tipo: "estado_mudou"; projeto; issue: ResumoIssue; quem: string }`
    `| { tipo: "comentario"; projeto; ref: RefIssue; quem: string; comentarioId: string }`
    `| { tipo: "atribuido"; projeto; issue: ResumoIssue; emailPlane: string; quem: string }`
  - `type ResumoIssue = RefIssue & { identificador: string; titulo: string; estado: string; prioridade: string; responsaveis: string[] }`
  - `interpretar(p: PayloadPlane, cfg: Config, botUserId: string, suprimidos: (issueId: string, pessoaId: string) => boolean): Aviso[]`
  - `montarMensagem(a: Aviso, cfg: Config, issueDoComentario?: ResumoIssue): { text: string; blocks: unknown[] }`
  - Botão: `action_id: "pegar_pra_mim"`, `value: JSON.stringify(RefIssue)`.

Regras de `interpretar`:

- projeto fora do `projetos.json` ou com canal vazio → `[]`;
- `issue/create` → `issue_criada` + um `atribuido` por responsável;
- `issue/update` com campo de estado → `estado_mudou`;
- `issue/update` com campo de responsáveis → um `atribuido` para cada id em `new_value` que não
  está em `old_value`, pegando e-mail e nome em `data.assignees`;
- `atribuido` some quando o responsável é o próprio `activity.actor` ou quando
  `suprimidos(issueId, pessoaId)` é verdadeiro;
- `issue_comment/create` → `comentario`, exceto quando o autor é o bot;
- qualquer outro evento, campo ou `delete` → `[]`.

- [ ] **Passo 1: testes que falham** (com os fixtures da T2):
  - `issue criada com 2 responsáveis gera 1 issue_criada e 2 atribuido`;
  - `acrescentar 1 responsável a quem já tinha 1 gera só 1 atribuido, para o novo`;
  - `tirar responsável gera []`; `quem se atribui não recebe atribuido`;
  - `suprimido não recebe atribuido`; `comentário do bot gera []`;
  - `projeto sem canal gera []`; `delete gera []`;
  - **sigilo:** para todo fixture, `JSON.stringify(interpretar(...))` e `JSON.stringify(montarMensagem(...))` não contêm o texto de `description_html`/`description_stripped` nem de `comment_html`/`comment_stripped` do fixture;
  - `montarMensagem(issue_criada)` contém `SISC-42`, o título e o link `${PLANE_URL}/semec/browse/SISC-42/`, e tem um botão com `action_id === "pegar_pra_mim"` e `value` que dá parse para `{projectId, issueId}`;
  - `montarMensagem(comentario)` contém o nome de quem comentou e o link, e não contém texto do comentário.
- [ ] **Passo 2:** `npm test` → falha. **Passo 3:** implementar (Block Kit: `section` com
      `mrkdwn` + `actions` com o botão; escapar `&`, `<`, `>` em tudo que vem do Plane).
      **Passo 4:** `npm test` passa.
- [ ] **Passo 5: commit** `semec: ponte-slack: avisos do Plane para o Slack`.

### Tarefa 4: cliente da API do Plane e "Pegar pra mim"

**Arquivos:**

- Criar: `src/plane/api.ts`, `src/acoes/pegar.ts`, `teste/api.test.ts`, `teste/pegar.test.ts`

**Interfaces:**

- Consome: `Config`, `emailPlaneDe` (T1); `RefIssue`, `ResumoIssue` (T3).
- Produz:
  - `class PlaneApi { constructor(cfg: Config, fetchFn: typeof fetch) }`, com:
    `membros(): Promise<PessoaPlane[]>` (workspace, cache de 10 min),
    `estados(projectId): Promise<{id,name,group}[]>` (cache de 10 min),
    `issue(ref: RefIssue): Promise<IssuePlane>`,
    `resumo(ref: RefIssue): Promise<ResumoIssue>`,
    `criarIssue(projectId, dados: {name: string; description_html: string; assignees: string[]}): Promise<IssuePlane>`,
    `atualizarIssue(ref, dados: {assignees?: string[]; state?: string}): Promise<IssuePlane>`,
    `comentar(ref, html: string): Promise<void>`
  - `type Resultado = { ok: true; mensagem: string } | { ok: false; mensagem: string }`
  - `pegarPraMim(ref: RefIssue, quem: {emailSlack: string; nome: string}, deps: {api: PlaneApi; cfg: Config; suprimir: (issueId, pessoaId) => void}): Promise<Resultado>`
  - `type Supressor = { suprimir(issueId, pessoaId): void; suprimido(issueId, pessoaId): boolean }` e `criarSupressor(agora: () => number, validadeMs = 120_000): Supressor` (em `src/acoes/pegar.ts`)

- [ ] **Passo 1: testes que falham** (`fetch` falso que grava as chamadas):
  - `api manda X-Api-Key e usa /api/v1/workspaces/semec/...`; `membros usa o cache na 2ª chamada`;
  - `pegar sem conta no Plane` → `{ok:false}` com mensagem que contém `não tem conta no Plane` e nenhuma chamada de escrita;
  - `pegar acrescenta sem remover`: responsáveis `[a]`, clica `b` → PATCH com `assignees: [a, b]`;
  - `pegar issue em backlog muda para "Em andamento"`; `sem "Em andamento" usa o 1º estado started`;
  - `pegar issue já started/completed não manda state`;
  - `quem já é responsável e issue já em andamento` → nenhum PATCH, `{ok:true}` com mensagem `já estava com você`;
  - `pegar comenta "{nome} pegou esta issue pelo Slack."` e chama `suprimir(issueId, pessoaId)` antes do PATCH;
  - `Plane responde 500` → `{ok:false}` com mensagem `Não consegui falar com o Plane`, sem lançar exceção;
  - `supressor expira depois de 120 s`.
- [ ] **Passo 2:** `npm test` → falha. **Passo 3:** implementar. **Passo 4:** `npm test` passa.
- [ ] **Passo 5: commit** `semec: ponte-slack: cliente do Plane e pegar pra mim`.

### Tarefa 5: criar issue a partir da mensagem

**Arquivos:**

- Criar: `src/acoes/criar-issue.ts`, `teste/criar-issue.test.ts`

**Interfaces:**

- Consome: `PlaneApi`, `Resultado` (T4); `Config`, `projetoPorCanal` (T1).
- Produz:
  - `tituloDe(texto: string): string`: 1ª linha não vazia, sem espaços nas pontas, cortada em 255; vazia → `"Issue criada pelo Slack"`.
  - `descricaoHtml(texto: string, autor: string, permalink: string): string`: texto escapado em `<p>`, quebras de linha como `<br>`, mais `<p>Criada por {autor}, via Slack: <a href="{permalink}">mensagem original</a></p>`.
  - `criarIssueDaMensagem(dados: {projectId: string; titulo: string; texto: string; permalink: string; autor: string; responsavelEmailSlack?: string}, deps: {api: PlaneApi; cfg: Config}): Promise<Resultado & {url?: string}>`, com `mensagem` = `Issue SISC-42 criada: <url>`.

- [ ] **Passo 1: testes que falham:** `tituloDe` com 300 caracteres → 255; com `"\n\n  oi  \nresto"` → `"oi"`; com `""` → `"Issue criada pelo Slack"`; `descricaoHtml` com `<script>&` → `&lt;script&gt;&amp;`; responsável sem conta no Plane → issue criada sem responsável e mensagem avisando isso; responsável com conta → `assignees: [id]`; Plane fora → `{ok:false}`.
- [ ] **Passo 2:** `npm test` → falha. **Passo 3:** implementar. **Passo 4:** `npm test` passa.
- [ ] **Passo 5: commit** `semec: ponte-slack: criar issue a partir de mensagem`.

### Tarefa 6: servidor do webhook, app do Slack e entrada

**Arquivos:**

- Criar: `src/http.ts`, `src/slack/app.ts`, `src/slack/formulario.ts`, `src/index.ts`, `teste/http.test.ts`

**Interfaces:**

- Consome: tudo acima.
- Produz:
  - `type Enviar = (canalOuUsuario: string, msg: {text: string; blocks: unknown[]}) => Promise<void>`
  - `criarServidor(deps: {cfg: Config; botUserId: string; supressor: Supressor; enviar: Enviar; acharUsuarioSlack: (email: string) => Promise<string | undefined>; resumoDoComentario: (ref: RefIssue) => Promise<ResumoIssue>; agora: () => number; log: (msg: string) => void}): http.Server`
    - `POST /plane/webhook`: assinatura inválida → `401`; corpo repetido (sha256) em até 10 min → `200` sem enviar; senão responde `200` na hora e processa depois. `issue_criada`/`estado_mudou`/`comentario` vão para `projeto.canal`; `atribuido` vai para o id do usuário Slack achado por `emailSlackDe`; sem usuário, só `log`.
    - `GET /saude` → `200 ok`.
  - `formulario.ts`: `formularioCriarIssue(cfg, {textoInicial, canal, permalink}): View` com `callback_id: "criar_issue_modal"`, campos `projeto` (`static_select` com os projetos de canal preenchido, pré-selecionado por `projetoPorCanal`), `titulo` (`plain_text_input`, inicial `tituloDe(texto)`, `max_length: 255`), `responsavel` (`users_select`, opcional); `private_metadata` = JSON `{texto, permalink, canal, ts}`.
  - `app.ts`: `criarApp(cfg, deps): App` com Bolt `socketMode: true`; atalho de mensagem `callback_id: "criar_issue_plane"` → `views.open`; `view("criar_issue_modal")` → `criarIssueDaMensagem` e responde na conversa (`thread_ts`) com `mensagem`; `action("pegar_pra_mim")` → `pegarPraMim` e responde efêmero com `mensagem`. Toda exceção vira resposta efêmera `Algo deu errado; tente de novo.`, com log.
  - `index.ts`: `carregarConfig(process.env, …)`, busca o id do usuário bot no Plane (`GET /api/v1/users/me/`), liga app e servidor e loga `ponte-slack no ar na porta {porta}`.

- [ ] **Passo 1: testes que falham** em `teste/http.test.ts` (servidor real em porta 0, `enviar` falso):
  - assinatura errada → `401` e `enviar` não chamado;
  - fixture de issue criada com 2 responsáveis → 1 envio ao canal e 2 aos usuários;
  - **mesmo corpo duas vezes** → envios só da primeira;
  - responsável sem usuário no Slack → envio ao canal e ao outro responsável continuam, mais 1 linha de log;
  - `GET /saude` → `200`.
- [ ] **Passo 2:** `npm test` → falha. **Passo 3:** implementar. **Passo 4:** `npm test` e `npm run typecheck` passam.
- [ ] **Passo 5: commit** `semec: ponte-slack: servidor do webhook e app do Slack`.

### Tarefa 7: imagem, stack e guia de configuração

**Arquivos:**

- Criar: `integracoes/ponte-slack/Dockerfile`, `slack-app-manifest.yml`, `GUIA-SLACK.md`, `README.md`
- Modificar: `deployments/semec/docker-compose.yml` (serviço novo `ponte-slack`), `CLAUDE.md`
  (seção "Customizações feitas": uma linha sobre a ponte e a imagem `plane-ponte-slack`)

**Interfaces:**

- Consome: `npm start`, `GET /saude` (T6).

- [ ] **Passo 1: `Dockerfile`** `node:22-alpine`, `npm ci --omit=dev` (com `tsx` em
      `dependencies`), usuário sem root, `CMD ["npm","start"]`, `HEALTHCHECK` em `/saude`.
- [ ] **Passo 2: serviço no compose:** imagem
      `git.portovelho.ro.gov.br/semec/plane-ponte-slack:${PONTE_SLACK_RELEASE:-0.1.0}`, `env_file`/variáveis
      da tabela acima, `PLANE_API_URL: http://api:8000`, `restart: unless-stopped`, sem `ports`
      publicadas, `depends_on: [api]`. A variável já é repassada ao `api` e ao `worker`
      (`deployments/semec/docker-compose.yml:62`, `WEBHOOK_ALLOWED_HOSTS: ${WEBHOOK_ALLOWED_HOSTS:-}`):
      trocar o padrão para `${WEBHOOK_ALLOWED_HOSTS:-ponte-slack}`.
- [ ] **Passo 3: `slack-app-manifest.yml`:** app "SEMEC Bot", Socket Mode ligado, atalho de
      mensagem `criar_issue_plane` ("Criar issue no Plane"), interatividade ligada, escopos de bot
      `chat:write`, `chat:write.public`, `im:write`, `users:read`, `users:read.email`,
      `incoming-webhook`.
- [ ] **Passo 4: `GUIA-SLACK.md`**, em pt-BR, para quem nunca usou o Slack:
  1. criar o workspace e os canais `#geral`, `#sisconforme`, `#trama`, `#reunioes`, `#bot-iptu`,
     `#semec-digital`, `#design-system`, `#ctbc`, `#semequinho`; entrar com o mesmo e-mail do Plane;
  2. criar o app pelo manifesto, gerar `xoxb-` e `xapp-` (escopo `connections:write`), guardar
     no Infisical e no painel de variáveis da stack;
  3. criar no Plane o usuário "SEMEC Bot", pôr como membro de todos os projetos, gerar a chave de API;
  4. criar o webhook do workspace no Plane (`http://ponte-slack:3000/plane/webhook`, eventos
     issue e comentário, segredo → `PLANE_WEBHOOK_SECRET`);
  5. preencher `canal` no `projetos.json` com o id de cada canal;
  6. Gitea: para cada repositório, um incoming webhook do app no canal do sistema e, no Gitea,
     _Configurações → Webhooks → Slack_, com os eventos pull request, comentário de PR, pacote
     e release, push desligado; tabela repositório → canal;
  7. pedir à SMTI a saída para `slack.com`, `*.slack.com` e `wss-*.slack.com` (443);
  8. regras de uso: `.env`, senhas e tokens só pelo Infisical; dados fiscais nunca no Slack,
     só o link.
- [ ] **Passo 5: verificar a imagem** montada como as outras:
      `git -c core.autocrlf=false archive --format=tar HEAD:integracoes/ponte-slack | docker build -t ponte-slack:teste -`
      e `docker run --rm ponte-slack:teste node --version` → `v22.x`.
- [ ] **Passo 6: commit** `semec: ponte-slack: imagem, serviço na stack e guia do Slack`.

### Tarefa 8: ponta a ponta na stack local

**Arquivos:** nenhum novo, salvo correções que o teste revelar (cada uma com teste e commit próprio).

- [ ] **Passo 1:** subir `deployments/semec` local com outro nome de projeto
      (`docker compose -p semec-slack-teste ...`), com a imagem `ponte-slack:teste` e tokens de um
      **workspace de teste do Slack** (não o da equipe).
- [ ] **Passo 2: checar, um por um, no Slack de teste:**
  - issue criada no Plane com responsável → aviso no canal do projeto e mensagem privada;
  - mudar estado → aviso no canal; comentar → aviso sem o texto;
  - "Pegar pra mim" no aviso → responsável acrescentado, estado "Em andamento", comentário
    no Plane, sem mensagem privada para si mesmo;
  - atalho "Criar issue no Plane" numa mensagem com `<b>&` e 300 caracteres → issue com título
    cortado, descrição escapada com o link da mensagem, resposta na conversa;
  - derrubar o `api` e clicar "Pegar pra mim" → aviso efêmero de erro e `ponte-slack` de pé
    (`docker compose ps`).
- [ ] **Passo 3:** `docker compose -p semec-slack-teste down -v`. Registrar o resultado na issue
      do Plane desta entrega.
