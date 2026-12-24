import type { AllowedCaseId, RuleProfile } from '../schemas/index.js';
import type {
  InvoiceRoundingInput,
  InvoiceTaxLineInput,
  InvoiceVerificationInput,
  TemporaryTaxRateInput,
} from '../adapters/jp-invoice.js';
import type { IssuerHistoryInput } from '../adapters/jp-issuer.js';

export type SyntheticCaseDefinition =
  | {
      case_id: AllowedCaseId;
      label: string;
      profile: RuleProfile;
      description: string;
      is_fix_example: boolean;
      suggested_fix_case_id: AllowedCaseId | null;
      kind: 'invoice_destination';
      data_as_of: string;
      input: InvoiceVerificationInput;
      simulate_missing_result?: boolean;
    }
  | {
      case_id: AllowedCaseId;
      label: string;
      profile: RuleProfile;
      description: string;
      is_fix_example: boolean;
      suggested_fix_case_id: AllowedCaseId | null;
      kind: 'invoice_rounding';
      data_as_of: string;
      input: InvoiceRoundingInput;
      simulate_missing_result?: boolean;
    }
  | {
      case_id: AllowedCaseId;
      label: string;
      profile: RuleProfile;
      description: string;
      is_fix_example: boolean;
      suggested_fix_case_id: AllowedCaseId | null;
      kind: 'invoice_pint_line';
      data_as_of: string;
      input: InvoiceTaxLineInput;
    }
  | {
      case_id: AllowedCaseId;
      label: string;
      profile: RuleProfile;
      description: string;
      is_fix_example: boolean;
      suggested_fix_case_id: AllowedCaseId | null;
      kind: 'invoice_temp_1pct';
      data_as_of: string;
      input: TemporaryTaxRateInput;
    }
  | {
      case_id: AllowedCaseId;
      label: string;
      profile: RuleProfile;
      description: string;
      is_fix_example: boolean;
      suggested_fix_case_id: AllowedCaseId | null;
      kind: 'issuer_history';
      data_as_of: string;
      input: IssuerHistoryInput;
      rule_selector: 'future_expire' | 'reregistration' | 'future_registration';
    };

export const DEMO_DATA_AS_OF = '2026-12-24';

