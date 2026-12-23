# ADR-0003: 国税庁 2026-11-30 全件CSV実測に基づく `JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 昇格と実不具合の確定

- Status: Accepted
- Date: 2026-12-24

## 文脈

1. 初期構築（v1.0.0）時点では、`SUGUKURU-CO-LTD/mcp-houjin-bangou` (`fd5775f7`) の `src/repository/invoice-repository.ts` における `status` 判定（`hasCancel` / `hasExpire` の有無のみで `data_as_of` と比較しない）と `was_registered_on_reference_date`（`referenceDate < period.expiration_date` で比較する）の潜在矛盾は、国税庁月末全件CSVへの将来失効日収録有無が未確認であったため **仮説（`pending_review` / `REVIEW`）** に留めていた。
2. 今回、公式ダウンロードページ（`https://www.invoice-kohyo.nta.go.jp/download/zenken/`）から 2026-11-30 時点の公式全件CSVを一時ディレクトリで取得・集計し、処理完了後に即時削除した（個別事業者情報・登録番号は一切保存していない）。

## 一次資料の実測結果（2026-11-30 スナップショット）

| ファイル | 区分 | 総行数 | `expireDate > 2026-11-30` | うち `latest='1'` | `cancelDate > 2026-11-30` | `registrationDate > 2026-11-30` (うち `latest='1'`) |
|---|---|---|---|---|---|---|
| `j_all_20261130.csv` | 人格のない社団等 | 7,975 | 32 | **32** | 0 | 5 (5) |
| `h_all_20261130_001.csv` | 法人 分割1 | 496,431 | 998 | **998** | 0 | 304 (304) |
| **合計（確認2ファイル）** | — | **504,406** | **1,030** | **1,030** | **0** | **309 (309)** |

- 実測で確認された将来失効日例（日付のみ匿名記録）: `2026-12-01`, `2027-01-01`, `2027-04-01`（`process='03'`, `latest='1'`）。
- **副次的な観察事実**: `registrationDate > 2026-11-30` の行も計 309 件実在する（将来の効力発生日を持つ新規登録予定行）。これは次期規則候補 `JP-ISSUER-07`（将来登録日における `status` / 基準日整合）として別途設計する。

## 決定

1. **規則昇格**: `JP-ISSUER-03-FUTURE-EXPIRE` を `v1.0.0`（`company_setting` / `pending_review`）から **`v1.1.0`（`public_spec` / `approved`）** へ昇格し、`RULE_SET_VERSION` を **`1.1.0`** に更新する。
2. **確定実不具合としての再現**: 隔離リポジトリ `SUGUKURU-CO-LTD/mcp-houjin-bangou` (`fd5775f7`) で確認された「最新行に将来失効予定日がある場合に `status='expired'` となり `was_registered_on_reference_date=true` と矛盾する挙動」は、一次データ根拠が揃ったため**実不具合（1原因）として確定**する。
   - 合成デモケース `issuer-future-expire-confirmed-fail`（`FAIL`）と `issuer-future-expire-fixed-pass`（`PASS`）を追加する。
   - 本番コードおよび `.isolated/mcp-houjin-bangou` 自体は引き続き直接変更しない。
3. **未確認フラグの保全**: `nta_zenken_future_date_confirmed: false` の入力に対しては引き続き `REVIEW` を返し、根拠不足時の誤合格防止（`evaluator/unseen/cases-v1.ts` の 4/4 `REVIEW` テスト）を維持する。
4. **合格基準 Section 15 選択基準1の達成**: 通常の業務テストでは検出対象外であった実不具合 1 原因を、一次資料と隔離プローブで独立に再現した（人工不具合ベンチマークとは明確に分離記録する）。

## 影響・残余確認事項

- `mcp-houjin-bangou` 側での修正PR起票・反映は人間の判断に委ねる（本作業では無変更）。
- 残りの法人分割2〜5および個人CSVの件数集計は未実施（`h_all_20261130_001.csv` と `j_all_20261130.csv` で実在性・影響規模は十分確認済）。
