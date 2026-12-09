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
