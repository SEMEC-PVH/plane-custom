export type Projeto = { projectId: string; identificador: string; canal: string };

export type Config = {
  slackBotToken: string;
  slackAppToken: string;
  planeApiUrl: string;
  planeUrl: string;
  workspace: string;
  planeApiKey: string;
  webhookSecret: string;
  porta: number;
  projetos: Projeto[];
  emails: Record<string, string>;
  /** Avisos do Gitea por consulta à API; ausente quando GITEA_TOKEN não está definido. */
  gitea?: ConfigGitea;
};

/** `repo` é "dono/nome"; `pacotes` são prefixos de nome de pacote do dono que avisam no mesmo canal. */
export type RepoGitea = { repo: string; canal: string; pacotes?: string[] };

export type ConfigGitea = { url: string; token: string; repos: RepoGitea[]; intervaloMs: number };

function obrigatoria(env: NodeJS.ProcessEnv, nome: string): string {
  const valor = env[nome];
  if (!valor) throw new Error(`Variável de ambiente obrigatória ausente: ${nome}`);
  return valor;
}

export function carregarConfig(env: NodeJS.ProcessEnv, lerArquivo: (caminho: string) => string): Config {
  const slackBotToken = obrigatoria(env, "SLACK_BOT_TOKEN");
  const slackAppToken = obrigatoria(env, "SLACK_APP_TOKEN");
  const planeApiUrl = obrigatoria(env, "PLANE_API_URL");
  const planeUrl = obrigatoria(env, "PLANE_URL");
  const workspace = obrigatoria(env, "PLANE_WORKSPACE");
  const planeApiKey = obrigatoria(env, "PLANE_API_KEY");
  const webhookSecret = obrigatoria(env, "PLANE_WEBHOOK_SECRET");

  const porta = env.PORTA ? Number(env.PORTA) : 3000;
  if (!Number.isInteger(porta) || porta <= 0) throw new Error(`PORTA inválida: ${env.PORTA}`);

  const projetos = JSON.parse(lerArquivo(env.PROJETOS_JSON || "./projetos.json")) as Projeto[];

  const emails: Record<string, string> = {};
  const brutos = env.EMAILS_JSON ? (JSON.parse(env.EMAILS_JSON) as Record<string, string>) : {};
  for (const [plane, slack] of Object.entries(brutos)) {
    emails[plane.toLowerCase()] = slack.toLowerCase();
  }

  let gitea: ConfigGitea | undefined;
  if (env.GITEA_TOKEN) {
    const intervaloS = env.GITEA_INTERVALO_S ? Number(env.GITEA_INTERVALO_S) : 60;
    if (!Number.isFinite(intervaloS) || intervaloS < 15) {
      throw new Error(`GITEA_INTERVALO_S inválido (mínimo 15): ${env.GITEA_INTERVALO_S}`);
    }
    gitea = {
      url: (env.GITEA_URL || "https://git.portovelho.ro.gov.br").replace(/\/+$/, ""),
      token: env.GITEA_TOKEN,
      repos: (JSON.parse(lerArquivo(env.GITEA_JSON || "./gitea.json")) as RepoGitea[]).filter((r) => r.canal),
      intervaloMs: intervaloS * 1000,
    };
  }

  return {
    gitea,
    slackBotToken,
    slackAppToken,
    planeApiUrl: planeApiUrl.replace(/\/+$/, ""),
    planeUrl: planeUrl.replace(/\/+$/, ""),
    workspace,
    planeApiKey,
    webhookSecret,
    porta,
    projetos,
    emails,
  };
}

export function projetoPorId(cfg: Config, projectId: string): Projeto | undefined {
  return cfg.projetos.find((p) => p.projectId === projectId);
}

export function projetoPorCanal(cfg: Config, canal: string): Projeto | undefined {
  if (!canal) return undefined;
  return cfg.projetos.find((p) => p.canal === canal);
}

export function emailSlackDe(cfg: Config, emailPlane: string): string {
  const e = emailPlane.toLowerCase();
  return cfg.emails[e] ?? e;
}

export function emailPlaneDe(cfg: Config, emailSlack: string): string {
  const e = emailSlack.toLowerCase();
  for (const [plane, slack] of Object.entries(cfg.emails)) {
    if (slack === e) return plane;
  }
  return e;
}
