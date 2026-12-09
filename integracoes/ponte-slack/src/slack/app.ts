import { App } from "@slack/bolt";
import type { RefIssue } from "../avisos.ts";
import type { Config } from "../config.ts";
import { criarIssueDaMensagem } from "../acoes/criar-issue.ts";
import { pegarPraMim } from "../acoes/pegar.ts";
import type { Supressor } from "../acoes/pegar.ts";
import type { PlaneApi } from "../plane/api.ts";
import { CALLBACK_MODAL, formularioCriarIssue, type Metadados } from "./formulario.ts";

type WebClient = App["client"];

const ERRO_GERAL = "Algo deu errado; tente de novo.";
const TTL_MS = 10 * 60_000;

export type DepsApp = {
  api: PlaneApi;
  supressor: Supressor;
  log: (msg: string) => void;
};

async function pessoa(client: WebClient, userId: string): Promise<{ email: string; nome: string }> {
  const r = await client.users.info({ user: userId });
  const perfil = r.user?.profile;
  const email = perfil?.email;
  if (!email) throw new Error(`Slack não devolveu o e-mail de ${userId} (falta o escopo users:read.email?)`);
  const nome = perfil?.display_name || perfil?.real_name || r.user?.real_name || r.user?.name || email;
  return { email, nome };
}

export function criarApp(cfg: Config, deps: DepsApp): App {
  const app = new App({ token: cfg.slackBotToken, appToken: cfg.slackAppToken, socketMode: true });
  const { api, log } = deps;

  // Atalho de mensagem "Criar issue no Plane": abre o formulário.
  app.shortcut({ callback_id: "criar_issue_plane", type: "message_action" }, async ({ ack, shortcut, client }) => {
    await ack();
    try {
      if (shortcut.type !== "message_action") return;
      const canal = shortcut.channel.id;
      const ts = shortcut.message.ts;
      const texto = (shortcut.message as { text?: string }).text ?? "";
      await client.views.open({
        trigger_id: shortcut.trigger_id,
        view: formularioCriarIssue(cfg, { textoInicial: texto, canal, permalink: "", ts }),
      });
    } catch (e) {
      log(`ponte-slack: abrir formulário falhou: ${String(e)}`);
      if (shortcut.type === "message_action") {
        await client.chat
          .postEphemeral({ channel: shortcut.channel.id, user: shortcut.user.id, text: ERRO_GERAL })
          .catch((e2) => log(`ponte-slack: resposta de erro falhou: ${String(e2)}`));
      }
    }
  });

  // Envio do formulário: cria a issue e responde na conversa da mensagem.
  app.view(CALLBACK_MODAL, async ({ ack, view, body, client }) => {
    await ack();
    let meta: Metadados | undefined;
    try {
      meta = JSON.parse(view.private_metadata) as Metadados;
      const v = view.state.values;
      const projectId = v.projeto?.projeto?.selected_option?.value;
      const titulo = v.titulo?.titulo?.value;
      if (!projectId || !titulo) throw new Error("Formulário sem projeto ou título");
      const autor = await pessoa(client, body.user.id);
      const responsavelId = v.responsavel?.responsavel?.selected_user;
      const responsavelEmailSlack = responsavelId ? (await pessoa(client, responsavelId)).email : undefined;
      // O permalink é resolvido aqui, e não ao abrir o modal, para não gastar a janela do trigger_id.
      // Sem permalink a issue sai igual, só sem o link da mensagem original.
      let permalink = meta.permalink;
      if (!permalink) {
        try {
          permalink = (await client.chat.getPermalink({ channel: meta.canal, message_ts: meta.ts })).permalink ?? "";
        } catch (e) {
          log(`ponte-slack: permalink da mensagem indisponível: ${String(e)}`);
        }
      }
      const r = await criarIssueDaMensagem(
        { projectId, titulo, texto: meta.texto, permalink, autor: autor.nome, responsavelEmailSlack },
        { api, cfg, log }
      );
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
      await client.chat.postMessage({ channel: meta.canal, thread_ts: meta.ts || undefined, text: r.mensagem });
    } catch (e) {
      log(`ponte-slack: criar issue pelo formulário falhou: ${String(e)}`);
      if (meta) {
        await client.chat
          .postEphemeral({ channel: meta.canal, user: body.user.id, thread_ts: meta.ts || undefined, text: ERRO_GERAL })
          .catch((e2) => log(`ponte-slack: resposta de erro falhou: ${String(e2)}`));
      }
    }
  });

  // Botão "Pegar pra mim" das mensagens de issue.
  app.action("pegar_pra_mim", async ({ ack, action, body, client, respond }) => {
    await ack();
    const efemero = (text: string) => respond({ response_type: "ephemeral", replace_original: false, text });
    try {
      const ref = JSON.parse((action as { value?: string }).value ?? "") as RefIssue;
      if (!ref.projectId || !ref.issueId) throw new Error("Botão sem a referência da issue");
      const quem = await pessoa(client, body.user.id);
      const r = await pegarPraMim(
        ref,
        { emailSlack: quem.email, nome: quem.nome },
        { api, cfg, suprimir: deps.supressor.suprimir, log }
      );
      await efemero(r.mensagem);
    } catch (e) {
      log(`ponte-slack: pegar pra mim falhou no Slack: ${String(e)}`);
      await efemero(ERRO_GERAL).catch((e2) => log(`ponte-slack: resposta de erro falhou: ${String(e2)}`));
    }
  });

  return app;
}

/** `users.lookupByEmail` com cache de 10 minutos; e-mail sem conta no Slack vira `undefined`. */
export function criarAcharUsuarioSlack(client: WebClient, agora: () => number = () => Date.now()) {
  const cache = new Map<string, { ate: number; id: string | undefined }>();
  return async (email: string): Promise<string | undefined> => {
    const guardado = cache.get(email);
    if (guardado && guardado.ate > agora()) return guardado.id;
    let id: string | undefined;
    try {
      id = (await client.users.lookupByEmail({ email })).user?.id;
    } catch (e) {
      if ((e as { data?: { error?: string } }).data?.error !== "users_not_found") throw e;
    }
    cache.set(email, { ate: agora() + TTL_MS, id });
    return id;
  };
}
