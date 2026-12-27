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
  runInlineXmlVerification,
  compareTwoCases,
  buildComparison,
  formatReportAsText,
  type RunOptions,
} from './verifier.js';
export {
  SARIF_SCHEMA_URL,
  formatVerificationReportAsSarif,
  formatXmlReportAsSarif,
  formatBatchXmlReportAsSarif,
  formatIssuerReportAsSarif,
  formatSchematronReportAsSarif,
  type IssuerVerificationReport,
  type JpPintXmlBatchFileEntry,
  type JpPintXmlBatchReport,
  type SarifLog,
  type SarifResult,
  type SarifRuleDescriptor,
} from './sarif.js';
