import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { criarServidor, type Enviar } from "../src/http.ts";
import { criarSupressor } from "../src/acoes/pegar.ts";
import type { Config } from "../src/config.ts";
import type { ResumoIssue } from "../src/avisos.ts";

const SEGREDO = "segredo-de-teste";
const PROJETO = "d23209d2-65c1-4c93-a96a-538e2b3c261b";

const cfg: Config = {
  slackBotToken: "x",
  slackAppToken: "x",
  planeApiUrl: "http://api:8000",
  planeUrl: "https://plane.exemplo",
  workspace: "semec",
  planeApiKey: "k",
  webhookSecret: SEGREDO,
  porta: 0,
  projetos: [{ projectId: PROJETO, identificador: "SISC", canal: "C1" }],
  emails: {},
};

const dir = new URL("./fixtures/", import.meta.url);
function corpoDe(prefixo: string): string {
  const f = readdirSync(dir).find((a) => a.startsWith(prefixo));
  if (!f) throw new Error(`fixture ${prefixo} não encontrado`);
  return (JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { corpo: string }).corpo;
}
function assinar(corpo: string, segredo = SEGREDO): string {
  return createHmac("sha256", segredo).update(corpo).digest("hex");
}

type Envio = { destino: string; msg: { text: string; blocks: unknown[] } };

// O processamento roda depois da resposta; espera o evento esvaziar.
const esperar = () => new Promise((r) => setTimeout(r, 50));

