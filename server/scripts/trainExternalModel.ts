import { trainPanelModelFromPath } from '../engines/externalDatasetTrainer.ts';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function main() {
  const inputPath = getArg('--input');
  if (!inputPath) {
    console.error(
      'Usage: npm run ml:train -- --input <path-to-csv-or-folder> [--horizon 20] [--benchmark <csv>] [--output data/models/panel_model.json]'
    );
    process.exit(1);
  }

  const horizonRaw = Number(getArg('--horizon') ?? '20');
  const horizonDays = Number.isFinite(horizonRaw) && horizonRaw >= 3 ? Math.round(horizonRaw) : 20;
  const benchmarkPath = getArg('--benchmark');
  const outputPath = getArg('--output');
  const datasetName = getArg('--name');

  console.log(`[ML Trainer] Loading external dataset from ${inputPath} (horizon=${horizonDays}D)...`);
  const { artifact, outputPath: savedPath } = trainPanelModelFromPath({
    inputPath,
    horizonDays,
    benchmarkPath,
    outputPath,
    datasetName,
  });

  console.log('[ML Trainer] Training & walk-forward CV complete.');
  console.log(`  Dataset          : ${artifact.datasetName}`);
  console.log(`  Symbols Covered  : ${artifact.symbolsCount}`);
  console.log(`  Panel Samples    : ${artifact.totalRowsEvaluated}`);
  console.log(`  OOS Predictions  : ${artifact.validation.oosPredictions} across ${artifact.validation.folds} folds`);
  console.log(`  OOS Accuracy     : ${artifact.validation.oosAccuracyPct}% (baseline ${artifact.validation.baselineUpRatePct}%)`);
  console.log(`  Brier Score      : ${artifact.validation.brierScore} (BSS ${artifact.validation.brierSkillScore})`);
  console.log(`  OOS ROC-AUC      : ${artifact.validation.rocAuc ?? 'N/A'}`);
  console.log(`  Quality Gate     : ${artifact.validation.passesQualityGate ? 'PASSED (blended into live inference)' : 'FAILED (held back from live blending)'}`);
  console.log(`  Artifact Saved   : ${savedPath}`);
}

main();
