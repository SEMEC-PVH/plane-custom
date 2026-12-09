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

O `projetos.json` vai dentro da imagem: ao preencher ou mudar um canal, gere uma versão nova e
troque `PONTE_SLACK_RELEASE` na stack.
