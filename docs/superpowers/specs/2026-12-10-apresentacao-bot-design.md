# SEMEC Bot se apresenta: mensagem de boas-vindas e aba "Início"

Data: 2026-12-10. Status: opção A aprovada pelo Pedro em 2026-12-10. Parte da ponte
`integracoes/ponte-slack` (desenho geral em [2026-12-09-slack-design.md](2026-12-09-slack-design.md)).

## Por que

O SEMEC Bot já avisa issues, PRs, pacotes e reuniões, mas ninguém foi apresentado a ele: quem
entra no Slack não sabe do atalho "Criar issue no Plane" nem do botão "Pegar pra mim". O bot
deve se apresentar e explicar o que faz. A mensagem é só para **conhecer o bot**; regras de uso
do Slack ficam fora dela.

## O que entra

1. **Quem entrar no SEMEC DEV** recebe a apresentação em mensagem privada do bot, na hora em que
   entra (evento `team_join`).
2. **Quem já está** recebe a mesma mensagem uma única vez, por um comando rodado à mão dentro do
   container da ponte.
3. **Aba "Início" do app** mostra o mesmo conteúdo, sempre disponível (evento `app_home_opened`
   → `views.publish`).

Sem registro de quem já recebeu: o disparo único cobre os atuais e o `team_join` só acontece uma
vez por pessoa. Recusado: só aba "Início" + post fixado (ninguém é avisado) e mensagem privada
com arquivo de estado (volume e estado novos para pouco ganho).

## Conteúdo

Um único gerador, `src/slack/apresentacao.ts`, monta os blocos usados nos três caminhos (texto
alternativo em `text` para notificação e leitores de tela). Seções curtas:

1. **Oi, eu sou o SEMEC Bot**: ligo o Slack ao Plane, ao Gitea e ao Portal de Reuniões.
2. **Avisos de issues**: issue criada ou alterada no Plane aparece no canal do sistema; quando
   alguém atribui uma issue a você, chega aqui em privado. Lista os canais a partir de
   `cfg.projetos` (menções `<#C…>`, sem repetir canal).
3. **Pegar pra mim**: o botão nos avisos atribui a issue a você no Plane.
4. **Criar issue no Plane**: passe o mouse na mensagem → ⋮ Mais ações → Criar issue no Plane.
5. **Gitea**: PRs abertos e mesclados, versões e pacotes publicados aparecem no canal do sistema.
6. **Reuniões**: reuniões da equipe publicadas no Portal aparecem no #reunioes.
7. **Dúvidas**: fale no #ferramentas.

Nada de dado fiscal nem segredo, como no resto da ponte.

## Como funciona

- **`team_join`** (`app.event("team_join")`): ignora bots (`is_bot`) e contas apagadas; manda
  `chat.postMessage({ channel: user.id, ... })`. Falha só vai para o log.
- **`app_home_opened`** com `tab === "home"`: `views.publish` com os mesmos blocos.
- **Disparo único** `src/apresentar.ts`: lista os membros (`users.list`, paginado), tira bots,
  apagados e o Slackbot, e mostra quem receberia. **Só envia com `--enviar`** (sem a flag é uma
  simulação). Envia em sequência, um por segundo, e no fim diz quantos foram e quais falharam.
  Uso: `docker exec <container da ponte> node --import tsx src/apresentar.ts [--enviar]`.
  Lê só `SLACK_BOT_TOKEN` e `PROJETOS_JSON` (não exige as variáveis do Plane).

## Mudanças no app do Slack

No manifesto (`slack-app-manifest.yml`) e na página do app (A0CR8TA7L4E):

- `features.app_home`: `home_tab_enabled: true`, `messages_tab_enabled: true`.
- `settings.event_subscriptions.bot_events`: `team_join`, `app_home_opened`.
- Nenhum escopo novo (`team_join` usa `users:read`, já existente). Reinstalar o app uma vez.

## Testes

- Gerador: blocos com as seções, canais sem repetição, `text` preenchido.
- `team_join`: manda para o usuário; ignora bot e apagado; erro só no log.
- `app_home_opened`: publica só na aba "home".
- Disparo: filtro de membros; simulação não envia; `--enviar` envia e relata falhas.

## Implantação

Imagem `plane-ponte-slack:0.3.0`, `PONTE_SLACK_RELEASE` 0.3.0 no compose (`semec` e `stack`),
"Pull and redeploy" no Portainer. Depois: simulação, conferência da lista com o Pedro e
`--enviar` (o envio para a equipe toda só com o OK dele).
