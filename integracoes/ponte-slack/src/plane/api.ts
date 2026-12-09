import { projetoPorId, type Config } from "../config.ts";
import type { RefIssue, ResumoIssue } from "../avisos.ts";
import type { EstadoPlane, IssuePlane, MembroProjeto, PessoaPlane } from "./tipos.ts";

const TTL_MS = 10 * 60_000;

type Entrada<T> = { ate: number; valor: T };

/** O que o POST/PATCH da API pública devolve de útil: `assignees` vem como lista de ids. */
export type IssueGravada = { id: string; sequence_id?: number; assignees?: string[] };

function gravada(r: Record<string, unknown> | undefined): IssueGravada {
  const lista = r?.assignees;
  const assignees = Array.isArray(lista)
    ? lista
        .map((a) => (typeof a === "string" ? a : (a as { id?: unknown })?.id))
        .filter((x): x is string => typeof x === "string")
    : undefined;
  return {
    id: String(r?.id ?? ""),
    sequence_id: typeof r?.sequence_id === "number" ? r.sequence_id : undefined,
    assignees,
  };
}

/** Cliente da API pública do Plane (v1.4.2): /api/v1/workspaces/{slug}/..., chave em X-Api-Key. */
export class PlaneApi {
  private cache = new Map<string, Entrada<unknown>>();

  constructor(
    private cfg: Config,
    private fetchFn: typeof fetch,
    private agora: () => number = () => Date.now()
  ) {}

  private async chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const url = `${this.cfg.planeApiUrl}/api/v1/workspaces/${this.cfg.workspace}${caminho}`;
    const res = await this.fetchFn(url, {
      method: metodo,
      headers: { "X-Api-Key": this.cfg.planeApiKey, "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    if (!res.ok) throw new Error(`Plane respondeu ${res.status} em ${metodo} ${caminho}`);
    const texto = await res.text();
    return (texto ? JSON.parse(texto) : undefined) as T;
  }

  private async comCache<T>(chave: string, buscar: () => Promise<T>): Promise<T> {
    const e = this.cache.get(chave) as Entrada<T> | undefined;
    if (e && e.ate > this.agora()) return e.valor;
    const valor = await buscar();
    this.cache.set(chave, { ate: this.agora() + TTL_MS, valor });
    return valor;
  }

  /** O endpoint devolve uma lista simples de usuários com `role`; aceita também `{results}`. */
  membros(): Promise<PessoaPlane[]> {
    return this.comCache("membros", async () => {
      const r = await this.chamar<PessoaPlane[] | { results: PessoaPlane[] }>("GET", "/members/");
      return Array.isArray(r) ? r : r.results;
    });
  }

  estados(projectId: string): Promise<EstadoPlane[]> {
    return this.comCache(`estados:${projectId}`, async () => {
      const r = await this.chamar<{ results: EstadoPlane[] }>("GET", `/projects/${projectId}/states/`);
      return r.results;
    });
  }

  /** Com expand, state vem como {id,name,group} e assignees como pessoas (igual ao webhook). */
  issue(ref: RefIssue): Promise<IssuePlane> {
    return this.chamar<IssuePlane>("GET", `/projects/${ref.projectId}/issues/${ref.issueId}/?expand=assignees,state`);
  }

  async resumo(ref: RefIssue): Promise<ResumoIssue> {
    const d = await this.issue(ref);
    const projeto = projetoPorId(this.cfg, d.project);
    return {
      projectId: d.project,
      issueId: d.id,
      identificador: `${projeto?.identificador ?? d.project}-${d.sequence_id}`,
      titulo: d.name,
      estado: d.state?.name ?? "",
      prioridade: d.priority ?? "none",
      responsaveis: (d.assignees ?? []).map((a) => a.display_name),
    };
  }

  /**
   * Membros do projeto com papel e situação (`project-members-lite`). O `/members/` do projeto
   * devolve só os usuários, sem `role` nem `is_active`. Sem cache: quem acabou de ser
   * adicionado ao projeto não precisa esperar.
   */
  async membrosDoProjeto(projectId: string): Promise<MembroProjeto[]> {
    const todos: MembroProjeto[] = [];
    let cursor: string | undefined;
    for (let pagina = 0; pagina < 20; pagina++) {
      const q = `?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      // oxlint-disable-next-line no-await-in-loop -- páginas em sequência, cada uma pede o cursor da anterior
      const r = await this.chamar<{ results: MembroProjeto[]; next_cursor?: string; next_page_results?: boolean }>(
        "GET",
        `/projects/${projectId}/project-members-lite/${q}`
      );
      todos.push(...(r.results ?? []));
      if (!r.next_page_results || !r.next_cursor) break;
      cursor = r.next_cursor;
    }
    return todos;
  }

  /** Nome do projeto, com cache. */
  async nomeDoProjeto(projectId: string): Promise<string> {
    return this.comCache(`projeto:${projectId}`, async () => {
      const r = await this.chamar<{ name?: string }>("GET", `/projects/${projectId}/`);
      if (!r?.name) throw new Error(`Plane não devolveu o nome do projeto ${projectId}`);
      return r.name;
    });
  }

  /** Nome de um estado do projeto, pela lista em cache; `undefined` se não achar. */
  async nomeDoEstado(projectId: string, stateId: string): Promise<string | undefined> {
    return (await this.estados(projectId)).find((e) => e.id === stateId)?.name;
  }

  /**
   * Cria pela API pública. A resposta do POST já traz `sequence_id` e `assignees` (ids); não relê
   * a issue, para que uma falha depois da criação não pareça falha da criação.
   */
  async criarIssue(
    projectId: string,
    dados: { name: string; description_html: string; assignees: string[] }
  ): Promise<IssueGravada> {
    const r = await this.chamar<Record<string, unknown>>("POST", `/projects/${projectId}/issues/`, dados);
    return gravada(r);
  }

  /**
   * Na API pública `assignees` substitui a lista inteira: quem chama manda a união. Devolve os
   * responsáveis que o Plane de fato gravou (ele descarta, sem erro, quem não é membro ativo do
   * projeto com papel de membro ou admin).
   */
  async alterarIssue(ref: RefIssue, dados: { assignees?: string[]; state?: string }): Promise<IssueGravada> {
    const r = await this.chamar<Record<string, unknown>>(
      "PATCH",
      `/projects/${ref.projectId}/issues/${ref.issueId}/`,
      dados
    );
    return gravada(r);
  }

  async atualizarIssue(ref: RefIssue, dados: { assignees?: string[]; state?: string }): Promise<IssuePlane> {
    await this.alterarIssue(ref, dados);
    return this.issue(ref);
  }

  async comentar(ref: RefIssue, html: string): Promise<void> {
    await this.chamar("POST", `/projects/${ref.projectId}/issues/${ref.issueId}/comments/`, { comment_html: html });
  }
}
