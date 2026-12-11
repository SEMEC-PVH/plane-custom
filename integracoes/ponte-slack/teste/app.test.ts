import { test } from "node:test";
import assert from "node:assert/strict";
import { avisarCriacao } from "../src/slack/app.ts";

type Args = { channel: string; thread_ts?: string; text: string };

function chatFalso(falhaEm: (a: Args) => boolean) {
  const enviados: Args[] = [];
  return {
    enviados,
    chat: {
      postMessage: async (a: Args) => {
        enviados.push(a);
        if (falhaEm(a)) throw new Error(`falhou ${a.channel}`);
        return { ok: true };
      },
    },
  };
}
const DESTINO = { canal: "C1", ts: "123.4", usuario: "U9" };

test("criação: responde na conversa da mensagem", async () => {
  const { chat, enviados } = chatFalso(() => false);
  const logs: string[] = [];
  await avisarCriacao(chat, DESTINO, "Issue SISC-1 criada", (m) => logs.push(m));
  assert.deepEqual(enviados, [{ channel: "C1", thread_ts: "123.4", text: "Issue SISC-1 criada" }]);
  assert.equal(logs.length, 0);
});

test("criação: se a conversa falha, manda em privado para quem criou", async () => {
  const { chat, enviados } = chatFalso((a) => a.channel === "C1");
  const logs: string[] = [];
  await avisarCriacao(chat, DESTINO, "Issue SISC-1 criada", (m) => logs.push(m));
  assert.equal(enviados.length, 2);
  assert.deepEqual(enviados[1], { channel: "U9", text: "Issue SISC-1 criada" });
  assert.equal(logs.length, 1);
});

test("criação: se nem o privado sai, só registra (sem lançar e sem 'tente de novo')", async () => {
  const { chat, enviados } = chatFalso(() => true);
  const logs: string[] = [];
  await avisarCriacao(chat, DESTINO, "Issue SISC-1 criada", (m) => logs.push(m));
  assert.equal(enviados.length, 2);
  assert.equal(logs.length, 2);
  assert.match(logs[1], /Issue SISC-1 criada/);
});

// --- Apresentação: boas-vindas a quem entra e aba "Início" ---
import { boasVindas, publicarInicio, canaisDosProjetos } from "../src/slack/app.ts";

const AP = { text: "Oi", blocks: [{ type: "divider" }] };

test("boas-vindas: manda a apresentação em privado para quem entrou", async () => {
  const { chat, enviados } = chatFalso(() => false);
  await boasVindas(chat, { id: "U1" }, AP, () => {});
  assert.deepEqual(enviados, [{ channel: "U1", text: "Oi", blocks: AP.blocks }]);
});

test("boas-vindas: ignora bot e conta apagada", async () => {
  const { chat, enviados } = chatFalso(() => false);
  await boasVindas(chat, { id: "B1", is_bot: true }, AP, () => {});
  await boasVindas(chat, { id: "U2", deleted: true }, AP, () => {});
  assert.equal(enviados.length, 0);
});

test("boas-vindas: falha do Slack vira só log", async () => {
  const { chat } = chatFalso(() => true);
  const logs: string[] = [];
  await boasVindas(chat, { id: "U1" }, AP, (m) => logs.push(m));
  assert.equal(logs.length, 1);
});

function viewsFalso(falha = false) {
  const publicados: { user_id: string; view: { type: string; blocks: unknown[] } }[] = [];
  return {
    publicados,
    views: {
      publish: async (a: { user_id: string; view: unknown }) => {
        publicados.push(a as (typeof publicados)[number]);
        if (falha) throw new Error("falhou");
        return { ok: true };
      },
    },
  };
}

test("aba Início: publica a apresentação na aba home", async () => {
  const { views, publicados } = viewsFalso();
  await publicarInicio(views, { user: "U1", tab: "home" }, AP, () => {});
  assert.equal(publicados.length, 1);
  assert.equal(publicados[0].user_id, "U1");
  assert.equal(publicados[0].view.type, "home");
  assert.deepEqual(publicados[0].view.blocks, AP.blocks);
});

test("aba Início: não publica na aba de mensagens", async () => {
  const { views, publicados } = viewsFalso();
  await publicarInicio(views, { user: "U1", tab: "messages" }, AP, () => {});
  assert.equal(publicados.length, 0);
});

test("aba Início: falha do Slack vira só log", async () => {
  const { views } = viewsFalso(true);
  const logs: string[] = [];
  await publicarInicio(views, { user: "U1", tab: "home" }, AP, (m) => logs.push(m));
  assert.equal(logs.length, 1);
});

test("canais dos projetos: na ordem do projetos.json", () => {
  const cfg = { projetos: [{ canal: "C1" }, { canal: "C2" }] } as never;
  assert.deepEqual(canaisDosProjetos(cfg), ["C1", "C2"]);
});
