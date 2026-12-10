# Slack da equipe: ponte Plane ↔ Slack, avisos do Gitea e do Portal de Reuniões

Data: 2026-12-09. Status: aprovado pelo Pedro em 2026-12-09. Diagrama:
[2026-12-09-slack-diagrama.excalidraw](2026-12-09-slack-diagrama.excalidraw).

## Por que

A comunicação da equipe de TI da SEMEC (cerca de 7 pessoas) está espalhada em grupos de
WhatsApp. A equipe quer um lugar só, com canais e histórico, ligado às duas ferramentas de
gestão que já tem: o Plane (issues, este fork) e o Portal de Reuniões
(`reunioes.portovelho.ro.gov.br`, repositório `reunioes-semec`). A ferramenta escolhida é o
**Slack**, pela usabilidade, pelas integrações e pelo app de celular. O Mattermost foi
considerado e recusado pela equipe por usabilidade e limitações.

O sucesso é: a conversa sai do WhatsApp; cada sistema tem um canal onde aparece o que acontece
no Plane e no Gitea; quem recebe uma issue é avisado no Slack; um pedido feito no chat vira
issue com um clique.

## Metas

1. Um canal por sistema, recebendo os avisos do Plane e do Gitea daquele sistema.
2. Mensagem privada no Slack para quem for atribuído a uma issue no Plane.
3. Do Slack para o Plane: criar issue a partir de qualquer mensagem e "Pegar pra mim".
4. Aviso de reunião nova do Portal de Reuniões no Slack, só com título, data e link.

## Fora desta versão (pode vir depois)

- Botão "Concluir" (a regra da equipe exige o link do PR ao concluir; pede um formulário
  próprio).
- Respostas na conversa do aviso virando comentário no Plane.
- Comandos `/plane minhas` e `/plane nova`.
- Resumo diário.
- Cada pessoa ligar a própria chave do Plane ao bot (autoria individual no Plane).

## O que não pode acontecer (anti-metas)

- **Segredos no Slack.** `.env`, senhas e tokens não passam pelo Slack (nem pelo WhatsApp).
  Eles ficam no Infisical, que a equipe já usa no `reunioes-semec`; no Slack só se pede acesso.
  Isso é regra de uso da equipe, registrada no guia de configuração.
- **Dados sob sigilo fiscal no Slack.** O Slack é serviço externo. Planilhas da SEFIN, listas
  de notas, CNPJ/CPF de contribuinte e conteúdo de reunião ficam nos sistemas; no Slack vai o
  link, que só abre na rede da prefeitura. A ponte manda para o Slack só os campos listados
  neste documento: nunca a descrição da issue nem o texto de comentário completo do Plane.
- **Mexer no código do Plane.** A ponte é um serviço à parte que usa só webhooks e a API REST
  do Plane. Nenhum arquivo do Plane é alterado.
- **Expor o Plane à internet.** O Slack nunca chama nada dentro da rede: a ponte fala com o
  Slack por Socket Mode (conexão aberta de dentro para fora).

## Restrições

- Plane Community Edition `v1.4.2`, sem a integração oficial com Slack (é recurso pago).
- Plane, Gitea e Portal rodam na rede da prefeitura (servidor da SMTI, Portainer). Precisam de
  saída para a internet até o Slack (`slack.com`, `hooks.slack.com`, `wss-*.slack.com`): pode
  ser preciso pedir liberação no firewall à SMTI.
- Começa no plano gratuito do Slack: um único app ("SEMEC Bot") cobre tudo (os incoming
  webhooks do Gitea e do Portal pertencem a esse app). Pagar ou não (histórico além de 90 dias)
  é decisão da equipe e não muda o que se constrói.
- Licença AGPL-3.0 do fork: a ponte fica no mesmo repositório, acessível como o resto.
- Sem telemetria nem serviço externo além do próprio Slack.

## Abordagens consideradas

|     | Abordagem                                                      | Resultado                                                                                                                                                                                               |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | **Ponte própria, pequena**, num container, com um app do Slack | **Escolhida.** Controle total do que sai para o Slack, mesmo padrão de deploy (Portainer, registry do Gitea, Infisical), cresce depois (Concluir, comandos, resumo). Custo: mais um código para manter. |
| B   | n8n instalado na prefeitura                                    | Recusada: mais um sistema grande, telemetria ligada por padrão, lógica de canais e pessoas escondida em telas e difícil de versionar.                                                                   |
| C   | Workflow Builder do Slack                                      | Recusada: exige plano pago, não entende o payload do Plane, não manda mensagem para o responsável de forma dinâmica.                                                                                    |
| —   | Integração oficial Plane–Slack                                 | Indisponível na Community Edition.                                                                                                                                                                      |

