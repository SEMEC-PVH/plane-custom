# ponte-slack

Serviço que liga o Plane da SEMEC ao Slack: avisos de issue nos canais dos projetos, mensagem
privada para quem recebe uma issue e, no Slack, o atalho "Criar issue no Plane" e o botão
"Pegar pra mim". Desenho: `docs/superpowers/specs/2026-12-09-slack-design.md`. Configuração
passo a passo: [GUIA-SLACK.md](GUIA-SLACK.md).

Usa só webhooks e a API REST do Plane (nenhum arquivo do Plane é alterado) e fala com o Slack
por Socket Mode. Para o Slack vão só identificador, título, estado, prioridade, nomes, projeto
e link; nunca descrição nem texto de comentário.

## Variáveis de ambiente

| Variável               | Uso                                                                    |
| ---------------------- | ---------------------------------------------------------------------- |
| `SLACK_BOT_TOKEN`      | token do bot (`xoxb-`)                                                 |
| `SLACK_APP_TOKEN`      | token do app (`xapp-`, escopo `connections:write`)                     |
| `PLANE_API_URL`        | API do Plane por dentro da stack, ex. `http://api:8000`                |
| `PLANE_URL`            | endereço que as pessoas abrem, usado nos links                         |
| `PLANE_WORKSPACE`      | `semec`                                                                |
| `PLANE_API_KEY`        | chave de API do usuário "SEMEC Bot" no Plane                           |
| `PLANE_WEBHOOK_SECRET` | segredo do webhook do Plane                                            |
| `PROJETOS_JSON`        | arquivo projeto → canal (padrão `./projetos.json`)                     |
| `EMAILS_JSON`          | opcional: `{"email-no-plane":"email-no-slack"}` para e-mails distintos |
| `PORTA`                | porta HTTP (padrão `3000`); `GET /saude` responde 200                  |
| `GITEA_TOKEN`          | opcional: token do Gitea só de leitura (repository, package); sem ele, sem avisos do Gitea |
| `GITEA_URL`            | opcional: padrão `https://git.portovelho.ro.gov.br`                    |
| `GITEA_JSON`           | opcional: arquivo repositório → canal (padrão `./gitea.json`)          |
| `GITEA_INTERVALO_S`    | opcional: segundos entre consultas ao Gitea (padrão 60, mínimo 15)     |

Na stack, o Plane entrega os webhooks em `http://ponte-slack.internal:3000/plane/webhook` (o
serviço tem o apelido de rede `ponte-slack.internal`, porque o Plane recusa endereço sem ponto).
Enquanto a ponte ainda não conseguiu falar com o Plane e o Slack, `GET /saude` e o webhook
respondem 503 (o Plane tenta de novo) e a inicialização é repetida em segundo plano.

## Desenvolvimento

```sh
npm ci
npm test          # testes unitários
npm run typecheck
npm start         # precisa das variáveis acima
```

## Imagem

Monte a partir do Git, como as outras imagens do fork (no Windows o `core.autocrlf=false` evita
CRLF nos arquivos):

```sh
git -c core.autocrlf=false archive --format=tar <ref>:integracoes/ponte-slack \
  | docker build -t git.portovelho.ro.gov.br/semec/plane-ponte-slack:<versão> -
docker push git.portovelho.ro.gov.br/semec/plane-ponte-slack:<versão>
```

O `projetos.json` e o `gitea.json` vão dentro da imagem: ao preencher ou mudar um canal, gere
uma versão nova e troque `PONTE_SLACK_RELEASE` na stack.

## Avisos do Gitea

O Gitea da prefeitura não deixa webhook chamar nenhum endereço (`ALLOWED_HOST_LIST`, nem interno),
então a ponte consulta a API dele a cada `GITEA_INTERVALO_S`: o feed de atividades de cada
repositório do `gitea.json` (PR aberto, mesclado, fechado, reaberto, comentado, aprovado ou com
mudanças pedidas, e release publicada) e os pacotes do dono, ligados ao canal pelos prefixos de
`pacotes` (a tag `latest` é ignorada; as imagens de uma mesma versão saem numa mensagem só).

- Vão só número, título e link. O texto de comentário e de revisão nunca sai do Gitea.
- A primeira consulta depois de subir só marca onde parar: o que aconteceu com a ponte fora do ar
  não é avisado.
- Repositório que não está no `gitea.json` não avisa.

## Apresentação do bot

O SEMEC Bot se apresenta (o que faz e em quais canais) em três lugares, todos com o texto de
`src/slack/apresentacao.ts`:

- em mensagem privada para quem entra no workspace (evento `team_join`);
- na aba **Início** do app (evento `app_home_opened`);
- uma única vez para quem já estava, por um disparo manual dentro do container da ponte:

```sh
docker exec <container> node --import tsx src/apresentar.ts           # simulação: lista quem receberia
docker exec <container> node --import tsx src/apresentar.ts --enviar  # envia, um por segundo
```

Bots, contas desativadas, convidados que ainda não entraram (recebem ao entrar) e o Slackbot
ficam de fora. Não há registro de quem já recebeu: rode o
`--enviar` só uma vez.
