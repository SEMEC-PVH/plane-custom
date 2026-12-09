import type { Config } from "../src/config.ts";

export const cfg: Config = {
  slackBotToken: "x",
  slackAppToken: "x",
  planeApiUrl: "http://api:8000",
  planeUrl: "https://plane.exemplo",
  workspace: "semec",
  planeApiKey: "chave-bot",
  webhookSecret: "s",
  porta: 3000,
  projetos: [{ projectId: "p1", identificador: "SISC", canal: "C1" }],
  emails: {},
};

export type Chamada = { metodo: string; url: string; headers: Record<string, string>; corpo: unknown };
export type Resposta = { status?: number; corpo: unknown };

export function fetchFalso(rotas: (c: Chamada) => Resposta) {
  const chamadas: Chamada[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const c: Chamada = {
      metodo: init?.method ?? "GET",
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    chamadas.push(c);
    const r = rotas(c);
    const status = r.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(r.corpo), { status });
  }) as typeof fetch;
  return { fn, chamadas };
}
