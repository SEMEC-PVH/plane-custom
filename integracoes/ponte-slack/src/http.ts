import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { emailSlackDe, type Config } from "./config.ts";
import { interpretar, type Aviso, type RefIssue, type ResumoIssue } from "./avisos.ts";
import { assinaturaValida } from "./plane/assinatura.ts";
import type { PayloadPlane } from "./plane/tipos.ts";
import { montarMensagem } from "./slack/mensagens.ts";
import type { Supressor } from "./acoes/pegar.ts";

export type Enviar = (canalOuUsuario: string, msg: { text: string; blocks: unknown[] }) => Promise<void>;

export type DepsServidor = {
  cfg: Config;
  botUserId: string;
  supressor: Supressor;
  enviar: Enviar;
  acharUsuarioSlack: (email: string) => Promise<string | undefined>;
  resumoDoComentario: (ref: RefIssue) => Promise<ResumoIssue>;
  agora: () => number;
  log: (msg: string) => void;
};

const VALIDADE_DEDUPE_MS = 10 * 60_000;
const LIMITE_CORPO = 2 * 1024 * 1024;

function lerCorpo(req: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = [];
    let total = 0;
    req.on("data", (c: Buffer) => {
      total += c.length;
      if (total > LIMITE_CORPO) {
        resolve(undefined);
        req.destroy();
        return;
      }
      partes.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(partes)));
    req.on("error", reject);
  });
}

export function criarServidor(deps: DepsServidor): Server {
  const { cfg, log } = deps;
  // O Plane gera um x-plane-delivery novo a cada reenvio; o corpo repetido é que identifica a repetição.
  const vistos = new Map<string, number>();

  function repetido(corpo: Buffer): boolean {
    const agora = deps.agora();
    for (const [h, ate] of vistos) if (ate <= agora) vistos.delete(h);
    const hash = createHash("sha256").update(corpo).digest("hex");
    if (vistos.has(hash)) return true;
    vistos.set(hash, agora + VALIDADE_DEDUPE_MS);
    return false;
  }

  async function entregar(a: Aviso): Promise<void> {
    if (a.tipo === "atribuido") {
      const email = emailSlackDe(cfg, a.emailPlane);
      const usuario = await deps.acharUsuarioSlack(email);
      if (!usuario) {
        log(`ponte-slack: sem usuário no Slack para ${a.issue.identificador} (${email}); aviso não enviado`);
        return;
      }
      await deps.enviar(usuario, montarMensagem(a, cfg));
      return;
    }
    let resumo: ResumoIssue | undefined;
    if (a.tipo === "comentario") {
      try {
        resumo = await deps.resumoDoComentario(a.ref);
      } catch (e) {
        log(`ponte-slack: não consegui o resumo da issue do comentário: ${String(e)}`);
      }
    }
    await deps.enviar(a.projeto.canal, montarMensagem(a, cfg, resumo));
  }

  async function processar(corpo: Buffer): Promise<void> {
    let avisos: Aviso[];
    try {
      const payload = JSON.parse(corpo.toString("utf8")) as PayloadPlane;
      avisos = interpretar(payload, cfg, deps.botUserId, deps.supressor.suprimido);
    } catch (e) {
      log(`ponte-slack: webhook ignorado, payload inesperado: ${String(e)}`);
      return;
    }
    // Um aviso que falha não derruba os outros.
    for (const a of avisos) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- um aviso por vez, na ordem
        await entregar(a);
      } catch (e) {
        log(`ponte-slack: falha ao enviar aviso ${a.tipo}: ${String(e)}`);
      }
    }
  }

  return createServer((req, res) => {
    const texto = (status: number, corpo: string) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      res.end(corpo);
    };
    const rota = (req.url ?? "").split("?")[0];

    if (req.method === "GET" && rota === "/saude") return texto(200, "ok");
    if (req.method !== "POST" || rota !== "/plane/webhook") return texto(404, "não encontrado");

    lerCorpo(req)
      .then((corpo) => {
        if (!corpo) return texto(413, "corpo grande demais");
        const assinatura = req.headers["x-plane-signature"];
        if (!assinaturaValida(corpo, typeof assinatura === "string" ? assinatura : undefined, cfg.webhookSecret)) {
          return texto(401, "assinatura inválida");
        }
        if (repetido(corpo)) return texto(200, "ok");
        texto(200, "ok");
        processar(corpo).catch((e) => log(`ponte-slack: erro ao processar webhook: ${String(e)}`));
        return undefined;
      })
      .catch((e) => {
        log(`ponte-slack: erro ao ler webhook: ${String(e)}`);
        if (!res.headersSent) texto(400, "requisição inválida");
      });
  });
}
