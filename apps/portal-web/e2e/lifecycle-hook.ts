import { execFileSync } from "node:child_process";
export function hook(action: "restart-api" | "stop-idp" | "start-idp") {
  const command = process.env.ALISS_LIFECYCLE_HOOK;
  if (!command)
    throw new Error(
      "ALISS_LIFECYCLE_HOOK is required for coordinated infrastructure checks",
    );
  try {
    console.log(`infra hook: ${action} start`);
    execFileSync(command, [action], { stdio: "ignore", timeout: 120_000 });
    console.log(`infra hook: ${action} complete`);
  } catch {
    throw new Error(`Coordinated local lifecycle hook failed: ${action}`);
  }
}
