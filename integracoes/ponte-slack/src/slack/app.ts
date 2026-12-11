import { App } from "@slack/bolt";
import type { RefIssue } from "../avisos.ts";
import type { Config } from "../config.ts";
import { criarIssueDaMensagem } from "../acoes/criar-issue.ts";
import { pegarPraMim } from "../acoes/pegar.ts";
import type { Supressor } from "../acoes/pegar.ts";
import type { PlaneApi } from "../plane/api.ts";
import { apresentacao, type Apresentacao } from "./apresentacao.ts";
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
  const app = new App({
    token: cfg.slackBotToken,
    appToken: cfg.slackAppToken,
    socketMode: true,
    // O padrão do WebClient tenta de novo por ~30 min; com o Slack fora, os avisos ficariam presos.
    clientOptions: { retryConfig: { retries: 2 } },
    // Com a verificação ligada, o Bolt chama auth.test já no construtor e, se o Slack estiver fora,
    // a rejeição sem tratamento derruba o processo (e fica guardada para sempre). Quem confere o
    // token é a inicialização em index.ts, com novas tentativas.
    tokenVerificationEnabled: false,
  });
  const { api, log } = deps;
  const ap = apresentacao(canaisDosProjetos(cfg));

  // Quem entra no workspace recebe a apresentação em privado.
  app.event("team_join", async ({ event, client }) => {
    await boasVindas(client.chat, event.user as Usuario, ap, log);
  });

  // Aba "Início" do app: sempre a mesma apresentação.
  app.event("app_home_opened", async ({ event, client }) => {
    await publicarInicio(client.views, event, ap, log);
  });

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
    const efemero = (texto: string) => {
      if (!meta) return Promise.resolve();
      return client.chat
        .postEphemeral({ channel: meta.canal, user: body.user.id, thread_ts: meta.ts || undefined, text: texto })
        .then(
          () => undefined,
          (e2) => log(`ponte-slack: resposta efêmera falhou: ${String(e2)}`)
        );
    };
    let r: Awaited<ReturnType<typeof criarIssueDaMensagem>>;
    try {
      meta = JSON.parse(view.private_metadata) as Metadados;
      const v = view.state.values;
      const projectId = v.projeto?.projeto?.selected_option?.value;
      const titulo = v.titulo?.titulo?.value;
      if (!projectId || !titulo) throw new Error("Formulário sem projeto ou título");
      const autor = await pessoa(client, body.user.id);
      const responsavelId = v.responsavel?.responsavel?.selected_user;
      let responsavelEmailSlack: string | undefined;
      let responsavelSemEmail = false;
      if (responsavelId) {
        // Bot ou conta sem e-mail: a issue sai sem responsável, e a resposta diz isso.
        try {
          responsavelEmailSlack = (await pessoa(client, responsavelId)).email;
        } catch (e) {
          log(`ponte-slack: responsável escolhido sem e-mail no Slack: ${String(e)}`);
          responsavelSemEmail = true;
        }
      }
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
      r = await criarIssueDaMensagem(
        {
          projectId,
          titulo,
          texto: meta.texto,
          permalink,
          autor: autor.nome,
          responsavelEmailSlack,
          responsavelSemEmail,
        },
        { api, cfg, log }
      );
    } catch (e) {
      log(`ponte-slack: criar issue pelo formulário falhou: ${String(e)}`);
      await efemero(ERRO_GERAL);
      return;
    }
    // Falha na criação: só quem pediu fica sabendo.
    if (!r.ok) {
      await efemero(r.mensagem);
      return;
    }
    // A issue existe: a resposta não pode virar "tente de novo".
    await avisarCriacao(client.chat, { canal: meta.canal, ts: meta.ts, usuario: body.user.id }, r.mensagem, log);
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

type Postar = { postMessage(args: { channel: string; thread_ts?: string; text: string }): Promise<unknown> };

/**
 * Publica o resultado de uma criação: na conversa da mensagem; se não der (canal sem o bot,
 * mensagem apagada...), em mensagem privada para quem criou; se nem isso, só no log. Nunca lança.
 */
export async function avisarCriacao(
  chat: Postar,
  destino: { canal: string; ts: string; usuario: string },
  texto: string,
  log: (msg: string) => void
): Promise<void> {
  try {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
    await chat.postMessage({ channel: destino.canal, thread_ts: destino.ts || undefined, text: texto });
    return;
  } catch (e) {
    log(`ponte-slack: resposta na conversa falhou, mandando em privado: ${String(e)}`);
  }
  try {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
    await chat.postMessage({ channel: destino.usuario, text: texto });
  } catch (e) {
    log(`ponte-slack: issue criada, mas não consegui avisar ${destino.usuario}: ${String(e)} — ${texto}`);
  }
}

export function canaisDosProjetos(cfg: Config): string[] {
  return cfg.projetos.map((p) => p.canal);
}

type Usuario = { id: string; is_bot?: boolean; deleted?: boolean };
type PostarComBlocos = { postMessage(args: { channel: string; text: string; blocks: unknown[] }): Promise<unknown> };

/** Apresentação em privado para quem entrou; bots e contas apagadas ficam de fora. Nunca lança. */
export async function boasVindas(
  chat: PostarComBlocos,
  usuario: Usuario,
  ap: Apresentacao,
  log: (msg: string) => void
): Promise<void> {
  if (usuario.is_bot || usuario.deleted) return;
  try {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
    await chat.postMessage({ channel: usuario.id, text: ap.text, blocks: ap.blocks });
  } catch (e) {
    log(`ponte-slack: apresentação para ${usuario.id} falhou: ${String(e)}`);
  }
}

type Views = { publish(args: { user_id: string; view: unknown }): Promise<unknown> };

/** Publica a apresentação na aba "Início" (só quando a aba aberta é a home). Nunca lança. */
export async function publicarInicio(
  views: Views,
  evento: { user: string; tab?: string },
  ap: Apresentacao,
  log: (msg: string) => void
): Promise<void> {
  if (evento.tab !== "home") return;
  try {
    await views.publish({ user_id: evento.user, view: { type: "home", blocks: ap.blocks } });
  } catch (e) {
    log(`ponte-slack: aba Início de ${evento.user} falhou: ${String(e)}`);
  }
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
