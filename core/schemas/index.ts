import { z } from 'zod';

/**
 * 検証ステータス（4状態＋対象外）
 * CLI終了コード: PASS=0, FAIL=1, REVIEW=2, ERROR=3
 * 混在時は最大終了コードを採用し、NOT_APPLICABLE のみの場合は REVIEW(2) を返す。
 */
export const VerificationStatusSchema = z.enum(['PASS', 'FAIL', 'REVIEW', 'ERROR']);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const CaseOutcomeStatusSchema = z.enum([
  'PASS',
  'FAIL',
  'REVIEW',
  'ERROR',
  'NOT_APPLICABLE',
]);
export type CaseOutcomeStatus = z.infer<typeof CaseOutcomeStatusSchema>;

export const STATUS_EXIT_CODE: Record<VerificationStatus, 0 | 1 | 2 | 3> = {
  PASS: 0,
  FAIL: 1,
  REVIEW: 2,
  ERROR: 3,
};

/**
 * 根拠種別の厳格分離
 * 法令・公的仕様・取引先固有条件・会社固有設定を混同しない。
 */
export const RuleSourceTypeSchema = z.enum([
  'statute',
  'public_spec',
  'recipient_condition',
  'company_setting',
]);
export type RuleSourceType = z.infer<typeof RuleSourceTypeSchema>;

export const ApprovedStatusSchema = z.enum([
  'approved',
  'draft',
  'pending_review',
  'deprecated',
]);
export type ApprovedStatus = z.infer<typeof ApprovedStatusSchema>;

export const RuleProfileSchema = z.enum(['jp-invoice', 'jp-issuer']);
export type RuleProfile = z.infer<typeof RuleProfileSchema>;

export const DataModeSchema = z.enum(['synthetic_demo', 'isolated_adapter_measurement']);
export type DataMode = z.infer<typeof DataModeSchema>;

