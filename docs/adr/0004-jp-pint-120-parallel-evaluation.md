# ADR-0004: JP PINT 1.2.0 併走検証および 2027-04-01 臨時1%税率分離設計

- Status: **Accepted**（2026-12-24 承認・実装済、`RULE_SET_VERSION = 1.2.0`）
- Date: 2026-12-24
- 関連: 計画書 `2026-12-24_計画書_takumi-loopの開発判断と日本向け実証.md` / [ADR-0002](./0002-deterministic-engine-and-hook-limits.md) / [ADR-0003](./0003-nta-zenken-future-expiration-evidence.md)

## 1. 背景と一次根拠

近い時期に性質の異なる二つの制度・仕様変更が予定されている。

| 日付 | 確認した出来事 | 根拠 |
|---|---|---|
| 2026-12-14 | デジタル庁がデジタルインボイスの日本仕様 **JP PINT 1.2.0** を公表 | デジタル庁 JP PINT 更新情報・公表履歴 |
| 2027-03-08 | OpenPeppol が示す日本向け **JP PINT 1.2.0 必須適用日** | OpenPeppol post-award documentation（Japan行） |
| 2027-04-01 | 対象飲食料品の譲渡等で **臨時の1%税率** が原則適用開始（2029-03-31まで） | 令和8年法律第102号第2条第1項（2026-12-18公布）・国税庁 Q&A（2026-12改訂） |

### 旧版（1.1.3）で判明している検査ルール不備
- OpenPeppol JP PINT 1.2.0 リリースノート（Changes 2・4）では、旧版 1.1.3 の明細検査 **`ALIGNED-IBRP-050-JP`** が対象要素に一致せず機能していなかったことが説明されている。
- 公式サンプル例9件は両版とも合格するため、**正常サンプルのみでは検査ルール側の故障を見逃す**。版差を検出するには意図的な反例が必須である。

## 2. 設計1: `INV-03` 併走検証（JP PINT 1.1.3 / 1.2.0）

### 原則
1. **公表日だけで既存 1.1.3 合格基準を自動切替しない**: 入力データで `spec_version: '1.1.3' | '1.2.0'` を明示指定し、必要時は両版を並列実行して差分を報告する。
2. **他規則エラーとの分離記録**: `ALIGNED-IBRP-050-JP` の発火差を確認する際、他規則によるエラーを混ぜず規則ID別に結果を出力する。

### 入力スキーマ拡張案（後方互換）
```ts
export type JpPintSpecVersion = '1.1.3' | '1.2.0';

export interface InvoiceTaxLineInput {
  case_id: string;
  label: string;
  spec_version: JpPintSpecVersion;
  /** 税区分コード（例: 'S'=標準, 'AA'=軽減, 'O'=対象外, 'AAA'=臨時1%等） */
  tax_category_code: string;
  /** 明細の税率（%）。欠落テスト時は null */
  tax_rate_percent: number | null;
  data_as_of: string;
}
```

### 必須の合成テスト例（`INV-03`）
| ケースID | `spec_version` | `tax_category_code` | `tax_rate_percent` | 期待判定 | 観察するポイント |
|---|---|---|---|---|---|
| `inv03-taxable-missing-rate-113` | `'1.1.3'` | `'S'` | `null` | `REVIEW`（旧版規則050不発を明示） | 1.1.3 では `ALIGNED-IBRP-050-JP` が対象不一致で機能しない点を注記（他規則エラーは別記） |
| `inv03-taxable-missing-rate-120` | `'1.2.0'` | `'S'` | `null` | `FAIL` | 1.2.0 で `ALIGNED-IBRP-050-JP` が課税明細の税率欠落を正しく検出 |
| `inv03-out-of-scope-no-rate-113` | `'1.1.3'` | `'O'` | `null` | `PASS` | 対象外区分 `O` での税率なしは正常 |
| `inv03-out-of-scope-no-rate-120` | `'1.2.0'` | `'O'` | `null` | `PASS` | 1.2.0 でも誤失敗（FP）しないことを確認 |

## 3. 設計2: 2027-04-01 臨時1%税率（`AAA`）の分離検証

**仕様上の税区分コード受理と、取引に対する税率適用可否を厳格に分離する。**

1. **構文・仕様層（`public_spec`）**: JP PINT 1.2.0 スキーマ／コードリストが税区分コード `AAA` を受理できるかを確認。
2. **法令・取引層（`statute`）**:
   - **新規販売**: 対象飲食料品の 2027-04-01〜2029-03-31 譲渡等は原則 `1%`。
   - **返品・対価返還**: **売上と返品を同じ日付で判定してはならない。** 例として、対象商品を `2027-03-31` に `8%` で販売し `2027-04` に返品した場合、元の販売に対応する返還は原則 `8%` となる。
   - **保留条件（`REVIEW`）**: 経過措置、引渡しの認識基準、継続適用している合理的な返品処理の前提が入力に不足または未確認の場合、誤って `PASS` / `FAIL` と断定せず **`REVIEW`** を返す。

### 入力スキーマ概念案
```ts
export interface TemporaryTaxRateInput {
  case_id: string;
  transaction_type: 'sale' | 'return';
  /** 対象取引日（返品時は返品日） */
  transaction_date: string;
  /** 返品時の原取引日（新規販売時は null） */
  original_sale_date: string | null;
  /** 対象飲食料品該当フラグ */
  is_eligible_food_beverage: boolean;
  /** 経過措置・認識基準・返品処理基準が確認済みか */
  transitional_policy_confirmed: boolean;
  observed_tax_rate_percent: 1 | 8 | 10;
}
```

## 4. 承認・実装ステップ（完了済）

2026-12-24 の明示承認を受け、以下を実装済み：

1. **レジストリ更新**: `core/rules/registry.ts` に以下2規則を追加し、`RULE_SET_VERSION` を `1.1.0` → **`1.2.0`** へ版上げ。
   - `JP-INV-03-PINT-120`（`public_spec` / `approved`）
   - `JP-INV-04-TEMP-1PCT`（`statute` / `pending_review`）
2. **アダプター関数追加**: `core/adapters/jp-invoice.ts` に `evaluatePintLineTaxRule`（`INV-03`）と `evaluateTemporaryTaxRate`（`JP-INV-04`）を実装。
3. **ユニットテスト追加**: `tests/unit/engine-and-rules.test.ts` に ADR-0004 検証ブロックを追加。
4. **検証ゲート**: `pnpm typecheck` / `pnpm lint` / `pnpm build` / `pnpm test` / `pnpm mutate:domain` / `pnpm benchmark` で確認。

## 5. 未検証・対象外
- 2027-03-08 必須適用時の実運用トランザクションおよび商用検証API側の対応日。
- 2027-04-01 以降の個別企業の経過措置適用可否・税務判断（本ツールは適法性保証を行わない）。
