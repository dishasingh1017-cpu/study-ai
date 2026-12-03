import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { formatModelReportTable, runNexusModelHealthCheck } from '../ai/modelHealth.js';
import type { AiModelsReport } from '../ai/nexusClient.js';

async function tryPersistToFirestore(report: AiModelsReport): Promise<void> {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return;
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
    projectId?: string;
    firestoreDatabaseId?: string;
  };
  if (!cfg.projectId || cfg.projectId === 'remixed-project-id') return;

  try {
    const { getApps, initializeApp } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: cfg.projectId });
    const db =
      cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
        ? getFirestore(app, cfg.firestoreDatabaseId)
        : getFirestore(app);
    await db.doc('config/aiModels').set(report, { merge: true });
    console.log('Synced report to Firestore config/aiModels');
  } catch {
    // Starter-tier preview environments without Admin IAM skip Admin Firestore write gracefully;
    // Cloud Functions scheduledModelHealthCheck persists config/aiModels directly when deployed.
  }
}

async function main() {
  const report = await runNexusModelHealthCheck({
    writeFile: true,
    saveToFirestore: tryPersistToFirestore,
  });
  console.log(formatModelReportTable(report));
  console.log('Saved report to functions/model-report.json');
}

main().catch((err) => {
  console.error('Model health check failed:', err);
  process.exit(1);
});
