import { createHash } from 'node:crypto';
import type { RuleDefinition, RuleProfile, RuleCitation } from '../schemas/index.js';
import { RuleDefinitionSchema } from '../schemas/index.js';

export const RULE_SET_VERSION = '1.4.0';
export const ENGINE_VERSION = '0.6.0';
export const RETRIEVED_AT_DATE = '2026-12-24';

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    '{' +
    keys
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',') +
    '}'
  );
}

export function computeRuleSha256(ruleWithoutHash: Omit<RuleDefinition, 'sha256'>): string {
  return createHash('sha256').update(stableStringify(ruleWithoutHash), 'utf8').digest('hex');
}

function freezeRule(rule: Omit<RuleDefinition, 'sha256'>): RuleDefinition {
  const withHash: RuleDefinition = {
    ...rule,
    sha256: computeRuleSha256(rule),
  };
  const parsed = RuleDefinitionSchema.parse(withHash);
  return Object.freeze(parsed);
}

const RAW_RULES: ReadonlyArray<Omit<RuleDefinition, 'sha256'>> = [
  {
    rule_id: 'JP-INV-01-PINT',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: 'JP PINT IBT-010 / IBT-011 出現制約',
    summary:
      'JP PINT 1.1.3 における IBT-010（Buyer reference）および IBT-011（Project reference）はそれぞれ任意（0..1）。出現数のみで送信先整合を断定しない。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/semantic-model/',
    source_reference: 'OpenPeppol JP PINT 1.1.3 Semantic Model — IBT-010 / IBT-011 (0..1)',
    published_at: '2025-11-01',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: 'JP PINT準拠のデジタルインボイス（送信先固有条件の前提となる構造規約）',
    exceptions: ['一般企業間取引では発注者が特別に指定しない限り空欄を許容する'],
    expected_behavior: 'IBT-010およびIBT-011は0回または1回のみ出現し、重複しないこと。',
    evidence: [
      {
        id: 'EV-PINT-113-SEMANTIC',
        title: 'OpenPeppol JP PINT 1.1.3 Semantic Model',
        source_url: 'https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/semantic-model/',
        source_reference: 'IBT-010 Buyer reference / IBT-011 Project reference',
        excerpt_summary: '両要素ともカーディナリティ 0..1。送信先ごとの固定値指定は各調達システムの仕様で定義される。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
      {
        id: 'EV-DIGITAL-AGENCY-PINT',
        title: 'デジタル庁 デジタルインボイス（JP PINT）更新情報',
        source_url: 'https://www.digital.go.jp/policies/electronic_invoice',
        source_reference: 'JP PINT 1.1.3 / 1.2.0 公表情報（2026-12-14 1.2.0公表、必須適用2027-03-08予定）',
        excerpt_summary: '1.2.0の公表日だけでは既存1.1.3合格基準を自動切替せず、適用版を明示管理する。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-01-GEPS',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: '政府電子調達システム（GEPS）向け送信先識別検証',
    summary:
      '発注者指定の提出経路が GEPS の場合、IBT-010 は半角大文字 "GEPS"、IBT-011 には検査結果通知メール等に記載された「履行番号」を設定する。',
    jurisdiction: 'JP',
    source_type: 'recipient_condition',
    source_url:
      'https://www.p-portal.go.jp/pps-web-biz/geps-common/resources/app/pdf/digital_invoice_manual.pdf',
    source_reference: 'GEPS デジタルインボイス関連 事業者用マニュアル 第1.11版（2026-11-26）2-1-2（p.8）',
    published_at: '2026-11-26',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: '発注者（請求先）が独立した入力として提出経路に GEPS を指定したデジタルインボイス',
    exceptions: [
      '一般企業向け取引には適用しない',
      'GECS指定案件には適用しない',
      '送信製品側が自動補完する場合、送信前中間データではなく送信ペイロード相当値を検査する',
    ],
    expected_behavior:
      'IBT-010 === "GEPS"（半角大文字完全一致）かつ IBT-011 === 発注側通知の履行番号（非空・請求書IDとの混同禁止）。',
    evidence: [
      {
        id: 'EV-GEPS-MANUAL-111',
        title: 'GEPS デジタルインボイス関連 事業者用マニュアル 第1.11版',
        source_url:
          'https://www.p-portal.go.jp/pps-web-biz/geps-common/resources/app/pdf/digital_invoice_manual.pdf#page=8',
        source_reference: '2-1-2 適格請求書（紙面8ページ）',
        excerpt_summary:
          '買い手参照（IBT-010）に半角大文字 "GEPS"、プロジェクト参照（IBT-011）に検査結果通知等の「履行番号」を指定。',
        retrieved_at: RETRIEVED_AT_DATE,
        verification_note: '実システムへの送信・受領は未検証（送信前フィールド値のみ比較）。',
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-01-GECS',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: '国土交通省電子契約システム（GECS）向け送信先識別検証',
    summary:
      '発注者指定の提出経路が GECS の場合、IBT-010 は半角大文字 "GECS"、IBT-011 にはGECSで発行された「請求書ID」を設定する。',
    jurisdiction: 'JP',
    source_type: 'recipient_condition',
    source_url: 'https://www.gecs.mlit.go.jp/b_kensaseikyu.pdf',
    source_reference: '国土交通省 電子契約システム（工事・業務）操作マニュアル 検査・請求業務編（2026-01）第3.3節 / p.53',
    published_at: '2026-01-01',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: '発注者（請求先）が独立した入力として提出経路に GECS を指定したデジタルインボイス',
    exceptions: [
      '一般企業向け取引には適用しない',
      'GEPS指定案件には適用しない',
    ],
    expected_behavior:
      'IBT-010 === "GECS"（半角大文字完全一致）かつ IBT-011 === GECS発行の請求書ID（非空・履行番号との混同禁止）。',
    evidence: [
      {
        id: 'EV-GECS-MANUAL-2026',
        title: '国土交通省 電子契約システム（工事・業務）操作マニュアル 検査・請求業務編',
        source_url: 'https://www.gecs.mlit.go.jp/b_kensaseikyu.pdf#page=54',
        source_reference: '第3.3節（紙面53ページ / PDF 54ページ）',
        excerpt_summary:
          'IBT-010に半角大文字 "GECS"、IBT-011に請求書ID発行通知メールの「請求書ID」を入力する。未入力時は到達せずエラーメールも送信できない旨の説明あり。',
        retrieved_at: RETRIEVED_AT_DATE,
        verification_note: '誤った文字列（例: GEPS）を入れた場合の実際の配送・受付エラー応答は未検証。',
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-02-ROUNDING',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: '適格請求書 税率別1回の端数処理整合（参考規則）',
    summary:
      '同一請求書・単一税率の消費税計算では、明細行ごとではなく税率ごとの対価合計に対して1回のみ端数処理を行う（任意方式は法令上選択可だが製品設定と一致させること）。',
    jurisdiction: 'JP',
    source_type: 'statute',
    source_url: 'https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/qa/01-01.pdf',
    source_reference: '消費税法施行令第70条の10 / 国税庁インボイスQ&A 問57（p.107）',
    published_at: '2023-10-01',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: '適格請求書で税率別消費税額を算出する処理（会社設定で四捨五入・切捨て・切上げを明示）',
    exceptions: ['切上げ・切捨て・四捨五入の選択自体は事業者裁量であり、設定未指定時はREVIEWとする'],
    expected_behavior:
      '同一税率の明細を分割しても、税率別合計に対する1回端数処理結果と一致すること（例: 税抜10% 104円×2行=208円 → 四捨五入設定で21円）。',
    evidence: [
      {
        id: 'EV-NTA-QA-57',
        title: '国税庁 インボイスQ&A 問57',
        source_url:
          'https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/qa/01-01.pdf#page=107',
        source_reference: '問57（1つの適格請求書につき税率ごとに1回の端数処理）',
        excerpt_summary: '個々の商品ごとの消費税額の合計は認められず、税率区分ごとの合計額に1回だけ端数処理を行う。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
      {
        id: 'EV-PINT-051',
        title: 'OpenPeppol JP PINT ALIGNED-IBRP-051-JP',
        source_url: 'https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/rule/aligned-ibrp-051-jp/',
        source_reference: 'ALIGNED-IBRP-051-JP',
        excerpt_summary: '208円10%の例では規則051単独で20円・21円の両方が許容され得るため、計算設定と明細分割試験の併用が必要。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-01-BOUNDARY',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: '適格請求書発行事業者 登録日・取消日・失効日の境界判定',
    summary:
      '基準日判定では登録日当日は有効、取消日当日・失効日当日は無効とする。更新日（updateDate）は効力発生日ではないため早期切替してはならない。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/files/k-web-api-tetuduki.pdf',
    source_reference: '国税庁 Web-API機能の利用手続 参考2（p.9） / Web-API FAQ 問9（p.5）',
    published_at: '2023-10-01',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: '登録番号・基準日を指定した適格請求書発行事業者の有効期間判定',
    exceptions: ['複数登録期間がある場合は各期間を独立に判定し、いずれかが有効なら有効とする'],
    expected_behavior:
      'reference_date >= registration_date かつ (cancel_date === null || reference_date < cancel_date) かつ (expire_date === null || reference_date < expire_date)。',
    evidence: [
      {
        id: 'EV-NTA-WEBAPI-REF2',
        title: '国税庁 Web-API機能の利用手続・参考2',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/files/k-web-api-tetuduki.pdf#page=9',
        source_reference: '参考2 登録履歴サンプル（更新日と失効日の分離）',
        excerpt_summary: '登録の効力発生日は登録日、喪失日は取消日・失効日であり、公表データの更新年月日とは異なる。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-02-REREGISTRATION',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: '再登録履歴および登録空白期間の遡及防止',
    summary:
      '取消・失効後に再登録された事業者では、登録期間を複数保持して空白期間を無効（false）と判定する。最新の registered 状態を過去に遡及させてはならない。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/files/web-api_faq.pdf',
    source_reference: '国税庁 Web-API FAQ 問9（p.5） / 履歴の範囲 FAQ 0014',
    published_at: '2023-10-01',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: '同一登録番号に複数の登録年月日レコードが存在する履歴照会',
    exceptions: ['process="99"（削除）は登録期間構築から除外する'],
    expected_behavior:
      'periods は登録年月日昇順で複数保持され、空白期間の日付では was_registered_on_reference_date === false、再登録日以降は true を返す。',
    evidence: [
      {
        id: 'EV-NTA-FAQ-0014',
        title: '国税庁 公表サイトFAQ 履歴の範囲',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/faq/faq-category/300/faq0014.html',
        source_reference: 'FAQ 0014',
        excerpt_summary: '過去の登録・取消・再登録の履歴に基づき、取引日時点で有効であったかを確認する。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-03-FUTURE-EXPIRE',
    version: '1.1.0',
    profile: 'jp-issuer',
    title: '将来失効予定日における status と基準日判定の整合（国税庁全件CSV実測確認済）',
    summary:
      '国税庁2026-11-30月末全件CSV実測により、最新行（latest="1"）に data_as_of より将来の失効年月日を含む行が実在することを確認（j_all_20261130.csv: 32/7,975件、h_all_20261130_001.csv: 998/496,431件）。expireDate の有無のみで status="expired" とすると基準日時点の有効性（true）と矛盾する。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/download/zenken/',
    source_reference:
      '国税庁 月末全件データ（2026-11-30時点 CSV実測: 計1,030件の将来失効行） / mcp-houjin-bangou fd5775f7',
    published_at: '2026-12-22',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2026-12-22',
    effective_until: null,
    applicability: '全件CSVまたは合成行に将来の失効予定日・取消予定日が含まれるケース',
    exceptions: [
      '供給条件確認フラグ（nta_zenken_future_date_confirmed）が未指定/falseの入力では断定せずREVIEWを返す',
    ],
    expected_behavior:
      'data_as_of 時点の status が「失効済み/取消済み」と「同日基準で有効（true）」で矛盾しないこと。供給条件確認済み入力で矛盾がある場合はFAILを返す。',
    evidence: [
      {
        id: 'EV-NTA-ZENKEN',
        title: '国税庁 適格請求書発行事業者公表システム 全件データダウンロード',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/download/zenken/',
        source_reference: '前月末日時点スナップショット（2026-11-30）',
        excerpt_summary: '全件データは前月末日時点の状態をまとめたファイルとして翌月初に公表される。',
        retrieved_at: RETRIEVED_AT_DATE,
        verification_note:
          '2026-11-30全件CSV実測（個別事業者情報・登録番号は非保持）: j_all_20261130.csv（7,975行中 latest="1" かつ expireDate > 2026-11-30 が 32件、registrationDate > 2026-11-30 が 5件、cancelDate > 2026-11-30 が 0件）、h_all_20261130_001.csv（496,431行中 latest="1" かつ expireDate > 2026-11-30 が 998件、registrationDate > 2026-11-30 が 304件、cancelDate > 2026-11-30 が 0件）。例: 2026-12-01, 2027-01-01, 2027-04-01。',
      },
      {
        id: 'EV-MHB-FD5775F7',
        title: 'mcp-houjin-bangou src/repository/invoice-repository.ts (fd5775f7)',
        source_url:
          'https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/blob/fd5775f77b81e796ca03457aa634472670284bd3/src/repository/invoice-repository.ts',
        source_reference: 'status 判定ロジック（hasCancel / hasExpire に data_as_of 比較なし）',
        excerpt_summary:
          'status は最新行の cancelDate/expireDate 有無のみで決定される一方、was_registered_on_reference_date は基準日比較を行う。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-04-NOTFOUND-UNAVAILABLE',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: 'not_found / DATA_UNAVAILABLE / INVALID_INPUT / 基準日超過の厳密区別',
    summary:
      '該当なし（not_found）は「未登録」と断定せずデータ時点の未掲載として返す。DB未利用は DATA_UNAVAILABLE、不正入力は INVALID_INPUT として区別し、基準日超過時は注意書きを必須化する。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/download/zenken/',
    source_reference: '国税庁 全件データ更新方式 / mcp-houjin-bangou interface v1.9',
    published_at: '2026-12-22',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: 'lookup_invoice_issuer および verify_counterparty のエラー・不在・時点超過ハンドリング',
    exceptions: ['process="99"（削除）は not_found として正常応答する'],
    expected_behavior:
      'not_found 時は was_registered_on_reference_date=null、DATA_UNAVAILABLE 時は not_found に化けさせずエラーコード DATA_UNAVAILABLE、reference_date > data_as_of 時は反映範囲注意書きを含める。',
    evidence: [
      {
        id: 'EV-NTA-FAQ-0004',
        title: '国税庁 公表サイトFAQ 最終更新日の意味',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/faq/faq-category/100/faq0004.html',
        source_reference: 'FAQ 0004',
        excerpt_summary: 'スナップショット基準日以降の変更は未反映であるため、未掲載をもって未登録と断定できない。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-05-CROSS-TOOL',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: 'lookup_invoice_issuer と verify_counterparty 間の判定整合性',
    summary:
      '同一の登録番号・基準日・データスナップショットに対し、2つのMCPツールが返す status・was_registered_on_reference_date・data_as_of・periods が一致すること。',
    jurisdiction: 'JP',
    source_type: 'company_setting',
    source_url:
      'https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/blob/fd5775f77b81e796ca03457aa634472670284bd3/src/tools/verify-counterparty.ts',
    source_reference: 'mcp-houjin-bangou fd5775f7 — lookup_invoice_issuer.ts & verify-counterparty.ts',
    published_at: '2026-12-22',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2026-12-22',
    effective_until: null,
    applicability: 'verify_counterparty に登録番号を明示指定し、lookup_invoice_issuer と同一条件で照合する場合',
    exceptions: ['法人番号から派生照会（derived_from_corporate_number）した場合は明示照会と警告レベルが異なる'],
    expected_behavior:
      'status / was_registered_on_reference_date / data_as_of / periods が両ツール間で完全一致し、テキスト出力と構造化出力も矛盾しないこと。',
    evidence: [
      {
        id: 'EV-MHB-CROSS-TOOL',
        title: 'mcp-houjin-bangou 2ツール実装比較',
        source_url:
          'https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/blob/fd5775f77b81e796ca03457aa634472670284bd3/src/tools/lookup-invoice-issuer.ts',
        source_reference: 'lookup-invoice-issuer.ts / verify-counterparty.ts',
        excerpt_summary: '両ツールは同一 DbInvoiceDataProvider を経由するが、overall_status 集約時に status と was_registered_on_reference_date の扱いが異なる。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-06-PRIVACY',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: '個人事業者（kind="1"）および区分不明時の個人情報非開示',
    summary:
      '事業者区分が個人事業者（kind="1"）または不明の場合、DBに名称・所在地・国内外区分が残っていても出力では常に null とする。',
    jurisdiction: 'JP',
    source_type: 'company_setting',
    source_url:
      'https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/blob/fd5775f77b81e796ca03457aa634472670284bd3/src/repository/invoice-repository.ts',
    source_reference: 'mcp-houjin-bangou R5 厳格許可リスト（kind === "2" のみ開示）',
    published_at: '2026-12-22',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2023-10-01',
    effective_until: null,
    applicability: 'kind="1"（個人事業者）または kind が未定義・空・未知コードの全レスポンス',
    exceptions: [],
    expected_behavior: 'corporate_name === null && location === null && country === null。',
    evidence: [
      {
        id: 'EV-MHB-R5-GATE',
        title: 'mcp-houjin-bangou 個人事業者情報マスキング規約',
        source_url:
          'https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/blob/fd5775f77b81e796ca03457aa634472670284bd3/src/repository/invoice-repository.ts',
        source_reference: 'canExposeIdentity = latestRow.kind === "2"',
        excerpt_summary: '個人事業者・人格区分不明は氏名・屋号・所在地・国内外区分を一切返却しない。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-03-PINT-120',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: 'JP PINT 1.1.3 / 1.2.0 併走検証（ALIGNED-IBRP-050-JP 明細税率整合）',
    summary:
      'JP PINT 1.2.0（2026-12-14公表・2027-03-08必須適用予定）で修正された明細税率検査 ALIGNED-IBRP-050-JP について、spec_version を明示指定して 1.1.3 と 1.2.0 の発火差を併走検証する。公表日のみで既存1.1.3基準を自動切替しない。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://docs.peppol.eu/poac/jp/upcoming/pint-jp/release-notes/',
    source_reference:
      'OpenPeppol JP PINT 1.2.0 Release Notes (Changes 2, 4) / デジタル庁 2026-12-14 公表（必須適用 2027-03-08 予定）',
    published_at: '2026-12-14',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2027-03-08',
    effective_until: null,
    applicability: 'JP PINT 1.1.3 / 1.2.0 の明細税区分コードおよび税率を明示版で検証する場合',
    exceptions: [
      '対象外区分 "O" は税率なしを正常とする',
      '1.2.0公表日（2026-12-14）のみで既存1.1.3合格基準を自動切替しない',
    ],
    expected_behavior:
      '課税明細の税率欠落を 1.2.0 では FAIL（ALIGNED-IBRP-050-JP 違反）、1.1.3 では REVIEW（旧版不発・併走確認要）として区別し、対象外区分 "O" で税率なしは両版とも PASS とする。',
    evidence: [
      {
        id: 'EV-PINT-120-RN',
        title: 'OpenPeppol JP PINT 1.2.0 Release Notes',
        source_url: 'https://docs.peppol.eu/poac/jp/upcoming/pint-jp/release-notes/',
        source_reference: 'Changes 2, 4 / Example Files',
        excerpt_summary:
          '旧版1.1.3の ALIGNED-IBRP-050-JP が対象要素に一致せず機能していなかった履歴と、公式サンプル例9件が両版で合格する点を記録。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
      {
        id: 'EV-DIGITAL-AGENCY-PINT-120',
        title: 'デジタル庁 JP PINT 1.2.0 公表情報',
        source_url: 'https://www.digital.go.jp/policies/electronic_invoice',
        source_reference: '2026-12-14 公表・必須適用 2027-03-08 予定',
        excerpt_summary: '移行期間中は旧版1.1.3と新版1.2.0を明示指定して併走検証する。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-04-TEMP-1PCT',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: '対象飲食料品の臨時1%税率（AAA）および返品原取引日分離検証',
    summary:
      '令和8年法律第102号による対象飲食料品の臨時1%税率（2027-04-01〜2029-03-31）について、仕様上の税区分コード受理と取引適用税率を分離検証し、返品は原取引日を基準に判定する。経過措置等が未確認なら REVIEW を返す。',
    jurisdiction: 'JP',
    source_type: 'statute',
    source_url:
      'https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/0026011-135-03.pdf',
    source_reference:
      '令和8年法律第102号第2条第1項（2026-12-18公布） / 国税庁Q&A（2026-12改訂）問1-1〜1-6',
    published_at: '2026-12-18',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2027-04-01',
    effective_until: '2029-03-31',
    applicability: '対象飲食料品の譲渡等およびこれに係る売上げに係る対価の返還等（返品）',
    exceptions: [
      '対象飲食料品以外の取引には適用しない',
      '経過措置・引渡しの認識基準・継続適用する返品処理基準が未確認の場合は REVIEW（保留）とする',
    ],
    expected_behavior:
      '2027-04-01〜2029-03-31の新規販売は原則1%、期間外（2027-03-31以前・2029-04-01以降）およびその原取引日に基づく返品は原則8%とする。',
    evidence: [
      {
        id: 'EV-ACT-2026-102',
        title: '衆議院審議経過（令和8年法律第102号）',
        source_url: 'https://www.shugiin.go.jp/internet/itdb_gian.nsf/HTML/gian/keika/1DE342E.htm',
        source_reference: '令和8年法律第102号第2条第1項（2026-12-18公布）',
        excerpt_summary: '2027-04-01から2029-03-31まで対象飲食料品に臨時1%税率を原則適用。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
      {
        id: 'EV-NTA-TEMP-1PCT-QA',
        title: '国税庁 飲食料品に係る2年間の消費税率引下げに関するQ&A',
        source_url:
          'https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/0026011-135-03.pdf#page=10',
        source_reference: '2026年12月改訂 問1-1〜1-6（返品と例外）',
        excerpt_summary:
          '2027-03-31に8%で販売した対象商品を2027-04に返品した場合、元の販売に対応する返還は原則8%。経過措置等の未確認時は保留する。',
        retrieved_at: RETRIEVED_AT_DATE,
      },
    ],
    approved_status: 'pending_review',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-ISSUER-07-FUTURE-REG',
    version: '1.0.0',
    profile: 'jp-issuer',
    title: '将来登録予定日（registrationDate > data_as_of）におけるステータス整合',
    summary:
      '国税庁 2026-11-30 月末全件CSV実測により、最新行（latest="1"）に data_as_of より将来の登録年月日を含む新規登録予定行が計309件実在することを確認（j_all_20261130.csv: 5/7,975件、h_all_20261130_001.csv: 304/496,431件）。契約方針（strict_as_of / warn_compatible）未決定の間は REVIEW で隔離する。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/download/zenken/',
    source_reference:
      '国税庁 月末全件データ（2026-11-30時点 CSV実測: 計309件の将来登録予定行） / ADR-0005',
    published_at: '2026-12-24',
    retrieved_at: RETRIEVED_AT_DATE,
    effective_from: '2026-12-24',
    effective_until: null,
    applicability: '全登録期間の registration_date が data_as_of より将来であるレコード',
    exceptions: [
      '既存インターフェース契約（v1.9）の扱い方針（future_registration_policy）が未確定／undecided の間は断定せず REVIEW を返す',
      '既に data_as_of 以前から有効な別登録期間を持つ場合は対象外とする',
    ],
    expected_behavior:
      'policy="undecided" では REVIEW。policy="strict_as_of" では基準日前に status="registered" を返さないこと。policy="warn_compatible" では warnings に FUTURE_REGISTRATION_DATE または summary_text に「登録予定」を含めること。',
    evidence: [
      {
        id: 'EV-NTA-ZENKEN-FUTURE-REG',
        title: '国税庁 2026-11-30 月末全件CSV 将来登録日匿名集計',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/download/zenken/',
        source_reference: 'j_all_20261130.csv / h_all_20261130_001.csv（ADR-0005）',
        excerpt_summary:
          '2026-11-30 時点の2ファイル合計504,406行中、latest="1" かつ registrationDate > 2026-11-30 の行が計309件（j_all: 5件 / h_all_001: 304件）実在。',
        retrieved_at: RETRIEVED_AT_DATE,
        verification_note: '個別事業者情報・登録番号は一切非保持。残り4分割法人CSV・個人CSVの件数は未集計。',
      },
    ],
    approved_status: 'pending_review',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
  {
    rule_id: 'JP-INV-05-T-NUMBER',
    version: '1.0.0',
    profile: 'jp-invoice',
    title: '適格請求書発行事業者登録番号（IBT-031 / T番号）オフライン構文・法人Mod-9検証',
    summary:
      'JP PINT 売り手税識別子（IBT-031）の "T"+半角数字13桁構文およびマイナンバー法施行令第35条の法人番号 Mod-9 検査用数字をオフライン検証する。個人事業者・人格のない社団等の新規採番番号は Mod-9 非保証のため、独立入力 issuer_entity_type="corporation" 指定時のみ Mod-9 不一致を FAIL とし、未指定・非法人時は誤排除防止のため REVIEW を返す。',
    jurisdiction: 'JP',
    source_type: 'public_spec',
    source_url: 'https://www.invoice-kohyo.nta.go.jp/about-toroku/index.html',
    source_reference:
      '国税庁 適格請求書発行事業者公表サイト「登録番号とは」 / マイナンバー法施行令第35条 / OpenPeppol JP PINT IBT-031 (aligned-ibr-jp-01)',
    published_at: '2023-10-01',
    retrieved_at: '2026-12-27',
    effective_from: '2023-10-01',
    effective_until: null,
    applicability:
      'JP PINT 準拠デジタルインボイスの売り手税識別子（IBT-031 / AccountingSupplierParty/Party/PartyTaxScheme/CompanyID）のオフライン検証',
    exceptions: [
      '個人事業者・人格のない社団等に新規採番される13桁登録番号は法人番号 Mod-9 の成立が公的仕様で保証されないため、issuer_entity_type が "corporation" 以外の場合は Mod-9 不一致を FAIL とせず REVIEW を返す',
      '免税事業者・区分記載請求書等、登録番号記載が不要または例外となる取引は本規則の対象外とする',
      '国税庁公表データ上の実登録有無・取引日時点の有効性・商号一致はオフライン検証の未検証範囲とする',
    ],
    expected_behavior:
      'IBT-031 が半角大文字 "T" + 半角数字13桁（^T\\d{13}$、全桁0不可）を満たすこと。独立入力 issuer_entity_type="corporation" 指定時はマイナンバー法施行令第35条の法人番号 Mod-9 検査用数字（1〜9）に一致すること。未指定・非法人時の Mod-9 不一致は誤排除防止のため REVIEW とし、国税庁公表データ照合を案内すること。',
    evidence: [
      {
        id: 'EV-NTA-INVOICE-T-NUMBER-ABOUT',
        title: '国税庁 適格請求書発行事業者公表サイト「登録番号とは」',
        source_url: 'https://www.invoice-kohyo.nta.go.jp/about-toroku/index.html',
        source_reference: '登録番号の構成（法人: T+13桁法人番号 / 個人事業者等: T+13桁新規番号）',
        excerpt_summary:
          '登録番号は "T" と13桁の数字で構成され、法人は法人番号、個人事業者等は新規に指定される13桁番号となる。',
        retrieved_at: '2026-12-27',
        verification_note: 'オフライン検証のため国税庁公表データ上の実登録有無・有効性は未検証。',
      },
      {
        id: 'EV-NTA-HOUJIN-MOD9-FORMULA',
        title: '国税庁 法人番号公表サイト「法人番号について」（マイナンバー法施行令第35条）',
        source_url: 'https://www.houjin-bangou.nta.go.jp/setsumei/',
        source_reference: 'マイナンバー法施行令第35条（検査用数字の算出算式）',
        excerpt_summary:
          '12桁基礎番号に対し右端から奇数桁×1・偶数桁×2の総和を9で割った余りを9から引いた値（1〜9）を先頭検査用数字とする。',
        retrieved_at: '2026-12-27',
      },
      {
        id: 'EV-PINT-JP-ALIGNED-IBR-JP-01',
        title: 'OpenPeppol JP PINT Semantic Model (IBT-031 / aligned-ibr-jp-01)',
        source_url: 'https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/semantic-model/',
        source_reference: 'IBT-031 Seller tax identifier / aligned-ibr-jp-01',
        excerpt_summary:
          '売り手税識別子 IBT-031 は AccountingSupplierParty/Party/PartyTaxScheme/CompanyID に配置し、買い手や PartyLegalEntity と分離して抽出する。',
        retrieved_at: '2026-12-27',
      },
    ],
    approved_status: 'approved',
    owner: 'SUGUKURU Takumi Loop Rules Committee',
  },
];

export const RULES: ReadonlyArray<RuleDefinition> = Object.freeze(RAW_RULES.map(freezeRule));

const RULES_BY_ID = new Map<string, RuleDefinition>(RULES.map((r) => [r.rule_id, r]));

export function getRuleById(ruleId: string): RuleDefinition | undefined {
  return RULES_BY_ID.get(ruleId);
}

export function requireRuleById(ruleId: string): RuleDefinition {
  const rule = RULES_BY_ID.get(ruleId);
  if (!rule) {
    throw new Error(`Unknown rule_id: ${ruleId}`);
  }
  return rule;
}

export function listRules(profile: RuleProfile | 'all' = 'all'): ReadonlyArray<RuleDefinition> {
  if (profile === 'all') {
    return RULES;
  }
  return RULES.filter((r) => r.profile === profile);
}

export function toRuleCitation(rule: RuleDefinition): RuleCitation {
  return {
    rule_id: rule.rule_id,
    rule_version: rule.version,
    source_type: rule.source_type,
    source_url: rule.source_url,
    source_reference: rule.source_reference,
    published_at: rule.published_at,
    retrieved_at: rule.retrieved_at,
    applicability: rule.applicability,
    approved_status: rule.approved_status,
  };
}