export const SYNTHETIC_CASES: ReadonlyArray<SyntheticCaseDefinition> = Object.freeze([
  {
    case_id: 'inv01-gecs-with-geps-fail',
    label: 'GECS指定にGEPS出力（不具合再現）',
    profile: 'jp-invoice',
    description:
      '国土交通省電子契約システム（GECS）向け請求書に、政府電子調達システム（GEPS）の設定値 "GEPS" を誤って流用した合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv01-gecs-fixed-pass',
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-gecs-with-geps-fail',
      label: '合成請求書 #SYN-GECS-001（GECS指定 / GEPS誤出力）',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: '123456789',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-gecs-fixed-pass',
    label: 'GECS指定・修正済み（合格例）',
    profile: 'jp-invoice',
    description:
      'IBT-010 を半角大文字 "GECS" に修正し、IBT-011 にGECS発行の請求書ID "123456789" を設定した合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-gecs-fixed-pass',
      label: '合成請求書 #SYN-GECS-001（修正済み）',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-geps-with-gecs-fail',
    label: 'GEPS指定にGECS出力（逆流用不具合）',
    profile: 'jp-invoice',
    description:
      '政府電子調達システム（GEPS）指定案件に対し、GECSの設定値を出力してしまった合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv01-geps-fixed-pass',
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-geps-with-gecs-fail',
      label: '合成請求書 #SYN-GEPS-001（GEPS指定 / GECS誤出力）',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '2026-00012345',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-geps-fixed-pass',
    label: 'GEPS指定・修正済み（合格例）',
    profile: 'jp-invoice',
    description:
      'IBT-010 に "GEPS"、IBT-011 に履行番号 "2026-00012345" を正しく設定した合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-geps-fixed-pass',
      label: '合成請求書 #SYN-GEPS-001（修正済み）',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: '2026-00012345',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-gecs-missing-project-ref-fail',
    label: 'GECS指定で請求書ID欠落（不具合）',
    profile: 'jp-invoice',
    description: 'IBT-010は "GECS" だが、IBT-011（請求書ID）が空欄になっている合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv01-gecs-fixed-pass',
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-gecs-missing-project-ref-fail',
      label: '合成請求書 #SYN-GECS-002（請求書ID欠落）',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: null,
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-destination-unspecified-review',
    label: '送信先未指定（REVIEW再現）',
    profile: 'jp-invoice',
    description:
      '発注者指定の提出経路が未確定のケース。出力値 "GEPS" から期待値を推定せず判定を保留（REVIEW）します。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv01-geps-fixed-pass',
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-destination-unspecified-review',
      label: '合成請求書 #SYN-UNK-001（発注者指定未入力）',
      buyer_designated_destination: 'UNSPECIFIED',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: '2026-00012345',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-private-company-na',
    label: '一般企業向け（政府ルール対象外）',
    profile: 'jp-invoice',
    description:
      '民間企業間のデジタルインボイス。GEPS/GECS固有値を強制せず、対象外（NOT_APPLICABLE / 全体REVIEW）として扱います。',
    is_fix_example: false,
    suggested_fix_case_id: null,
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv01-private-company-na',
      label: '合成請求書 #SYN-PRV-001（一般企業向け）',
      buyer_designated_destination: 'PRIVATE_COMPANY',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: null,
        ibt_011_project_reference: null,
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv01-missing-result-error',
    label: '必須検証結果の欠落（ERROR再現）',
    profile: 'jp-invoice',
    description:
      '必須の検証結果が欠落した状態を再現。絶対に PASS を返さず ERROR（終了コード3）になります。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv01-gecs-fixed-pass',
    kind: 'invoice_destination',
    data_as_of: DEMO_DATA_AS_OF,
    simulate_missing_result: true,
    input: {
      case_id: 'inv01-missing-result-error',
      label: '合成請求書 #SYN-ERR-001（必須結果欠落）',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
      },
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv02-rounding-line-vs-rate-fail',
    label: '端数処理：明細別四捨五入（不具合）',
    profile: 'jp-invoice',
    description:
      '税抜10% 104円×2行（合計208円）。四捨五入設定では21円であるべきところ、明細別端数処理で20円になった合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv02-rounding-rate-fixed-pass',
    kind: 'invoice_rounding',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv02-rounding-line-vs-rate-fail',
      label: '合成請求書 #SYN-TAX-001（104円×2行 / 明細別計算）',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv02-rounding-rate-fixed-pass',
    label: '端数処理：税率別1回四捨五入（合格例）',
    profile: 'jp-invoice',
    description:
      '税抜10% 104円×2行（合計208円）に対して税率別合計で1回四捨五入し、21円を算出した合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'invoice_rounding',
    data_as_of: DEMO_DATA_AS_OF,
    input: {
      case_id: 'inv02-rounding-rate-fixed-pass',
      label: '合成請求書 #SYN-TAX-001（修正済み）',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 21,
      data_as_of: DEMO_DATA_AS_OF,
    },
  },
  {
    case_id: 'inv03-pint120-missing-rate-fail',
    label: 'JP PINT 1.2.0 課税明細の税率欠落（不具合・FAIL）',
    profile: 'jp-invoice',
    description:
      'JP PINT 1.2.0（必須適用2027-03-08予定）の明細検査 ALIGNED-IBRP-050-JP により、課税区分 "S" で税率欠落（null）を検出する合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv03-pint120-fixed-pass',
    kind: 'invoice_pint_line',
    data_as_of: '2026-12-24',
    input: {
      case_id: 'inv03-pint120-missing-rate-fail',
      label: '合成請求書 #SYN-PINT120-001（課税明細の税率欠落）',
      spec_version: '1.2.0',
      tax_category_code: 'S',
      tax_rate_percent: null,
      data_as_of: '2026-12-24',
    },
  },
  {
    case_id: 'inv03-pint120-fixed-pass',
    label: 'JP PINT 1.2.0 課税明細・税率明示済（修正例・PASS）',
    profile: 'jp-invoice',
    description:
      '課税区分 "S" に標準税率 10% を明示した JP PINT 1.2.0 の合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'invoice_pint_line',
    data_as_of: '2026-12-24',
    input: {
      case_id: 'inv03-pint120-fixed-pass',
      label: '合成請求書 #SYN-PINT120-001（修正済み）',
      spec_version: '1.2.0',
      tax_category_code: 'S',
      tax_rate_percent: 10,
      data_as_of: '2026-12-24',
    },
  },
  {
    case_id: 'inv03-pint113-missing-rate-review',
    label: 'JP PINT 1.1.3 規則050不発・併走保留（REVIEW）',
    profile: 'jp-invoice',
    description:
      '旧版 1.1.3 では ALIGNED-IBRP-050-JP が対象不一致で機能しないため、課税明細の税率欠落を合格とせず REVIEW で併走確認を促す合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv03-pint120-fixed-pass',
    kind: 'invoice_pint_line',
    data_as_of: '2026-12-24',
    input: {
      case_id: 'inv03-pint113-missing-rate-review',
      label: '合成請求書 #SYN-PINT113-001（1.1.3 規則050不発）',
      spec_version: '1.1.3',
      tax_category_code: 'S',
      tax_rate_percent: null,
      data_as_of: '2026-12-24',
    },
  },
  {
    case_id: 'inv04-temp1pct-return-wrong-rate-fail',
    label: '臨時1%税率：返品に返品日税率1%を誤適用（不具合・FAIL）',
    profile: 'jp-invoice',
    description:
      '2027-03-31（8%）販売分の 2027-04-10 返品に対し、原取引日ではなく返品日基準で臨時1%を誤適用した合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'inv04-temp1pct-return-fixed-pass',
    kind: 'invoice_temp_1pct',
    data_as_of: '2027-04-10',
    input: {
      case_id: 'inv04-temp1pct-return-wrong-rate-fail',
      label: '合成返品 #SYN-RET-001（原取引日2027-03-31 / 1%誤適用）',
      transaction_type: 'return',
      transaction_date: '2027-04-10',
      original_sale_date: '2027-03-31',
      is_eligible_food_beverage: true,
      transitional_policy_confirmed: true,
      observed_tax_rate_percent: 1,
    },
  },
  {
    case_id: 'inv04-temp1pct-return-fixed-pass',
    label: '臨時1%税率：返品に原取引日税率8%を適用（修正例・PASS）',
    profile: 'jp-invoice',
    description:
      '2027-03-31 販売分の返品に対して、原取引日基準の 8% を適用した合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'invoice_temp_1pct',
    data_as_of: '2027-04-10',
    input: {
      case_id: 'inv04-temp1pct-return-fixed-pass',
      label: '合成返品 #SYN-RET-001（修正済み・8%適用）',
      transaction_type: 'return',
      transaction_date: '2027-04-10',
      original_sale_date: '2027-03-31',
      is_eligible_food_beverage: true,
      transitional_policy_confirmed: true,
      observed_tax_rate_percent: 8,
    },
  },
  {
    case_id: 'issuer-future-expiration-review',
    label: '将来失効予定日の整合（REVIEW・未確認仮説）',
    profile: 'jp-issuer',
    description:
      'data_as_of（2026-10-01）より将来の失効予定日（2026-12-31）を含む合成履歴。status="expired" と was_registered=true の矛盾を再現するが、国税庁全件CSV収録有無は未確認のため REVIEW。',
    is_fix_example: false,
    suggested_fix_case_id: null,
    kind: 'issuer_history',
    data_as_of: '2026-10-01',
    rule_selector: 'future_expire',
    input: {
      registration_number: 'T9990000000001',
      reference_date: '2026-10-01',
      data_as_of: '2026-10-01',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          update_date: '2026-09-15',
          cancel_date: null,
          expire_date: '2026-12-31',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000001',
        status: 'expired',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: '2026-12-31',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: '2026-12-31',
          },
        ],
        corporate_name: '合成検証株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: true,
        data_as_of: '2026-10-01',
      },
    },
  },
  {
    case_id: 'issuer-future-expire-confirmed-fail',
    label: '将来失効予定日の矛盾（確定実不具合再現・FAIL）',
    profile: 'jp-issuer',
    description:
      '国税庁2026-11-30全件CSVで実在確認（j_all 32件 / h_all_001 998件）された将来失効予定日（2027-04-01）に対する mcp-houjin-bangou fd5775f7 の挙動（status="expired" と was_registered=true の矛盾）を再現した合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'issuer-future-expire-fixed-pass',
    kind: 'issuer_history',
    data_as_of: '2026-11-30',
    rule_selector: 'future_expire',
    input: {
      registration_number: 'T9990000000003',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          update_date: '2026-06-22',
          cancel_date: null,
          expire_date: '2027-04-01',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000003',
        status: 'expired',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: '2027-04-01',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: '2027-04-01',
          },
        ],
        corporate_name: '合成将来失効株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
      },
    },
  },
  {
    case_id: 'issuer-future-expire-fixed-pass',
    label: '将来失効予定日の矛盾（修正例・PASS）',
    profile: 'jp-issuer',
    description:
      'data_as_of（2026-11-30）より将来の失効予定日（2027-04-01）について status="registered" を返し、was_registered_on_reference_date=true と整合させた合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'issuer_history',
    data_as_of: '2026-11-30',
    rule_selector: 'future_expire',
    input: {
      registration_number: 'T9990000000003',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          update_date: '2026-06-22',
          cancel_date: null,
          expire_date: '2027-04-01',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000003',
        status: 'registered',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: '2027-04-01',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: '2027-04-01',
          },
        ],
        corporate_name: '合成将来失効株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
      },
    },
  },
  {
    case_id: 'issuer-future-reg-review',
    label: '将来登録予定日の整合（契約方針未定・REVIEW）',
    profile: 'jp-issuer',
    description:
      '国税庁2026-11-30全件CSVで実在確認（計309件）された将来登録予定日（2027-04-01）の合成例。契約方針（strict_as_of / warn_compatible）が未確定のため REVIEW で隔離。',
    is_fix_example: false,
    suggested_fix_case_id: 'issuer-future-reg-warn-pass',
    kind: 'issuer_history',
    data_as_of: '2026-11-30',
    rule_selector: 'future_registration',
    input: {
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'undecided',
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2027-04-01',
          update_date: '2026-11-20',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000004',
        status: 'registered',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2027-04-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          {
            registration_date: '2027-04-01',
            cancellation_date: null,
            expiration_date: null,
          },
        ],
        corporate_name: '合成将来登録株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: false,
        data_as_of: '2026-11-30',
      },
    },
  },
  {
    case_id: 'issuer-future-reg-strict-fail',
    label: '将来登録予定日：strict_as_of 違反（FAIL）',
    profile: 'jp-issuer',
    description:
      'strict_as_of 方針のもとで、data_as_of（2026-11-30）より将来の登録予定日（2027-04-01）に status="registered" を返却している合成例。',
    is_fix_example: false,
    suggested_fix_case_id: 'issuer-future-reg-warn-pass',
    kind: 'issuer_history',
    data_as_of: '2026-11-30',
    rule_selector: 'future_registration',
    input: {
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'strict_as_of',
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2027-04-01',
          update_date: '2026-11-20',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000004',
        status: 'registered',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2027-04-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          {
            registration_date: '2027-04-01',
            cancellation_date: null,
            expiration_date: null,
          },
        ],
        corporate_name: '合成将来登録株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: false,
        data_as_of: '2026-11-30',
      },
    },
  },
  {
    case_id: 'issuer-future-reg-warn-pass',
    label: '将来登録予定日：warn_compatible 警告付与（PASS）',
    profile: 'jp-issuer',
    description:
      'warn_compatible 方針で warnings に FUTURE_REGISTRATION_DATE を付与した合成修正例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'issuer_history',
    data_as_of: '2026-11-30',
    rule_selector: 'future_registration',
    input: {
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'warn_compatible',
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2027-04-01',
          update_date: '2026-11-20',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000004',
        status: 'registered',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2027-04-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          {
            registration_date: '2027-04-01',
            cancellation_date: null,
            expiration_date: null,
          },
        ],
        corporate_name: '合成将来登録株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: false,
        data_as_of: '2026-11-30',
        warnings: ['FUTURE_REGISTRATION_DATE'],
        summary_text: '2027-04-01 登録予定（データ基準日 2026-11-30 時点では未効力発生）',
      },
    },
  },
  {
    case_id: 'issuer-reregistration-gap-pass',
    label: '再登録・空白期間の非遡及（合格例）',
    profile: 'jp-issuer',
    description:
      '取消後に再登録された合成履歴で、空白期間（2028-12-31）を false として正しく判定する例。',
    is_fix_example: true,
    suggested_fix_case_id: null,
    kind: 'issuer_history',
    data_as_of: '2029-01-31',
    rule_selector: 'reregistration',
    input: {
      registration_number: 'T9990000000002',
      reference_date: '2028-12-31',
      data_as_of: '2029-01-31',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '04',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: '2027-01-01',
          expire_date: null,
          latest: '0',
        },
        {
          sequence_number: 2,
          process: '01',
          kind: '2',
          registration_date: '2029-01-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        registration_number: 'T9990000000002',
        status: 'registered',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2029-01-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2027-01-01',
            expiration_date: null,
          },
          {
            registration_date: '2029-01-01',
            cancellation_date: null,
            expiration_date: null,
          },
        ],
        corporate_name: '合成再登録株式会社',
        location: '鹿児島県霧島市',
        was_registered_on_reference_date: false,
        data_as_of: '2029-01-31',
      },
    },
  },
]);

const CASES_BY_ID = new Map<AllowedCaseId, SyntheticCaseDefinition>(
  SYNTHETIC_CASES.map((c) => [c.case_id, c]),
);

export function getSyntheticCase(caseId: AllowedCaseId): SyntheticCaseDefinition {
  const found = CASES_BY_ID.get(caseId);
  if (!found) {
    throw new Error(`Unknown case_id: ${caseId}`);
  }
  return found;
}

export function listAvailableCasesSummary() {
  return SYNTHETIC_CASES.map((c) => ({
    case_id: c.case_id,
    label: c.label,
    profile: c.profile,
    description: c.description,
    is_fix_example: c.is_fix_example,
  }));
}
