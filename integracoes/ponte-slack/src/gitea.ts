import type { ConfigGitea, RepoGitea } from "./config.ts";
import { escapar } from "./acoes/pegar.ts";

/**
 * Avisos do Gitea por consulta (o Gitea da prefeitura não deixa webhook chamar nenhum endereço,
 * nem interno). A cada rodada, lê o feed de atividades de cada repositório e os pacotes do dono,
 * e avisa no canal do repositório o que for novo. Só vão número, título e link: o texto de
 * comentário e de revisão (que o feed traz em `content`) nunca sai daqui.
 *
 * A primeira leitura de cada fonte só marca onde parar: nada do que já existia é avisado. O que
 * acontecer com a ponte fora do ar não é avisado depois.
 */

export type AtividadeGitea = {
  id: number;
  op_type: string;
  content?: string;
  ref_name?: string;
  act_user?: { login?: string; full_name?: string };
};

export type PacoteGitea = { id: number; type: string; name: string; version: string; html_url?: string };

type PrGitea = { number: number; title: string; html_url: string };

export type EnviarTexto = (canal: string, texto: string) => Promise<void>;

const VERBO_PR: Record<string, string> = {
  create_pull_request: "abriu",
  merge_pull_request: "mesclou",
  auto_merge_pull_request: "mesclou (automático)",
  close_pull_request: "fechou sem mesclar",
  reopen_pull_request: "reabriu",
  comment_pull: "comentou no",
  approve_pull_request: "aprovou",
  reject_pull_request: "pediu mudanças no",
  pull_request_ready_for_review: "marcou como pronto para revisão",
};

function quem(a: AtividadeGitea): string {
  return escapar(a.act_user?.full_name?.trim() || a.act_user?.login || "Alguém");
}

