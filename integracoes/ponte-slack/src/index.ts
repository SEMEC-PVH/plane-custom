import { readFileSync } from "node:fs";
import { carregarConfig } from "./config.ts";
import { criarServidor, type Enviar } from "./http.ts";
import { PlaneApi } from "./plane/api.ts";
import { criarSupressor } from "./acoes/pegar.ts";
import { criarAcharUsuarioSlack, criarApp } from "./slack/app.ts";

const agora = () => Date.now();
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

async function main(): Promise<void> {
  const cfg = carregarConfig(process.env, (caminho) => readFileSync(caminho, "utf8"));

  const res = await fetch(`${cfg.planeApiUrl}/api/v1/users/me/`, { headers: { "X-Api-Key": cfg.planeApiKey } });
  if (!res.ok) throw new Error(`Plane respondeu ${res.status} em GET /api/v1/users/me/ (chave do bot inválida?)`);
  const botUserId = ((await res.json()) as { id?: string }).id;
  if (!botUserId) throw new Error("Plane não devolveu o id do usuário da chave de API");

  const api = new PlaneApi(cfg, fetch, agora);
  const supressor = criarSupressor(agora);
  const app = criarApp(cfg, { api, supressor, log });

  const enviar: Enviar = async (destino, msg) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
    await app.client.chat.postMessage({ channel: destino, text: msg.text, blocks: msg.blocks as never });
  };

  const servidor = criarServidor({
    cfg,
    botUserId,
    supressor,
    enviar,
    acharUsuarioSlack: criarAcharUsuarioSlack(app.client, agora),
    resumoDoComentario: (ref) => api.resumo(ref),
    agora,
    log,
  });

  await app.start();
  await new Promise<void>((ok, falha) => {
    servidor.once("error", falha);
    servidor.listen(cfg.porta, () => {
      servidor.off("error", falha);
      ok();
    });
  });
  servidor.on("error", (e) => log(`ponte-slack: erro no servidor HTTP: ${String(e)}`));
  log(`ponte-slack no ar na porta ${cfg.porta}`);
}

main().catch((e) => {
  console.error(`ponte-slack: não subiu: ${String(e)}`);
  process.exit(1);
});