Onde a ponte mora: a equipe preferiu **dentro deste repositório** (mais organizado). Ela fica em
`integracoes/ponte-slack/`, fora do workspace do pnpm (`apps/*` e `packages/*`), para não
entrar no build do turbo, e não toca em nenhum arquivo do Plane, então não conflita nos rebases
de versão. A pasta `tools/` não serve: está no `.gitignore`.

## Desenho

### 1. Slack (configuração, sem código)

- Workspace do Slack da equipe; canais: `#geral` (a conversa que hoje está no WhatsApp) e um
  por sistema, espelhando os projetos do Plane: `#sisconforme`, `#trama`, `#reunioes`,
  `#bot-iptu`, `#semec-digital`, `#design-system`, `#ctbc`, `#semequinho`.
- App "SEMEC Bot" com Socket Mode ligado, bot token e app token, incoming webhooks e o atalho
  de mensagem "Criar issue no Plane".
- Entregável: guia passo a passo `integracoes/ponte-slack/GUIA-SLACK.md` (criar workspace,
  canais, app, escopos, tokens no Infisical, regra de segredos e dados fiscais).

### 2. Gitea → Slack (configuração, sem código)

> **Mudança de 10/12/2026:** o Gitea da prefeitura não deixa webhook chamar nenhum endereço
> (`ALLOWED_HOST_LIST`, nem interno). Os avisos do Gitea passaram a sair da ponte, que consulta a
> API do Gitea a cada minuto (`integracoes/ponte-slack/src/gitea.ts`, mapa em `gitea.json`). O
> texto abaixo fica como registro do desenho original.

- Webhook do tipo **Slack** do próprio Gitea, por repositório, apontando para o canal do
  sistema daquele repositório.
- Eventos ligados: pull request (aberto, revisado, mesclado, fechado), comentário de PR,
  pacote publicado (imagens do registry) e release. Push desligado (vira enxurrada); se a
  equipe quiser, só na branch principal.
- Entregável: seção do guia com a tabela repositório → canal e os eventos.

### 3. Ponte Plane ↔ Slack (`integracoes/ponte-slack/`)

TypeScript (mesma linguagem do worker do Portal de Reuniões) com Slack Bolt em Socket Mode e um
endpoint HTTP para os webhooks do Plane.

**Plane → Slack**

- Um webhook do workspace `semec` no Plane, eventos `issue` e `issue_comment`, apontando para a
  ponte. A ponte confere a assinatura `X-Plane-Signature` (HMAC com o segredo do webhook) e
  descarta o que não bater.
- Roteamento: tabela projeto do Plane → canal do Slack, em arquivo de configuração versionado
  (ids, sem segredos). Projeto sem canal: ignora e registra no log.
- Mensagens no canal do projeto:
  - issue criada: identificador (`SISC-42`), título, responsáveis, prioridade, link;
  - mudança de estado: identificador, título, estado anterior → novo, quem mudou, link;
  - comentário: identificador, título, autor e link para o comentário (sem o texto).
- Mensagem privada: quando uma pessoa entra nos responsáveis da issue (na criação ou depois),
  ela recebe no Slack: identificador, título, projeto, quem atribuiu, link e o botão
  "Pegar pra mim" (que nesse caso só põe "Em andamento"). A pessoa do Plane é achada no Slack
  pelo e-mail (`users.lookupByEmail`). Hoje parte da equipe usa Gmail pessoal no Plane; se o
  e-mail do Slack for outro, vale uma tabela de exceções e-mail do Plane → e-mail do Slack numa
  variável da stack (não no repositório, que também está no GitHub). Sem correspondência,
  registra no log e segue. O guia recomenda entrar no Slack com o mesmo e-mail do Plane.
  _(Decisão de quem desenhou.)_
- Os avisos de issue no canal também levam o botão "Pegar pra mim".
- Ações feitas pela própria ponte (via botão ou atalho) seguem gerando o aviso no canal do
  projeto e a mensagem privada ao responsável; só não se repete a mensagem na mesma conversa
  em que a ponte já respondeu. _(Decisão de quem desenhou.)_

**Slack → Plane**

- Atalho de mensagem "Criar issue no Plane": abre um formulário com projeto (padrão: o projeto
  do canal, se houver), título (primeira linha da mensagem), descrição (texto da mensagem e
  link permanente para ela no Slack) e responsável (opcional). Ao enviar, cria a issue pela API
  do Plane e responde na conversa da mensagem com o identificador e o link.
