import { test } from "node:test";
import assert from "node:assert/strict";
import { apresentarA, listarMembros, paraApresentar, type Membro } from "../src/apresentar.ts";

test("disparo: listarMembros segue as páginas do users.list", async () => {
  const pedidos: (string | undefined)[] = [];
  const users = {
    list: async (a: { cursor?: string; limit: number }) => {
      pedidos.push(a.cursor);
      return a.cursor
        ? { members: [{ id: "U2" }], response_metadata: { next_cursor: "" } }
        : { members: [{ id: "U1" }], response_metadata: { next_cursor: "pag2" } };
    },
  };
  const membros = await listarMembros(users);
  assert.deepEqual(membros.map((m) => m.id), ["U1", "U2"]);
  assert.deepEqual(pedidos, [undefined, "pag2"]);
});

test("disparo: tira bots, contas apagadas e o Slackbot", () => {
  const membros: Membro[] = [
    { id: "U1" },
    { id: "B1", is_bot: true },
    { id: "U2", deleted: true },
    { id: "USLACKBOT" },
    { id: "U3" },
  ];
  assert.deepEqual(paraApresentar(membros).map((m) => m.id), ["U1", "U3"]);
});

test("disparo: falha em um não interrompe os demais e entra no relatório", async () => {
  const enviados: string[] = [];
  const chat = {
    postMessage: async (a: { channel: string; text: string; blocks: unknown[] }) => {
      if (a.channel === "U2") throw new Error("channel_not_found");
      enviados.push(a.channel);
      return { ok: true };
    },
  };
  let esperas = 0;
  const r = await apresentarA(chat, [{ id: "U1" }, { id: "U2" }, { id: "U3" }], { text: "Oi", blocks: [] }, {
    esperar: async () => {
      esperas++;
    },
  });
  assert.deepEqual(r.enviados, ["U1", "U3"]);
  assert.equal(r.falhas.length, 1);
  assert.equal(r.falhas[0].id, "U2");
  assert.match(r.falhas[0].erro, /channel_not_found/);
  assert.deepEqual(enviados, ["U1", "U3"]);
  assert.equal(esperas, 2);
});
