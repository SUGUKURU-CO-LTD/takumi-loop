# ADR-0005: 将来登録予定日規則 `JP-ISSUER-07-FUTURE-REG` の追加（`RULE_SET_VERSION = 1.3.0`）

- Status: Accepted（規則ステータス自体は契約方針決定まで `pending_review` / `REVIEW`）
- Date: 2026-12-24
- 関連: [ADR-0003](./0003-nta-zenken-future-expiration-evidence.md) / [pr-draft-mcp-houjin-bangou.md](../pr-draft-mcp-houjin-bangou.md) §4

## 文脈

ADR-0003 で行った国税庁 `2026-11-30` 月末全件CSV実測（一時展開後即削除・個別PII非保持）において、将来失効予定日（1,030件）とは別に、**将来の登録年月日（`registrationDate > 2026-11-30`, `latest='1'`）を持つ新規登録予定行**が計 **309件** 実在することを確認した。

| ファイル | 総行数 | `registrationDate > 2026-11-30` (`latest='1'`) |
|---|---|---:|
| `j_all_20261130.csv`（人格のない社団等） | 7,975 | 5 |
| `h_all_20261130_001.csv`（法人 分割1） | 496,431 | 304 |
| **合計（確認2ファイル）** | **504,406** | **309** |

現行 `mcp-houjin-bangou`（`main` PR #188 反映後でもスコープ外）の `InvoiceIssuerStatus` 型は `'registered' | 'cancelled' | 'expired' | 'not_found'` であり、将来登録予定行の扱い（新状態追加か非破壊警告か）は契約設計上の人間判断が残る。

## 決定

1. `core/rules/registry.ts` に `JP-ISSUER-07-FUTURE-REG`（`version: '1.0.0'`, `source_type: 'public_spec'`, `approved_status: 'pending_review'`）を追加し、`RULE_SET_VERSION` を **`1.3.0`** に更新する。
2. `core/adapters/jp-issuer.ts` に `evaluateFutureRegistration` を実装し、契約方針を `future_registration_policy` で明示分離する：
   - `'undecided'`（既定）: **`REVIEW`**（契約方針未定のまま実不具合と断定しない）
   - `'strict_as_of'`: 登録予定日前に `status="registered"` を返した場合は **`FAIL`**、それ以外は **`PASS`**
   - `'warn_compatible'`: `warnings` に `FUTURE_REGISTRATION_DATE` または `summary_text` に「登録予定」を含めれば **`PASS`**、欠落時は **`FAIL`**
3. 対話デモケース3件（`issuer-future-reg-review`, `issuer-future-reg-strict-fail`, `issuer-future-reg-warn-pass`）を追加し、CLI（`verify --profile jp-issuer --input`）にも接続する。

## 未検証・対象外

- 残り4分割法人CSV・個人CSVの将来登録予定件数の集計。
- `SUGUKURU-CO-LTD/mcp-houjin-bangou` における破壊的新ステータス（案A / v2.0）への将来移行判断。

## 追記（2026-12-24 適用実績）

- `SUGUKURU-CO-LTD/mcp-houjin-bangou` において Option C（`warn_compatible` 相当の非破壊注記）を採用し、[PR #189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189)（`9aec104`、4/4 CI `SUCCESS`）にて `main` へマージ完了。
- `lookup_invoice_issuer` および `verify_counterparty`（3経路すべて）で、`OutputSchema` `.strict()`・`status`・`overall_status` を変更せずに将来登録予定日・失効予定日・取消予定日を明示する。
- 他リポジトリ向けの汎用既定値としては、引き続き `JP-ISSUER-07-FUTURE-REG` の `future_registration_policy = 'undecided'`（`REVIEW`）を維持する。