export const EvidenceItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  source_url: z.string().url(),
  source_reference: z.string().min(1),
  excerpt_summary: z.string().min(1),
  retrieved_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  verification_note: z.string().optional(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

/**
 * 全規則が保持すべき必須メタデータ
 */
export const RuleDefinitionSchema = z.object({
  rule_id: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  profile: RuleProfileSchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  jurisdiction: z.string().min(1),
  source_type: RuleSourceTypeSchema,
  source_url: z.string().url(),
  source_reference: z.string().min(1),
  published_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  retrieved_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  applicability: z.string().min(1),
  exceptions: z.array(z.string()),
  expected_behavior: z.string().min(1),
  evidence: z.array(EvidenceItemSchema).min(1),
  approved_status: ApprovedStatusSchema,
  owner: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type RuleDefinition = z.infer<typeof RuleDefinitionSchema>;

export const FieldDiffSchema = z.object({
  field: z.string().min(1),
  label: z.string().min(1),
  expected: z.string().nullable(),
  actual: z.string().nullable(),
  reason: z.string().min(1),
  severity: z.enum(['critical', 'warning', 'info']),
});
export type FieldDiff = z.infer<typeof FieldDiffSchema>;

export const RuleCitationSchema = z.object({
  rule_id: z.string().min(1),
  rule_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  source_type: RuleSourceTypeSchema,
  source_url: z.string().url(),
  source_reference: z.string().min(1),
  published_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  retrieved_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  applicability: z.string().min(1),
  approved_status: ApprovedStatusSchema,
});
export type RuleCitation = z.infer<typeof RuleCitationSchema>;

export const CaseVerificationResultSchema = z.object({
  result_id: z.string().min(1),
  case_id: z.string().min(1),
  target_label: z.string().min(1),
  rule_id: z.string().min(1),
  rule_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  status: CaseOutcomeStatusSchema,
  expected_summary: z.string().min(1),
  actual_summary: z.string().min(1),
  reason: z.string().min(1),
  diffs: z.array(FieldDiffSchema),
  citation: RuleCitationSchema,
  data_as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  unverified_scope: z.array(z.string()),
  suggested_fix_case_id: z.string().nullable(),
  is_synthetic: z.boolean(),
});
export type CaseVerificationResult = z.infer<typeof CaseVerificationResultSchema>;

export const IntegrityCheckSummarySchema = z.object({
  planned_count: z.number().int().min(0),
  executed_count: z.number().int().min(0),
  missing_result_ids: z.array(z.string()),
  duplicate_result_ids: z.array(z.string()),
  stale_commit_detected: z.boolean(),
  rule_version_mismatch: z.boolean(),
  timed_out: z.boolean(),
  interrupted: z.boolean(),
  applicability_undetermined: z.boolean(),
});
export type IntegrityCheckSummary = z.infer<typeof IntegrityCheckSummarySchema>;

export const ResultCountsSchema = z.object({
  pass: z.number().int().min(0),
  fail: z.number().int().min(0),
  review: z.number().int().min(0),
  error: z.number().int().min(0),
  not_applicable: z.number().int().min(0),
});
export type ResultCounts = z.infer<typeof ResultCountsSchema>;

export const ComparisonSummarySchema = z.object({
  baseline_case_id: z.string().min(1),
  candidate_case_id: z.string().min(1),
  baseline_status: CaseOutcomeStatusSchema,
  candidate_status: CaseOutcomeStatusSchema,
  status_changed: z.boolean(),
  changed_fields: z.array(
    z.object({
      field: z.string(),
      label: z.string(),
      baseline_actual: z.string().nullable(),
      candidate_actual: z.string().nullable(),
      expected: z.string().nullable(),
      resolved: z.boolean(),
    }),
  ),
  summary: z.string().min(1),
});
export type ComparisonSummary = z.infer<typeof ComparisonSummarySchema>;

export const VerificationRunReportSchema = z.object({
  run_id: z.string().min(1),
  engine_version: z.string().min(1),
  rule_set_version: z.string().min(1),
  target_commit_sha: z.string().min(1),
  expected_commit_sha: z.string().min(1),
  data_mode: DataModeSchema,
  data_as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  executed_at: z.string().min(1),
  duration_ms: z.number().min(0),
  overall_status: VerificationStatusSchema,
  exit_code: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  counts: ResultCountsSchema,
  integrity: IntegrityCheckSummarySchema,
  results: z.array(CaseVerificationResultSchema),
  unverified_scope: z.array(z.string()),
  comparison: ComparisonSummarySchema.nullable(),
  available_cases: z.array(
    z.object({
      case_id: z.string(),
      label: z.string(),
      profile: RuleProfileSchema,
      description: z.string(),
      is_fix_example: z.boolean(),
    }),
  ),
  llm_calls: z.literal(0),
});
export type VerificationRunReport = z.infer<typeof VerificationRunReportSchema>;

/**
 * 検査対象ケースの許可リスト（INV-01合成デモ + JP-ISSUER検証デモ）
 */
export const ALLOWED_CASE_IDS = [
  'inv01-gecs-with-geps-fail',
  'inv01-gecs-fixed-pass',
  'inv01-geps-with-gecs-fail',
  'inv01-geps-fixed-pass',
  'inv01-destination-unspecified-review',
  'inv01-private-company-na',
  'inv01-missing-result-error',
  'inv01-gecs-missing-project-ref-fail',
  'inv02-rounding-line-vs-rate-fail',
  'inv02-rounding-rate-fixed-pass',
  'inv03-pint120-missing-rate-fail',
  'inv03-pint120-fixed-pass',
  'inv03-pint113-missing-rate-review',
  'inv04-temp1pct-return-wrong-rate-fail',
  'inv04-temp1pct-return-fixed-pass',
  'issuer-future-expiration-review',
  'issuer-future-expire-confirmed-fail',
  'issuer-future-expire-fixed-pass',
  'issuer-future-reg-review',
  'issuer-future-reg-strict-fail',
  'issuer-future-reg-warn-pass',
  'issuer-reregistration-gap-pass',
] as const;

export const AllowedCaseIdSchema = z.enum(ALLOWED_CASE_IDS);
export type AllowedCaseId = z.infer<typeof AllowedCaseIdSchema>;

export const ALLOWED_RULE_IDS = [
  'JP-INV-01-GEPS',
  'JP-INV-01-GECS',
  'JP-INV-01-PINT',
  'JP-INV-02-ROUNDING',
  'JP-INV-03-PINT-120',
  'JP-INV-04-TEMP-1PCT',
  'JP-INV-05-T-NUMBER',
  'JP-ISSUER-01-BOUNDARY',
  'JP-ISSUER-02-REREGISTRATION',
  'JP-ISSUER-03-FUTURE-EXPIRE',
  'JP-ISSUER-04-NOTFOUND-UNAVAILABLE',
  'JP-ISSUER-05-CROSS-TOOL',
  'JP-ISSUER-06-PRIVACY',
  'JP-ISSUER-07-FUTURE-REG',
] as const;

export const AllowedRuleIdSchema = z.enum(ALLOWED_RULE_IDS);
export type AllowedRuleId = z.infer<typeof AllowedRuleIdSchema>;

// MCP Tool Input Schemas（任意のコマンド・ファイルパス・URL・期待値は一切受け付けない）
export const VerifyCaseInputSchema = z
  .object({
    case_id: AllowedCaseIdSchema.describe(
      '検証対象の許可済み合成ケースID。任意のファイルパスやコマンドは指定できません。',
    ),
    compare_with_case_id: AllowedCaseIdSchema.optional().describe(
      '比較対象の許可済みケースID（例: 修正例との差分表示）。',
    ),
  })
  .strict();
export type VerifyCaseInput = z.infer<typeof VerifyCaseInputSchema>;

export const ListRulesInputSchema = z
  .object({
    profile: z
      .enum(['all', 'jp-invoice', 'jp-issuer'])
      .optional()
      .default('all')
      .describe('絞り込む検証プロファイル'),
  })
  .strict();
export type ListRulesInput = z.infer<typeof ListRulesInputSchema>;

export const GetEvidenceInputSchema = z
  .object({
    rule_id: AllowedRuleIdSchema.describe('根拠を取得する検証規則ID'),
  })
  .strict();
export type GetEvidenceInput = z.infer<typeof GetEvidenceInputSchema>;

export const CompareResultsInputSchema = z
  .object({
    baseline_case_id: AllowedCaseIdSchema.describe('比較元（修正前）の許可済みケースID'),
    candidate_case_id: AllowedCaseIdSchema.describe('比較先（修正後）の許可済みケースID'),
  })
  .strict();
export type CompareResultsInput = z.infer<typeof CompareResultsInputSchema>;

export const VerifyXmlInputSchema = z
  .object({
    xml: z
      .string()
      .min(1)
      .max(1024 * 1024)
      .describe(
        '検証対象の JP PINT UBL 2.1 Invoice XML 文字列（最大 1 MiB。ファイルパス・URL は不可。XXE DOCTYPE/ENTITY 宣言は ERROR 拒否）。',
      ),
    buyer_designated_destination: z
      .enum(['GEPS', 'GECS', 'PRIVATE_COMPANY', 'UNSPECIFIED'])
      .optional()
      .default('UNSPECIFIED')
      .describe(
        '発注者指定の提出経路（独立入力。XML 内の IBT-010 から推定しません。未指定時は REVIEW）。',
      ),
    expected_id: z
      .string()
      .max(128)
      .optional()
      .describe('GEPS の履行番号または GECS の請求書ID（任意）。'),
    spec_version: z
      .enum(['1.1.3', '1.2.0'])
      .optional()
      .describe('JP PINT 仕様バージョンの明示指定（任意）。'),
    rounding_mode: z
      .enum(['round_half_up', 'floor', 'ceil', 'unspecified'])
      .optional()
      .describe('端数処理設定（TaxSubtotal 検証用、任意）。'),
    data_as_of: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('データ基準日 YYYY-MM-DD（省略時は XML の IssueDate または既定値）。'),
    issuer_entity_type: z
      .enum(['corporation', 'individual_or_association', 'unspecified'])
      .optional()
      .describe(
        '売り手の事業者種別（独立入力。XML 内の T番号からは推定しません。corporation 指定時のみ Mod-9 不一致を FAIL とし、未指定時は個人事業者等の誤排除防止のため REVIEW とします）。',
      ),
    check_t_number: z
      .boolean()
      .optional()
      .describe(
        '売り手登録番号（IBT-031 / JP-INV-05-T-NUMBER）検証の明示 ON/OFF（省略時は XML 内に売り手 PartyTaxScheme/CompanyID が存在する場合、または issuer_entity_type 指定時に自動検証。true 指定時は IBT-031 欠落も REVIEW 検出）。',
      ),
    schematron: z
      .boolean()
      .optional()
      .describe(
        'true 指定時、OpenPeppol JP PINT（1.1.3 / 1.2.0）Schematron 整合性規則（aligned-ibr-* / ibr-co-* 金額バランス等）を追加検証します（完全な請求書 XML 向け）。',
      ),
  })
  .strict();
export type VerifyXmlInput = z.infer<typeof VerifyXmlInputSchema>;