- Botão "Pegar pra mim": **acrescenta** quem clicou aos responsáveis (nunca tira um colega;
  achado no Plane pelo e-mail do Slack) e, só se a issue ainda não começou (grupo de estado
  `backlog` ou `unstarted`), põe no estado "Em andamento" do projeto; issue já em andamento,
  em revisão ou concluída não muda de estado. Atualiza a mensagem do Slack com o resultado.
  _(Decisão de quem desenhou.)_
  Quem clicou e não tem conta no Plane recebe aviso só para ele.
- Autoria: a ponte usa uma chave de API do Plane própria, de um usuário "SEMEC Bot" membro dos
  projetos. No histórico do Plane a ação aparece como do bot; a descrição (criação) ou um
  comentário curto (pegar) registra "por Fulano, via Slack".

**Execução**

- Serviço `ponte-slack` no `deployments/semec/docker-compose.yml`, na mesma rede da stack:
  chama a API do Plane por dentro (`http://api:8000`) e recebe o webhook em
  `http://ponte-slack.internal:<porta>/plane/webhook`. O serviço ganha o apelido de rede
  `ponte-slack.internal` porque o formulário de webhook do Plane recusa endereço sem ponto.
- O Plane bloqueia webhooks para endereços internos (proteção contra SSRF). Liberar com a
  variável `WEBHOOK_ALLOWED_HOSTS=ponte-slack.internal` no `api` e no `worker` (padrão no
  compose; se a variável for definida no painel da stack, incluir esse nome). É configuração,
  não código.
- Imagem `git.portovelho.ro.gov.br/semec/plane-ponte-slack:<versão>`, montada com
  `git -c core.autocrlf=false archive ... <ref>:integracoes/ponte-slack | docker build`, como
  as outras.
- Segredos (bot token, app token, chave do Plane, segredo do webhook do Plane) no painel de
  variáveis da stack, com cópia no Infisical. Nunca no Git.
- Commits com prefixo `semec:`, sem atribuição a IA.

### 4. Portal de Reuniões → Slack (`reunioes-semec`)

- Quando uma reunião é publicada (pelo plaud-sync automaticamente ou à mão na fila "Revisar"
  da api; hoje os dois caminhos enfileiram o e-mail `nova_reuniao` em `emails_fila`, que o
  `worker` envia), posta num incoming webhook do Slack: título, data e link. Nada do resumo nem
  da transcrição. O ponto natural é o `worker`, tratando o Slack como mais um transporte da
  mesma fila. _(Decisão de quem desenhou; a construção confirma.)_
- **Só as séries marcadas como "da equipe"** vão para o Slack (decisão da equipe, 2026-12-09).
  No Portal, cada pessoa só vê as séries de que participa ou para as quais foi convidada; as
  demais séries continuam só por e-mail, para que o título não fique visível a quem não foi
  convidado. A marca é um campo novo na série (padrão: desligado), editável na tela de admin
  "Pessoas e séries". _(Campo e tela: decisão de quem desenhou.)_
- Canal: `#reunioes`.
- Muda a decisão de 2026-12-01 do `CLAUDE.md` daquele repositório ("avisos: só Gmail"):
  atualizar a decisão lá, registrando que o Slack entra com a mesma regra do SMS e só para as
  séries da equipe. O repositório e a decisão são do Gava: confirmar com ele antes de construir
  esta parte.
- O Gmail continua; o Slack é um canal a mais. Falha no Slack não impede o e-mail.

## Ordem

1. Slack e Gitea (configuração e guia).
2. Ponte Plane ↔ Slack.
3. Aviso do Portal de Reuniões.

## Testes

- Ponte: testes unitários do roteamento, da formatação (incluindo que descrição e texto de
  comentário nunca saem), da detecção de novo responsável e da verificação de assinatura, com
  payloads reais de webhook do Plane gravados da stack local.
- Ponta a ponta na stack local (`docker compose -p` com `deployments/semec`) contra um
  workspace de teste do Slack antes de ir para produção.

## Fica a cargo de quem construir

- Estrutura interna da ponte, bibliotecas além do Bolt, formato exato das mensagens (blocos
  do Slack), logs.
- Como guardar o mapeamento projeto → canal (arquivo JSON ou variável), desde que versionado e
  sem segredos.
- Idempotência dos webhooks (o Plane pode reenviar).
