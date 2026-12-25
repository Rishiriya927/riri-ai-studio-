import type { AgentContext, AgentResult, AgentTask } from "../../shared-types/src/index";
import { runAgent, AgentRegistry } from "../../agent-core/src/index";
import { MasterDirector } from "./index";
import { ProjectWorkspaceRegistry } from "../../project-workspaces/src/index";

export interface DispatchOptions {
  now?: string;
  attempt?: number;
}

/**
 * Routes a task only after resolving its registered project workspace.
 * This layer performs no provider I/O; registered agents own their execution policy.
 */
export class TaskDispatcher {
  private readonly director: MasterDirector;

  constructor(
    private readonly agents: AgentRegistry,
    private readonly workspaces: ProjectWorkspaceRegistry,
  ) {
    this.director = new MasterDirector(agents);
  }

  async dispatch(task: AgentTask, options: DispatchOptions = {}): Promise<AgentResult> {
    const projectId = task.projectId?.trim();
    if (!projectId) throw new Error("A projectId is required for every dispatched task.");

    // Resolve and validate the project before selecting or invoking any agent.
    this.workspaces.assertTaskScope(projectId, task.projectId ?? "");
    const selection = this.director.selectAgent(task);
    const agent = this.agents.get(selection.agentId);
    const context: AgentContext = {
      task,
      now: options.now ?? new Date().toISOString(),
      attempt: options.attempt ?? 1,
    };
    if (!Number.isInteger(context.attempt) || context.attempt < 1) {
      throw new Error("Task attempt must be a positive integer.");
    }
    return runAgent(agent, context);
  }
}
