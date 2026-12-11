/**
 * Disparo único da apresentação do SEMEC Bot para quem já está no Slack.
 *
 *   node --import tsx src/apresentar.ts            → simulação: só lista quem receberia
 *   node --import tsx src/apresentar.ts --enviar   → envia, um por segundo, e relata as falhas
 *
 * Lê só SLACK_BOT_TOKEN e PROJETOS_JSON (padrão ./projetos.json).
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { webApi } from "@slack/bolt";
import { apresentacao, type Apresentacao } from "./slack/apresentacao.ts";
import type { Projeto } from "./config.ts";

export type Membro = { id: string; name?: string; real_name?: string; is_bot?: boolean; deleted?: boolean };

type Users = {
  list(args: { cursor?: string; limit: number }): Promise<{
    members?: Membro[];
    response_metadata?: { next_cursor?: string };
  }>;
};

type Chat = { postMessage(args: { channel: string; text: string; blocks: unknown[] }): Promise<unknown> };

export async function listarMembros(users: Users): Promise<Membro[]> {
  const todos: Membro[] = [];
  let cursor: string | undefined;
  do {
    const r = await users.list({ cursor, limit: 200 });
    todos.push(...(r.members ?? []));
    cursor = r.response_metadata?.next_cursor || undefined;
  } while (cursor);
  return todos;
}

export function paraApresentar(membros: Membro[]): Membro[] {
  return membros.filter((m) => !m.is_bot && !m.deleted && m.id !== "USLACKBOT");
}

export async function apresentarA(
  chat: Chat,
  membros: Membro[],
  ap: Apresentacao,
  deps: { esperar: (ms: number) => Promise<void> }
): Promise<{ enviados: string[]; falhas: { id: string; erro: string }[] }> {
  const enviados: string[] = [];
  const falhas: { id: string; erro: string }[] = [];
  for (const [i, m] of membros.entries()) {
    if (i > 0) await deps.esperar(1000);
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- é o WebClient do Slack, não window.postMessage
      await chat.postMessage({ channel: m.id, text: ap.text, blocks: ap.blocks });
      enviados.push(m.id);
    } catch (e) {
      falhas.push({ id: m.id, erro: String(e) });
    }
  }
  return { enviados, falhas };
}

const nome = (m: Membro) => m.real_name || m.name || m.id;

async function main(): Promise<void> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new Error("Variável de ambiente obrigatória ausente: SLACK_BOT_TOKEN");
  const projetos = JSON.parse(readFileSync(process.env.PROJETOS_JSON || "./projetos.json", "utf8")) as Projeto[];
  const ap = apresentacao(projetos.map((p) => p.canal));
  const client = new webApi.WebClient(token);

  const membros = paraApresentar(await listarMembros(client.users as unknown as Users));
  if (!process.argv.includes("--enviar")) {
    console.log(`Simulação: ${membros.length} pessoas receberiam a apresentação (use --enviar para mandar):`);
    for (const m of membros) console.log(`- ${nome(m)} (${m.id})`);
    return;
  }
  const r = await apresentarA(client.chat as unknown as Chat, membros, ap, {
    esperar: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  });
  console.log(`Enviadas: ${r.enviados.length} de ${membros.length}.`);
  for (const f of r.falhas) console.log(`Falhou: ${nome(membros.find((m) => m.id === f.id)!)} (${f.id}): ${f.erro}`);
  if (r.falhas.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(String(e));
    process.exitCode = 1;
  });
}
