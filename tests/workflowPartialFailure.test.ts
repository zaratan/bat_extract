import { BatExtractWorkflow, LocalStepCommandRunner } from '../src/runCompleteWorkflow.js';

class FakeRunner extends LocalStepCommandRunner {
  private calls = 0;
  override run(): void {
    this.calls++;
    if (this.calls === 2) {
      throw new Error('forced failure');
    }
  }
}

describe('BatExtractWorkflow partial failure handling', () => {
  it('continues after a step failure without exiting process', async () => {
    const runner = new FakeRunner();
    // exitOnFatal=false : le workflow continue malgré l'échec d'une étape sans tuer le process.
    const workflow = new BatExtractWorkflow(runner, { exitOnFatal: false });
    await workflow.runCompleteWorkflow();
    // On ne vérifie pas l'intégralité du rapport ici (impl interne),
    // test se concentre sur absence d'exception bloquante.
  });
});
