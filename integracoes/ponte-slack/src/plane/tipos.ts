// Formatos dos webhooks do Plane v1.4.2, conferidos em teste/fixtures/ (capturas reais).

export interface PessoaPlane {
  id: string;
  email: string;
  display_name: string;
  first_name?: string;
  last_name?: string;
}

/** Item de `project-members-lite`: papel 5 = convidado, 15 = membro, 20 = admin. */
export interface MembroProjeto {
  id: string;
  email?: string;
  display_name?: string;
  role: number;
  is_active: boolean;
}

export interface EstadoPlane {
  id: string;
  name: string;
  color?: string;
  group: string;
}

export interface IssuePlane {
  id: string;
  name: string;
  sequence_id: number;
  project: string;
  priority: string;
  state: EstadoPlane;
  assignees: PessoaPlane[];
}

export interface ComentarioPlane {
  id: string;
  issue: string;
  project: string;
  actor: string;
}

export interface Atividade {
  /** null em criação. */
  field: string | null;
  old_value: unknown;
  new_value: unknown;
  actor: PessoaPlane;
}

export interface PayloadPlane<D = IssuePlane | ComentarioPlane> {
  event: string;
  /** O Plane manda no passado: created, updated, deleted. */
  action: "created" | "updated" | "deleted";
  webhook_id: string;
  workspace_id: string;
  workspace_slug: string;
  data: D;
  activity: Atividade;
}

/**
 * Nomes de activity.field vistos nas capturas: o app web manda state_id e assignee_ids; a API
 * pública manda state e assignees (old_value/new_value são ids; em responsáveis, listas de ids).
 */
export const CAMPOS = {
  estado: ["state_id", "state"],
  responsaveis: ["assignee_ids", "assignees"],
} as const;
