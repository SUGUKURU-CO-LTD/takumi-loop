# ADR-0007: 適格請求書発行事業者登録番号（T番号）オフライン検証ルール `JP-INV-05-T-NUMBER` 設計ドラフト

- Status: Draft（現行 `core/rules/registry.ts` は凍結・未変更。暫定的に既存ルール `JP-INV-01-PINT` を citation に使用）
- Date: 2026-12-27
- 関連実装: [jp-t-number.ts](../../core/adapters/jp-t-number.ts) / [jp-invoice.ts](../../core/adapters/jp-invoice.ts) / [jp-t-number.test.ts](../../tests/unit/jp-t-number.test.ts)

## 文脈

デジタルインボイス（JP PINT UBL 2.1）および基幹系請求データの送信前オフライン検証において、売り手の適格請求書発行事業者登録番号（`IBT-031`、いわゆる T番号）に対する誤入力（全角 `"Ｔ"`・全角数字・ハイフン・空白・桁数過不足・法人番号の転記ミス）を外部通信ゼロで早期検知する需要がある。

一方、国税庁の登録番号仕様上、以下の重要な落とし穴がある：

1. **法人**の登録番号は「`"T"` + 13桁法人番号」であり、先頭1桁がマイナンバー法施行令第35条の Mod-9 検査用数字（`1`〜`9`）となる。
2. **個人事業者・人格のない社団等**に国税庁が新規採番する13桁登録番号は、法人番号 Mod-9 算式の成立が公的仕様で保証されていない（先頭桁 `0` を含め、Mod-9 非整合の適法番号が存在し得る）。
3. 登録番号の値そのものから発行者が法人か個人事業者かを推定することはできない。したがって、**事業者種別を無視して Mod-9 不一致を一律 `FAIL` とすると、適法な個人事業者を誤排除（False Positive）する重大なリスク**がある。

## 根拠種別の厳格分離

次期 `core/rules/registry.ts` への昇格候補 `JP-INV-05-T-NUMBER` では、4つの根拠種別を以下のように分離して定義する。

| 根拠種別（`source_type`） | 内容 | 本ルールでの扱い |
|---|---|---|
| `statute` | 行政手続における特定の個人を識別するための番号の利用等に関する法律施行令（マイナンバー法施行令）第35条（法人番号の検査用数字算式） | 12桁基礎番号に対する Mod-9 計算（右端から奇数桁×1・偶数桁×2、`C = 9 - ((Σ P_n * Q_n) mod 9)`、値域 `1`〜`9`）の根拠。 |
| `public_spec` | 国税庁「適格請求書発行事業者登録番号の構成」・JP PINT 1.1.3 Semantic Model `IBT-031`（`<cac:AccountingSupplierParty>/<cac:Party><cac:PartyTaxScheme><cbc:CompanyID>`） | `"T"` + 半角数字13桁の構文規約、および個人事業者・人格のない社団等には法人番号 Mod-9 成立が保証されない仕様の根拠。 |
| `recipient_condition` | 取引先・発注者（買い手）が請求書受領時に要求する発行者確認手続き | 本ルール単体では取引先固有条件を強制しない。ただし呼び出し側／発注者側から与えられる独立入力 `issuer_entity_type` の受け渡し経路として分離する。 |
| `company_setting` | 自社の取引先マスタ登録ポリシー・経理規程（Mod-9 不整合時に国税庁 Web-API 照合を必須化するか、経理担当者目視確認とするか等） | `REVIEW` 判定時の運用エスカレーション方針として分離し、検証エンジン側では `FAIL` に丸めない。 |

## 決定（4状態判定設計）

1. **確定 `FAIL`（構文不正）**:
   - `^T\d{13}$` に一致しない入力（`null`/空文字、全角 `"Ｔ"`、全角数字、半角/全角空白、ハイフン類、小文字 `"t"`、プレフィックス欠落、桁数過不足、使用不可文字）および全桁 `0`（`T0000000000000`）。
   - 検出された不正原因を正規化せず日本語で明示する。
2. **`PASS`（構文・検査数字整合）**:
   - `^T\d{13}$` を満たし、かつ先頭数字が法人番号 Mod-9 検査用数字（`1`〜`9`）と一致する場合。
   - ただし `unverified_scope` に「オフライン構文・検査数字整合のみ確認。国税庁公表データ上の実際の登録有無・取引日時点の有効性は未検証」を必ず含める。
3. **`FAIL`（法人指定時の Mod-9 不一致）**:
   - `^T\d{13}$` を満たすが Mod-9 不一致（先頭 `0` 含む）かつ、**独立入力 `issuer_entity_type === 'corporation'` が明示されている場合のみ**確定 `FAIL` とする。
4. **`REVIEW`（誤排除防止）**:
   - `^T\d{13}$` を満たすが Mod-9 不一致（先頭 `0` 含む）かつ、`issuer_entity_type` が `'unspecified'`（既定）または `'individual_or_association'` の場合。
   - `FAIL` と断定せず、国税庁適格請求書発行事業者公表サイト／Web-API での照合を案内する。
5. **XML 抽出安全性**:
   - `<cac:AccountingSupplierParty>` 配下の `<cac:PartyTaxScheme><cbc:CompanyID>`（`TaxScheme/ID === 'VAT'` 優先）のみを対象とし、`<cac:AccountingCustomerParty>` や `<cac:PartyLegalEntity>` の `CompanyID` を誤取得しない。
   - `<!DOCTYPE` / `<!ENTITY` を fail-closed で拒否する。
   - 整形済みマルチライン XML の改行インデントのみ除去し、全角空白（`\u3000`）や行内空白は保持して構文不正として検知する。

## 次期昇格時チェックリスト（`JP-INV-05-T-NUMBER`）

- `core/rules/registry.ts` の変更承認と `RULE_SET_VERSION` バンプ（`1.3.0` -> `1.4.0` 等）および SHA-256 再計算。
- 候補 `rule_id`: `JP-INV-05-T-NUMBER`、`profile`: `'jp-invoice'`、`source_type`: `'public_spec'`（`evidence` にマイナンバー法施行令第35条 `statute` 項目を併記）。
- `core/adapters/jp-t-number.ts` の citation 参照先を `JP-INV-01-PINT` から `JP-INV-05-T-NUMBER` へ切り替え。
- `core/adapters/jp-pint-xml.ts` / CLI / SARIF 出力との統合可否を判断。

## 未検証範囲・対象外

- 国税庁適格請求書発行事業者公表サイト・Web-API・全件CSVに対する実登録有無、商号/名称一致、登録年月日・取消年月日・失効年月日のオンライン／オフライン照合。
- 取引日時点での有効性（登録前発行・取消後発行・将来登録予定日）。
- 個人事業者・人格のない社団等の実公表番号における Mod-9 一致率の実測（本ADRでは個人情報・実在番号非保持のため架空の合成番号のみを使用）。
- 輸出・免税事業者・区分記載請求書等、登録番号記載が不要または例外となる取引の法令判定。
