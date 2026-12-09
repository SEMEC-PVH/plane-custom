import { projetoPorId, type Config } from "../config.ts";
import type { RefIssue, ResumoIssue } from "../avisos.ts";
import type { EstadoPlane, IssuePlane, PessoaPlane } from "./tipos.ts";

const TTL_MS = 10 * 60_000;

type Entrada<T> = { ate: number; valor: T };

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

  /** POST/PATCH da API pública devolvem ids (sem expand); relê a issue para voltar no formato expandido. */
  async criarIssue(
    projectId: string,
    dados: { name: string; description_html: string; assignees: string[] }
  ): Promise<IssuePlane> {
    const criada = await this.chamar<{ id: string }>("POST", `/projects/${projectId}/issues/`, dados);
    return this.issue({ projectId, issueId: criada.id });
  }

  /** Na API pública `assignees` substitui a lista inteira: quem chama manda a união. Não relê a issue. */
  async alterarIssue(ref: RefIssue, dados: { assignees?: string[]; state?: string }): Promise<void> {
    await this.chamar("PATCH", `/projects/${ref.projectId}/issues/${ref.issueId}/`, dados);
  }

  async atualizarIssue(ref: RefIssue, dados: { assignees?: string[]; state?: string }): Promise<IssuePlane> {
    await this.alterarIssue(ref, dados);
    return this.issue(ref);
  }

  async comentar(ref: RefIssue, html: string): Promise<void> {
    await this.chamar("POST", `/projects/${ref.projectId}/issues/${ref.issueId}/comments/`, { comment_html: html });
  }
}
