import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { emailSlackDe, type Config } from "./config.ts";
import { interpretar, type Aviso, type RefIssue, type ResumoIssue } from "./avisos.ts";
import { assinaturaValida } from "./plane/assinatura.ts";
import type { PayloadPlane } from "./plane/tipos.ts";
import { montarMensagem, type Extras } from "./slack/mensagens.ts";
import type { Supressor } from "./acoes/pegar.ts";

export type Enviar = (canalOuUsuario: string, msg: { text: string; blocks: unknown[] }) => Promise<void>;

export type DepsServidor = {
  cfg: Config;
  /** Id do usuário da chave de API (o "SEMEC Bot"); `undefined` até a inicialização conseguir. */
  botUserId: () => string | undefined;
  /** Falso enquanto o Plane (id do bot) ou o Slack ainda não responderam: webhook e /saude dão 503. */
  pronto: () => boolean;
  /** Nome de um estado do projeto, para "anterior → novo"; pode lançar ou devolver undefined. */
  nomeDoEstado: (projectId: string, stateId: string) => Promise<string | undefined>;
  /** Nome do projeto, para a mensagem privada de atribuição; pode lançar ou devolver undefined. */
  nomeDoProjeto: (projectId: string) => Promise<string | undefined>;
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

  /** Resolve um detalhe opcional da mensagem; se falhar, registra e segue sem ele. */
  async function talvez(oque: string, buscar: () => Promise<string | undefined>): Promise<string | undefined> {
    try {
      return await buscar();
    } catch (e) {
      log(`ponte-slack: não consegui ${oque}: ${String(e)}`);
      return undefined;
    }
  }

  async function entregar(a: Aviso): Promise<void> {
    if (a.tipo === "atribuido") {
      const email = emailSlackDe(cfg, a.emailPlane);
      const usuario = await deps.acharUsuarioSlack(email);
      if (!usuario) {
        log(`ponte-slack: sem usuário no Slack para ${a.issue.identificador} (${email}); aviso não enviado`);
        return;
      }
      const nomeProjeto = await talvez("o nome do projeto", () => deps.nomeDoProjeto(a.projeto.projectId));
      await deps.enviar(usuario, montarMensagem(a, cfg, { nomeProjeto }));
      return;
    }
    const extras: Extras = {};
    if (a.tipo === "comentario") {
      try {
        extras.issueDoComentario = await deps.resumoDoComentario(a.ref);
      } catch (e) {
        log(`ponte-slack: não consegui o resumo da issue do comentário: ${String(e)}`);
      }
    }
    if (a.tipo === "estado_mudou" && a.estadoAnteriorId) {
      const id = a.estadoAnteriorId;
      extras.estadoAnterior = await talvez("o nome do estado anterior", () => deps.nomeDoEstado(a.issue.projectId, id));
    }
    await deps.enviar(a.projeto.canal, montarMensagem(a, cfg, extras));
  }

  async function processar(corpo: Buffer): Promise<void> {
    let avisos: Aviso[];
    try {
      const payload = JSON.parse(corpo.toString("utf8")) as PayloadPlane;
      avisos = interpretar(payload, cfg, deps.botUserId() ?? "", deps.supressor.suprimido);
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

    if (req.method === "GET" && rota === "/saude") return deps.pronto() ? texto(200, "ok") : texto(503, "iniciando");
    if (req.method !== "POST" || rota !== "/plane/webhook") return texto(404, "não encontrado");
    // Antes de conhecer o bot e de o Slack conectar, não dá para filtrar nem entregar: o 503 faz o
    // Plane tentar de novo mais tarde. Responde sem ler o corpo, que não entra no controle de repetidos.
    if (!deps.pronto()) {
      res.setHeader("connection", "close");
      return texto(503, "iniciando");
    }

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
