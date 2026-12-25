export type ProjectPlatform = "github" | "cloudflare" | "web" | "mobile" | "other";

export interface ProjectWorkspace {
  projectId: string;
  name: string;
  repository?: string;
  developmentBranch?: string;
  platforms: ProjectPlatform[];
  createdAt: string;
  isolationKey: string;
}

export interface RegisterProjectInput {
  projectId: string;
  name: string;
  repository?: string;
  developmentBranch?: string;
  platforms?: ProjectPlatform[];
}

/**
 * In-memory project directory foundation. Each project has a unique isolation key.
 * Persistence and provider connections are intentionally supplied by later adapters.
 */
export class ProjectWorkspaceRegistry {
  private readonly projects = new Map<string, ProjectWorkspace>();

  register(input: RegisterProjectInput, now = new Date().toISOString()): ProjectWorkspace {
    const projectId = input.projectId.trim();
    const name = input.name.trim();
    if (!projectId || !name) throw new Error("Project id and name are required.");
    if (this.projects.has(projectId)) throw new Error(`Project already registered: ${projectId}`);
    const repository = input.repository?.trim();
    const developmentBranch = input.developmentBranch?.trim();
    if (repository && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      throw new Error("Repository must use owner/name format.");
    }
    const platforms: ProjectPlatform[] = [...new Set<ProjectPlatform>(input.platforms ?? ["other"])];
    const workspace: ProjectWorkspace = Object.freeze({
      projectId,
      name,
      ...(repository ? { repository } : {}),
      ...(developmentBranch ? { developmentBranch } : {}),
      platforms,
      createdAt: now,
      isolationKey: `project:${projectId}`,
    });
    this.projects.set(projectId, workspace);
    return workspace;
  }

  get(projectId: string): ProjectWorkspace {
    const workspace = this.projects.get(projectId);
    if (!workspace) throw new Error(`Unknown project workspace: ${projectId}`);
    return workspace;
  }

  list(): ProjectWorkspace[] {
    return [...this.projects.values()];
  }

  assertTaskScope(projectId: string, taskProjectId: string): ProjectWorkspace {
    if (!projectId || projectId !== taskProjectId) {
      throw new Error("Task project scope mismatch; cross-project access is denied.");
    }
    return this.get(projectId);
  }
}
