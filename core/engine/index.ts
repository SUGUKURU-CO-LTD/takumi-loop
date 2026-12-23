export { countResults, resolveOverallStatus } from './status.js';
export {
  SYNTHETIC_CASES,
  DEMO_DATA_AS_OF,
  getSyntheticCase,
  listAvailableCasesSummary,
  type SyntheticCaseDefinition,
} from './cases.js';
export {
  runSyntheticVerification,
  compareTwoCases,
  buildComparison,
  formatReportAsText,
  type RunOptions,
} from './verifier.js';
