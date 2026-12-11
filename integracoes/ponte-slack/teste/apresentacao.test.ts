import { test } from "node:test";
import assert from "node:assert/strict";
import { apresentacao } from "../src/slack/apresentacao.ts";

const contar = (texto: string, trecho: string) => texto.split(trecho).length - 1;

test("apresentação: texto de notificação e canais sem repetição", () => {
  const ap = apresentacao(["C1", "C2", "C1"]);
  assert.ok(ap.text.startsWith("Oi, eu sou o SEMEC Bot"));
  const json = JSON.stringify(ap.blocks);
  assert.equal(contar(json, "<#C1>"), 1);
  assert.equal(contar(json, "<#C2>"), 1);
});

test("apresentação: explica cada coisa que o bot faz", () => {
  const json = JSON.stringify(apresentacao(["C1"]).blocks);
  for (const trecho of ["Pegar pra mim", "Criar issue no Plane", "Gitea", "#reunioes", "#ferramentas"]) {
    assert.ok(json.includes(trecho), `falta "${trecho}"`);
  }
});

test("apresentação: sem canais, omite a linha de canais", () => {
  const ap = apresentacao([]);
  assert.ok(ap.blocks.length > 0);
  assert.ok(!JSON.stringify(ap.blocks).includes("Canais dos sistemas"));
});
