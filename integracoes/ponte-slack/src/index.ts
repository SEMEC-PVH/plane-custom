import { readFileSync } from "node:fs";
import { carregarConfig, type Config } from "./config.ts";
import { criarServidor, type Enviar } from "./http.ts";
import { criarVigiaGitea } from "./gitea.ts";
import { repetirAteConseguir } from "./inicio.ts";
import { PlaneApi } from "./plane/api.ts";
import { criarSupressor } from "./acoes/pegar.ts";
import { criarAcharUsuarioSlack, criarApp } from "./slack/app.ts";

const agora = () => Date.now();
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

async function idDoBot(cfg: Config): Promise<string> {
  const res = await fetch(`${cfg.planeApiUrl}/api/v1/users/me/`, { headers: { "X-Api-Key": cfg.planeApiKey } });
  if (!res.ok) throw new Error(`Plane respondeu ${res.status} em GET /api/v1/users/me/ (chave do bot inválida?)`);
  const id = ((await res.json()) as { id?: string }).id;
  if (!id) throw new Error("Plane não devolveu o id do usuário da chave de API");
  return id;
}

async function main(): Promise<void> {
  // Configuração errada não se resolve sozinha: aqui pode parar o processo.
  const cfg = carregarConfig(process.env, (caminho) => readFileSync(caminho, "utf8"));

  const api = new PlaneApi(cfg, fetch, agora);
  const supressor = criarSupressor(agora);
  const app = criarApp(cfg, { api, supressor, log });

  const enviar: Enviar = async (destino, msg) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
    await app.client.chat.postMessage({ channel: destino, text: msg.text, blocks: msg.blocks as never });
  };

  const estado: { botUserId?: string; slackNoAr: boolean } = { slackNoAr: false };

  const servidor = criarServidor({
    cfg,
    botUserId: () => estado.botUserId,
    pronto: () => Boolean(estado.botUserId) && estado.slackNoAr,
    nomeDoEstado: (projectId, stateId) => api.nomeDoEstado(projectId, stateId),
    nomeDoProjeto: (projectId) => api.nomeDoProjeto(projectId),
    supressor,
    enviar,
    acharUsuarioSlack: criarAcharUsuarioSlack(app.client, agora),
    resumoDoComentario: (ref) => api.resumo(ref),
    agora,
    log,
  });

  // O HTTP sobe primeiro: enquanto o Plane ou o Slack não respondem, /saude e o webhook dão 503
  // (o Plane reenvia) e a inicialização é repetida em segundo plano, sem derrubar o processo.
  await new Promise<void>((ok, falha) => {
    servidor.once("error", falha);
    servidor.listen(cfg.porta, () => {
      servidor.off("error", falha);
      ok();
    });
  });
  servidor.on("error", (e) => log(`ponte-slack: erro no servidor HTTP: ${String(e)}`));
  log(`ponte-slack: HTTP na porta ${cfg.porta}; conectando ao Plane e ao Slack`);

  void repetirAteConseguir(
    async () => {
      if (!estado.botUserId) estado.botUserId = await idDoBot(cfg);
      if (!estado.slackNoAr) {
        await app.client.auth.test();
        await app.start();
        estado.slackNoAr = true;
      }
      log("ponte-slack no ar");
    },
    { log }
  ).then(() => vigiarGitea(cfg, app.client, log));
}

/** Avisos do Gitea por consulta periódica; só começa com o Slack no ar e nunca roda duas rodadas juntas. */
function vigiarGitea(cfg: Config, cliente: ReturnType<typeof criarApp>["client"], log: (m: string) => void): void {
  if (!cfg.gitea) {
    log("ponte-slack: sem GITEA_TOKEN, avisos do Gitea desligados");
    return;
  }
  const vigia = criarVigiaGitea({
    cfg: cfg.gitea,
    fetchFn: fetch,
    enviar: async (canal, texto) => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
      await cliente.chat.postMessage({ channel: canal, text: texto, unfurl_links: false, unfurl_media: false });
    },
    log,
  });
  let rodando = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      await vigia.rodada();
    } finally {
      rodando = false;
    }
  };
  void rodar();
  setInterval(() => void rodar(), cfg.gitea.intervaloMs);
  log(`ponte-slack: avisos do Gitea ligados (${cfg.gitea.repos.length} repositórios, a cada ${cfg.gitea.intervaloMs / 1000} s)`);
}

main().catch((e) => {
  console.error(`ponte-slack: não subiu: ${String(e)}`);
  process.exit(1);
});