async function subir(
  opcoes: {
    semSlack?: string[];
    resumo?: () => Promise<ResumoIssue>;
    pronto?: boolean;
    nomeDoEstado?: (projectId: string, stateId: string) => Promise<string | undefined>;
    nomeDoProjeto?: (projectId: string) => Promise<string | undefined>;
  } = {}
) {
  const envios: Envio[] = [];
  const logs: string[] = [];
  let agora = 1_000_000;
  let pronto = opcoes.pronto ?? true;
  const enviar: Enviar = async (destino, msg) => {
    envios.push({ destino, msg });
  };
  const servidor: Server = criarServidor({
    cfg,
    botUserId: () => (pronto ? "bot" : undefined),
    pronto: () => pronto,
    nomeDoEstado: opcoes.nomeDoEstado ?? (async () => "Backlog"),
    nomeDoProjeto: opcoes.nomeDoProjeto ?? (async () => "Sisconforme"),
    supressor: criarSupressor(() => agora),
    enviar,
    acharUsuarioSlack: async (email) => (opcoes.semSlack?.includes(email) ? undefined : `U-${email}`),
    resumoDoComentario:
      opcoes.resumo ??
      (async (ref) => ({
        ...ref,
        identificador: "SISC-1",
        titulo: "t",
        estado: "e",
        prioridade: "none",
        responsaveis: [],
      })),
    agora: () => agora,
    log: (m) => logs.push(m),
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  const post = (corpo: string, assinatura = assinar(corpo)) =>
    fetch(`${url}/plane/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-plane-signature": assinatura },
      body: corpo,
    });
  return {
    envios,
    logs,
    url,
    post,
    avancar: (ms: number) => (agora += ms),
    ficarPronto: () => {
      pronto = true;
    },
    fechar: () => new Promise<void>((ok) => servidor.close(() => ok())),
  };
}

test("assinatura errada: 401 e nada enviado", async () => {
  const s = await subir();
  try {
    const corpo = corpoDe("api-issue-created");
    const r = await s.post(corpo, assinar(corpo, "outro-segredo"));
    assert.equal(r.status, 401);
    await esperar();
    assert.equal(s.envios.length, 0);
  } finally {
    await s.fechar();
  }
});

test("issue criada com 2 responsáveis: 1 envio ao canal e 2 aos usuários", async () => {
  const s = await subir();
  try {
    const r = await s.post(corpoDe("api-issue-created"));
    assert.equal(r.status, 200);
    await esperar();
    assert.equal(s.envios.filter((e) => e.destino === "C1").length, 1);
    const dms = s.envios.filter((e) => e.destino.startsWith("U-")).map((e) => e.destino);
    assert.equal(dms.length, 2);
    assert.ok(dms.includes("U-ana.silva@exemplo.gov.br"));
    assert.ok(dms.includes("U-bruno.souza@exemplo.gov.br"));
    assert.equal(s.envios.length, 3);
  } finally {
    await s.fechar();
  }
});

test("mesmo corpo duas vezes: só a primeira envia; depois de 10 min envia de novo", async () => {
  const s = await subir();
  try {
    const corpo = corpoDe("api-issue-created");
    assert.equal((await s.post(corpo)).status, 200);
    await esperar();
    assert.equal(s.envios.length, 3);
    assert.equal((await s.post(corpo)).status, 200);
    await esperar();
    assert.equal(s.envios.length, 3);
    s.avancar(10 * 60_000 + 1);
    assert.equal((await s.post(corpo)).status, 200);
    await esperar();
    assert.equal(s.envios.length, 6);
  } finally {
    await s.fechar();
  }
});

test("responsável sem usuário no Slack: canal e o outro seguem, mais 1 linha de log", async () => {
  const s = await subir({ semSlack: ["bruno.souza@exemplo.gov.br"] });
  try {
    await s.post(corpoDe("api-issue-created"));
    await esperar();
    assert.equal(s.envios.length, 2);
    assert.ok(s.envios.some((e) => e.destino === "C1"));
    assert.ok(s.envios.some((e) => e.destino === "U-ana.silva@exemplo.gov.br"));
    assert.equal(s.logs.length, 1);
    assert.ok(!s.logs[0].includes("segredo"));
  } finally {
    await s.fechar();
  }
});

test("comentário: busca o resumo; se a busca falha, envia sem ele e registra", async () => {
  const s = await subir({
    resumo: async () => {
      throw new Error("falhou");
    },
  });
  try {
    await s.post(corpoDe("api-issue_comment"));
    await esperar();
    assert.equal(s.envios.length, 1);
    assert.equal(s.envios[0].destino, "C1");
    assert.equal(s.logs.length, 1);
  } finally {
    await s.fechar();
  }
});

test("payload com data nula: 200, erro registrado, servidor segue de pé", async () => {
  const s = await subir();
  try {
    const corpo = JSON.stringify({ event: "issue", action: "created", data: null });
    assert.equal((await s.post(corpo)).status, 200);
    await esperar();
    assert.equal(s.envios.length, 0);
    assert.ok(s.logs.length >= 1);
    assert.equal((await fetch(`${s.url}/saude`)).status, 200);
  } finally {
    await s.fechar();
  }
});

test("corpo que não é JSON, assinado: 200 e log", async () => {
  const s = await subir();
  try {
    assert.equal((await s.post("isto não é json")).status, 200);
    await esperar();
    assert.equal(s.envios.length, 0);
    assert.equal(s.logs.length, 1);
  } finally {
    await s.fechar();
  }
});

test("GET /saude: 200 ok; outras rotas: 404", async () => {
  const s = await subir();
  try {
    const r = await fetch(`${s.url}/saude`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "ok");
    assert.equal((await fetch(`${s.url}/nada`)).status, 404);
  } finally {
    await s.fechar();
  }
});

test("antes de ficar pronto: webhook e /saude respondem 503; depois, 200 e processa", async () => {
  const s = await subir({ pronto: false });
  try {
    const corpo = corpoDe("api-issue-created");
    assert.equal((await s.post(corpo)).status, 503);
    assert.equal((await fetch(`${s.url}/saude`)).status, 503);
    await esperar();
    assert.equal(s.envios.length, 0);
    s.ficarPronto();
    assert.equal((await fetch(`${s.url}/saude`)).status, 200);
    // O mesmo corpo, reenviado pelo Plane depois do 503, não pode ser tomado por repetido.
    assert.equal((await s.post(corpo)).status, 200);
    await esperar();
    assert.equal(s.envios.length, 3);
  } finally {
    await s.fechar();
  }
});

test("mudança de estado: resolve o nome do estado anterior pelo id", async () => {
  const pedidos: string[][] = [];
  const s = await subir({
    nomeDoEstado: async (p, e) => {
      pedidos.push([p, e]);
      return "Backlog";
    },
  });
  try {
    await s.post(corpoDe("api-issue-updated-state"));
    await esperar();
    assert.equal(s.envios.length, 1);
    assert.match(s.envios[0].msg.text, /Backlog → In Progress/);
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0][0], PROJETO);
  } finally {
    await s.fechar();
  }
});

test("estado anterior que não resolve: mensagem só com o novo e log", async () => {
  const s = await subir({
    nomeDoEstado: async () => {
      throw new Error("fora");
    },
  });
  try {
    await s.post(corpoDe("api-issue-updated-state"));
    await esperar();
    assert.equal(s.envios.length, 1);
    assert.match(s.envios[0].msg.text, /para In Progress$/);
    assert.equal(s.logs.length, 1);
  } finally {
    await s.fechar();
  }
});

test("atribuição: a mensagem privada leva o nome do projeto; se falhar, só o identificador", async () => {
  const s = await subir();
  try {
    await s.post(corpoDe("api-issue-created"));
    await esperar();
    const dm = s.envios.find((e) => e.destino.startsWith("U-"))!;
    assert.ok(JSON.stringify(dm.msg.blocks).includes("Projeto: Sisconforme (SISC)"));
  } finally {
    await s.fechar();
  }
  const s2 = await subir({
    nomeDoProjeto: async () => {
      throw new Error("fora");
    },
  });
  try {
    await s2.post(corpoDe("api-issue-created"));
    await esperar();
    const dm = s2.envios.find((e) => e.destino.startsWith("U-"))!;
    assert.ok(JSON.stringify(dm.msg.blocks).includes("Projeto: SISC"));
    assert.equal(s2.envios.length, 3);
  } finally {
    await s2.fechar();
  }
});
