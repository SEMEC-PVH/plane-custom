import { projetoPorId, type Config, type Projeto } from "./config.ts";
import { CAMPOS, type ComentarioPlane, type IssuePlane, type PayloadPlane } from "./plane/tipos.ts";

export type RefIssue = { projectId: string; issueId: string };

export type ResumoIssue = RefIssue & {
  /** Ex.: SISC-42. */
  identificador: string;
  titulo: string;
  /** Nome do estado. */
  estado: string;
  /** Prioridade do Plane (urgent, high, medium, low, none). */
  prioridade: string;
  /** Nomes de exibição. */
  responsaveis: string[];
};

export type Aviso =
  | { tipo: "issue_criada"; projeto: Projeto; issue: ResumoIssue }
  | {
      tipo: "estado_mudou";
      projeto: Projeto;
      issue: ResumoIssue;
      quem: string;
      /** Id do estado anterior (activity.old_value); o nome é resolvido na entrega. */
      estadoAnteriorId?: string;
    }
  | { tipo: "comentario"; projeto: Projeto; ref: RefIssue; quem: string; comentarioId: string }
  | { tipo: "atribuido"; projeto: Projeto; issue: ResumoIssue; emailPlane: string; quem: string };

function resumir(d: IssuePlane, projeto: Projeto): ResumoIssue {
  return {
    projectId: d.project,
    issueId: d.id,
    identificador: `${projeto.identificador}-${d.sequence_id}`,
    titulo: d.name,
    estado: d.state?.name ?? "",
    prioridade: d.priority ?? "none",
    responsaveis: (d.assignees ?? []).map((a) => a.display_name),
  };
}

function ids(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function atribuidos(
  d: IssuePlane,
  projeto: Projeto,
  novos: string[],
  quem: string,
  actorId: string,
  suprimidos: (issueId: string, pessoaId: string) => boolean
): Aviso[] {
  const issue = resumir(d, projeto);
  const avisos: Aviso[] = [];
  for (const id of novos) {
    if (id === actorId || suprimidos(d.id, id)) continue;
    const pessoa = (d.assignees ?? []).find((a) => a.id === id);
    if (!pessoa?.email) continue;
    avisos.push({ tipo: "atribuido", projeto, issue, emailPlane: pessoa.email, quem });
  }
  return avisos;
}

export function interpretar(
  p: PayloadPlane,
  cfg: Config,
  botUserId: string,
  suprimidos: (issueId: string, pessoaId: string) => boolean
): Aviso[] {
  if (p.action === "deleted") return [];
  const projectId = (p.data as { project?: string }).project;
  const projeto = projectId ? projetoPorId(cfg, projectId) : undefined;
  if (!projeto || !projeto.canal) return [];

  const quem = p.activity?.actor?.display_name ?? "";
  const actorId = p.activity?.actor?.id ?? "";

  if (p.event === "issue_comment") {
    if (p.action !== "created") return [];
    const c = p.data as ComentarioPlane;
    if (c.actor === botUserId || actorId === botUserId) return [];
    return [{ tipo: "comentario", projeto, ref: { projectId: c.project, issueId: c.issue }, quem, comentarioId: c.id }];
  }

  if (p.event !== "issue") return [];
  const d = p.data as IssuePlane;

  if (p.action === "created") {
    const todos = (d.assignees ?? []).map((a) => a.id);
    return [
      { tipo: "issue_criada", projeto, issue: resumir(d, projeto) },
      ...atribuidos(d, projeto, todos, quem, actorId, suprimidos),
    ];
  }

  const campo = p.activity?.field;
  if (!campo) return [];
  if ((CAMPOS.estado as readonly string[]).includes(campo)) {
    const anterior = p.activity.old_value;
    return [
      {
        tipo: "estado_mudou",
        projeto,
        issue: resumir(d, projeto),
        quem,
        ...(typeof anterior === "string" && anterior ? { estadoAnteriorId: anterior } : {}),
      },
    ];
  }
  if ((CAMPOS.responsaveis as readonly string[]).includes(campo)) {
    const antes = new Set(ids(p.activity.old_value));
    const novos = ids(p.activity.new_value).filter((id) => !antes.has(id));
    return atribuidos(d, projeto, novos, quem, actorId, suprimidos);
  }
  return [];
}
