import { appendFileSync } from "node:fs";

export default class StartupReporter {
  private started = false;

  onTestBegin() {
    if (this.started) return;
    this.started = true;
    const elapsed = Date.now() / 1000 - Number(process.env.E2E_START);
    const message = `First Playwright test started after ${elapsed.toFixed(1)}s`;
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    }
  }
}
