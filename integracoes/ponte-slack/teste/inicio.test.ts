import { test } from "node:test";
import assert from "node:assert/strict";
import { repetirAteConseguir } from "../src/inicio.ts";

test("repete com recuo 5 s → 60 s, registra cada falha e para quando dá certo", async () => {
  const esperas: number[] = [];
  const logs: string[] = [];
  let n = 0;
  await repetirAteConseguir(
    async () => {
      n++;
      if (n < 7) throw new Error(`falha ${n}`);
    },
    { log: (m) => logs.push(m), esperar: async (ms) => void esperas.push(ms) }
  );
  assert.equal(n, 7);
  assert.deepEqual(esperas, [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  assert.equal(logs.length, 6);
  assert.match(logs[0], /falha 1/);
});

test("deu certo de primeira: nem espera nem log", async () => {
  const esperas: number[] = [];
  const logs: string[] = [];
  await repetirAteConseguir(async () => {}, { log: (m) => logs.push(m), esperar: async (ms) => void esperas.push(ms) });
  assert.equal(esperas.length, 0);
  assert.equal(logs.length, 0);
});