/** O feed guarda o número do PR antes do primeiro "|"; o resto (título ou texto do comentário) é ignorado. */
export function numeroDoPr(a: AtividadeGitea): number | undefined {
  const n = Number(String(a.content ?? "").split("|")[0]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function textoDePr(a: AtividadeGitea, repo: string, pr: PrGitea): string | undefined {
  const verbo = VERBO_PR[a.op_type];
  if (!verbo) return undefined;
  const artigo = verbo.endsWith(" no") ? "" : "o ";
  const titulo = pr.title.trim() ? ` ${escapar(pr.title.trim())}` : "";
  return `*${quem(a)}* ${verbo} ${artigo}PR <${pr.html_url}|#${pr.number}${titulo}> em ${escapar(repo)}`;
}

export function textoDeRelease(a: AtividadeGitea, repo: string, urlBase: string): string {
  const tag = String(a.ref_name ?? "").replace(/^refs\/tags\//, "");
  const titulo = String(a.content ?? "").trim();
  const nome = escapar([tag, titulo && titulo !== tag ? titulo : ""].filter(Boolean).join(" ") || "nova release");
  const url = tag ? `${urlBase}/${repo}/releases/tag/${encodeURIComponent(tag)}` : `${urlBase}/${repo}/releases`;
  return `*${quem(a)}* publicou a release <${url}|${nome}> em ${escapar(repo)}`;
}

/** Junta os pacotes novos de uma rodada em uma mensagem por canal e versão; ignora a tag `latest`. */
export function textosDePacotes(
  novos: PacoteGitea[],
  repos: RepoGitea[]
): { canal: string; texto: string }[] {
  const grupos = new Map<string, { canal: string; versao: string; nomes: string[] }>();
  for (const p of novos) {
    if (p.version === "latest") continue;
    const dono = repos.find((r) => (r.pacotes ?? []).some((prefixo) => p.name.startsWith(prefixo)));
    if (!dono) continue;
    const chave = `${dono.canal} ${p.version}`;
    const g = grupos.get(chave) ?? { canal: dono.canal, versao: p.version, nomes: [] };
    const nome = escapar(p.name);
    const item = p.html_url ? `<${p.html_url}|${nome}>` : nome;
    if (!g.nomes.includes(item)) g.nomes.push(item);
    grupos.set(chave, g);
  }
  return [...grupos.values()].map((g) => ({
    canal: g.canal,
    texto: `${g.nomes.length > 1 ? "Pacotes publicados" : "Pacote publicado"}: ${g.nomes.join(", ")} (versão ${escapar(g.versao)})`,
  }));
}

export function criarVigiaGitea(deps: {
  cfg: ConfigGitea;
  fetchFn: typeof fetch;
  enviar: EnviarTexto;
  log: (msg: string) => void;
}): { rodada: () => Promise<void> } {
  const { cfg, fetchFn, enviar, log } = deps;
  const ultimoId = new Map<string, number>();
  let ultimoPacote: number | undefined;
  const donos = [...new Set(cfg.repos.filter((r) => r.pacotes?.length).map((r) => r.repo.split("/")[0]))];

  async function get<T>(caminho: string): Promise<T> {
    const res = await fetchFn(`${cfg.url}/api/v1${caminho}`, {
      headers: { Authorization: `token ${cfg.token}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Gitea respondeu ${res.status} em GET ${caminho.split("?")[0]}`);
    return (await res.json()) as T;
  }

  async function avisar(canal: string, texto: string): Promise<void> {
    try {
      await enviar(canal, texto);
    } catch (e) {
      log(`ponte-slack: aviso do Gitea não foi para o Slack: ${String(e)}`);
    }
  }

  async function repo(r: RepoGitea): Promise<void> {
    const feed = await get<AtividadeGitea[]>(`/repos/${r.repo}/activities/feeds?limit=50`);
    const maior = Math.max(0, ...feed.map((a) => a.id));
    const anterior = ultimoId.get(r.repo);
    ultimoId.set(r.repo, Math.max(anterior ?? 0, maior));
    if (anterior === undefined) return;

    const novas = feed.filter((a) => a.id > anterior).sort((a, b) => a.id - b.id);
    const prs = new Map<number, PrGitea>();
    for (const a of novas) {
      let texto: string | undefined;
      if (a.op_type === "publish_release") {
        texto = textoDeRelease(a, r.repo, cfg.url);
      } else if (VERBO_PR[a.op_type]) {
        const n = numeroDoPr(a);
        if (n === undefined) continue;
        let pr = prs.get(n);
        if (!pr) {
          try {
            // oxlint-disable-next-line no-await-in-loop -- poucas atividades por rodada, em ordem
            pr = await get<PrGitea>(`/repos/${r.repo}/pulls/${n}`);
          } catch {
            pr = { number: n, title: "", html_url: `${cfg.url}/${r.repo}/pulls/${n}` };
          }
          prs.set(n, pr);
        }
        texto = textoDePr(a, r.repo, pr);
      }
      // oxlint-disable-next-line no-await-in-loop -- avisos na ordem em que aconteceram
      if (texto) await avisar(r.canal, texto);
    }
  }

  async function pacotes(): Promise<void> {
    const todos: PacoteGitea[] = [];
    for (const dono of donos) {
      // oxlint-disable-next-line no-await-in-loop -- normalmente um dono só
      todos.push(...(await get<PacoteGitea[]>(`/packages/${encodeURIComponent(dono)}?limit=50`)));
    }
    const maior = Math.max(0, ...todos.map((p) => p.id));
    const anterior = ultimoPacote;
    ultimoPacote = Math.max(anterior ?? 0, maior);
    if (anterior === undefined) return;
    const novos = todos.filter((p) => p.id > anterior).sort((a, b) => a.id - b.id);
    for (const { canal, texto } of textosDePacotes(novos, cfg.repos)) {
      // oxlint-disable-next-line no-await-in-loop -- poucas mensagens
      await avisar(canal, texto);
    }
  }

  return {
    async rodada() {
      for (const r of cfg.repos) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- um repositório por vez, sem sobrecarregar o Gitea
          await repo(r);
        } catch (e) {
          log(`ponte-slack: Gitea, ${r.repo}: ${String(e)}`);
        }
      }
      if (donos.length) {
        try {
          await pacotes();
        } catch (e) {
          log(`ponte-slack: Gitea, pacotes: ${String(e)}`);
        }
      }
    },
  };
}
