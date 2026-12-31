import test from "node:test";
import assert from "node:assert/strict";
import { publicAgentRuntimeStatus } from "../src/agents/registry.js";
import { getDevOpsConfigurationReadiness } from "../src/agents/devops-team.js";

const PROVIDERS = {
  GITHUB_READ_TOKEN: "github-read-token-example",
  CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-example",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
};

test("read-only scheduled checks report their own gate independently of lease recovery", () => {
  const status = publicAgentRuntimeStatus({
    ...PROVIDERS,
    DEVOPS_READONLY_CHECKS_ENABLED: "true",
    DEVOPS_AUTONOMY_ENABLED: "false"
  });
  assert.equal(status.scheduledChecks.enabled, true);
  assert.equal(status.taskLeaseRecovery.enabled, false);
});

test("lease recovery does not falsely report read-only provider checks as enabled", () => {
  const status = publicAgentRuntimeStatus({
    ...PROVIDERS,
    DEVOPS_READONLY_CHECKS_ENABLED: "false",
    DEVOPS_AUTONOMY_ENABLED: "true"
  });
  assert.equal(status.scheduledChecks.enabled, false);
  assert.equal(status.taskLeaseRecovery.enabled, true);
});

test("read-only readiness does not require the separate lease-recovery gate", () => {
  const readiness = getDevOpsConfigurationReadiness({
    ...PROVIDERS,
    DEVOPS_READONLY_CHECKS_ENABLED: "true",
    DEVOPS_AUTONOMY_ENABLED: "false"
  });
  assert.equal(readiness.ready, true);
  assert.deepEqual(readiness.missing, []);
  assert.equal(readiness.checks.taskLeaseRecoveryEnabled, false);
});

test("missing read-only scheduler gate blocks readiness even if lease recovery is enabled", () => {
  const readiness = getDevOpsConfigurationReadiness({
    ...PROVIDERS,
    DEVOPS_READONLY_CHECKS_ENABLED: "false",
    DEVOPS_AUTONOMY_ENABLED: "true"
  });
  assert.equal(readiness.ready, false);
  assert.deepEqual(readiness.missing, ["readOnlyCheckEnablement"]);
});


test("scheduled queue execution reports its independent cron gate", () => {
  const disabled = publicAgentRuntimeStatus({ AGENT_SCHEDULED_EXECUTION_ENABLED: "false" });
  const enabled = publicAgentRuntimeStatus({ AGENT_SCHEDULED_EXECUTION_ENABLED: "true" });
  assert.equal(disabled.scheduledTaskExecution.enabled, false);
  assert.equal(disabled.scheduledTaskExecution.state, "disabled");
  assert.equal(enabled.scheduledTaskExecution.enabled, true);
  assert.equal(enabled.scheduledTaskExecution.state, "enabled");
});

test("scheduled queue execution status stays independent of read-only checks and lease recovery", () => {
  const status = publicAgentRuntimeStatus({
    AGENT_SCHEDULED_EXECUTION_ENABLED: "true",
    DEVOPS_READONLY_CHECKS_ENABLED: "false",
    DEVOPS_AUTONOMY_ENABLED: "false"
  });
  assert.equal(status.scheduledTaskExecution.enabled, true);
  assert.equal(status.scheduledChecks.enabled, false);
  assert.equal(status.taskLeaseRecovery.enabled, false);
});
