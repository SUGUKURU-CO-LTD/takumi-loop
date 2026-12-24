# `mcp-houjin-bangou` 修正PR設計案 & `JP-ISSUER-07` 仕様検討書

- **ステータス**: 対応完了（PR #188 **`MERGED`** / Option C PR #189 **起票済・レビュー待ち**）
- **作成日**: 2026-12-24
- **対象リポジトリ**: `SUGUKURU-CO-LTD/mcp-houjin-bangou`
- **関連PR**:
  - `JP-ISSUER-03-FUTURE-EXPIRE` 修正: https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188 （**`MERGED`** `214c7e5`、4/4 CI `SUCCESS`）
  - Option C 非破壊の将来登録日・失効予定日・取消予定日注記: https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189 （**`OPEN`・人間レビュー待ち**、`a847138`、ローカル 617/617 PASS・lint 0エラー/0警告）
- **対象コミット**: `fd5775f77b81e796ca03457aa634472670284bd3`
- **隔離参照コピー**: `.isolated/mcp-houjin-bangou`（読み取り専用・無変更）
- **一次根拠**: [ADR-0003: 国税庁 2026-11-30 全件CSV実測に基づく `JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 昇格と実不具合の確定](./adr/0003-nta-zenken-future-expiration-evidence.md)

> 本ドキュメントは実在の登録番号・個人情報・実請求データを一切含まず、公開一次資料の匿名集計結果と合成テストケース設計のみを扱う。別リポジトリでのブランチ作成・PR起票・反映は人間の判断に委ねる。

---

## 1. 修正対象の実不具合（`JP-ISSUER-03-FUTURE-EXPIRE`）

### 1.1 不具合箇所
- **ファイル**: `src/repository/invoice-repository.ts` L186–202（`DbInvoiceDataProvider.lookupByRegistrationNumber`）
- **現象**: `hasCancel` / `hasExpire` が `cancelDate` / `expireDate` の空文字チェックのみで判定されており、`activeVersion.dataAsOf`（データ基準日）と比較されていない。
- **影響**: 国税庁月末全件CSVに `latest='1'` かつ `expireDate > data_as_of` の将来失効予定行が収録されている場合、基準日時点ではまだ有効であるにもかかわらず `status: 'expired'` が返却される。同じ関数内の `was_registered_on_reference_date`（`referenceDate < period.expiration_date` で比較）と `referenceDate = data_as_of` の条件で矛盾が生じる。

### 1.2 一次根拠（2026-11-30 国税庁月末全件CSV 匿名集計・ADR-0003）
- `j_all_20261130.csv`（人格のない社団等・7,975行）: `expireDate > 2026-11-30` かつ `latest='1'` が **32件**
- `h_all_20261130_001.csv`（法人 分割1・496,431行）: `expireDate > 2026-11-30` かつ `latest='1'` が **998件**
- 合計（確認2ファイル）: **1,030件**（実測日付例: `2026-12-01`, `2027-01-01`, `2027-04-01`、`process='03'`, `latest='1'`）
- 副次観察: `cancelDate > 2026-11-30` は確認2ファイルで0件。一方、`registrationDate > 2026-11-30` かつ `latest='1'` が **計309件**（`j_all`: 5件 / `h_all_001`: 304件）実在。

---

## 2. 修正コード案（差分イメージ）

対象: `src/repository/invoice-repository.ts` L186–202

```diff
       // 登録状態の判定（process='04'取消 / '03'失効 と日付の整合性を考慮）
-      const hasCancel = Boolean(latestRow.cancelDate && latestRow.cancelDate.trim() !== '');
-      const hasExpire = Boolean(latestRow.expireDate && latestRow.expireDate.trim() !== '');
+      // activeVersion.dataAsOf 時点で既に効力が発生している取消・失効のみを反映する
+      // （将来予定日は基準日時点ではまだ有効であるため 'expired' / 'cancelled' にしない）
+      const cancelDateTrimmed = latestRow.cancelDate?.trim() || null;
+      const expireDateTrimmed = latestRow.expireDate?.trim() || null;
+      const isCancelledAsOf = Boolean(
+        cancelDateTrimmed && cancelDateTrimmed <= activeVersion.dataAsOf,
+      );
+      const isExpiredAsOf = Boolean(
+        expireDateTrimmed && expireDateTrimmed <= activeVersion.dataAsOf,
+      );
       let status: InvoiceIssuerStatus;
-      if (latestRow.process === '03' && hasExpire) {
+      if (latestRow.process === '03' && isExpiredAsOf) {
         status = 'expired';
-      } else if (latestRow.process === '04' && hasCancel) {
+      } else if (latestRow.process === '04' && isCancelledAsOf) {
         status = 'cancelled';
-      } else if (hasCancel) {
+      } else if (isCancelledAsOf) {
         status = 'cancelled';
-      } else if (hasExpire) {
+      } else if (isExpiredAsOf) {
         status = 'expired';
       } else {
         status = 'registered';
       }
```

### 設計上の注意点
1. **ISO日付文字列比較の前提**: `cancelDateTrimmed` / `expireDateTrimmed` / `activeVersion.dataAsOf` がいずれも `YYYY-MM-DD` 形式に正規化されていることを前提とする（パーサー／スキーマ側の保証を確認すること）。形式外・空文字の場合は誤って `expired` / `cancelled` にしない。
2. **レスポンスの `expiration_date` / `cancellation_date` フィールド**: 予定日自体は引き続きそのまま返却し、利用者が将来の失効・取消予定日を把握できるようにする。
3. **境界日の扱い**: 失効・取消当日（`date === dataAsOf`）は `was_registered_on_reference_date` の `referenceDate < period.expiration_date`（当日から無効＝`false`）と整合するよう `<= activeVersion.dataAsOf` とする。
4. **`verify_counterparty` との一貫性**: `verify_counterparty` は `lookupByRegistrationNumber` を共通利用しているか、独自判定を持っていないかPR時に確認する（`JP-ISSUER-05-CROSS-TOOL`）。

---

## 3. 追加すべき合成境界テストケース一覧

すべて架空のテスト用登録番号・合成日付（実データ不使用）で追加する。

| # | ケース名 | `data_as_of` | `process` | `registration_date` | `expire_date` | `cancel_date` | `reference_date` | 期待 `status` | 期待 `was_registered_on_reference_date` |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 将来失効予定日（翌日） | `2026-11-30` | `'03'` | `2023-10-01` | `2026-12-01` | `null` | `2026-11-30` | `'registered'` | `true` |
| 2 | 将来失効予定日（1か月後） | `2026-11-30` | `'03'` | `2023-10-01` | `2027-01-01` | `null` | `2026-11-30` | `'registered'` | `true` |
| 3 | 将来失効予定日の当日照会（`reference_date` のみ未来） | `2026-11-30` | `'03'` | `2023-10-01` | `2026-12-01` | `null` | `2026-12-01` | `'registered'`（基準日時点） | `false`（指定日時点） |
| 4 | 失効日当日（`expireDate === data_as_of`） | `2026-12-01` | `'03'` | `2023-10-01` | `2026-12-01` | `null` | `2026-12-01` | `'expired'` | `false` |
| 5 | 過去失効日（既失効） | `2026-11-30` | `'03'` | `2023-10-01` | `2026-10-31` | `null` | `2026-11-30` | `'expired'` | `false` |
| 6 | 将来取消予定日（予防境界） | `2026-11-30` | `'04'` | `2023-10-01` | `null` | `2026-12-15` | `2026-11-30` | `'registered'` | `true` |
| 7 | 取消日当日（`cancelDate === data_as_of`） | `2026-12-15` | `'04'` | `2023-10-01` | `null` | `2026-12-15` | `2026-12-15` | `'cancelled'` | `false` |
| 8 | 再登録履歴あり（旧期間失効→現期間に将来失効予定） | `2026-11-30` | `'03'` | 旧:`2023-10-01` / 現:`2025-04-01` | 旧:`2024-12-31` / 現:`2027-01-01` | `null` | `2026-11-30` | `'registered'` | `true` |
| 9 | 再登録履歴あり（空白期間を照会） | `2026-11-30` | `'03'` | 旧:`2023-10-01` / 現:`2025-04-01` | 旧:`2024-12-31` / 現:`2027-01-01` | `null` | `2025-02-01` | `'registered'` | `false` |

---

## 4. 副次発見 `JP-ISSUER-07`（将来登録日309件）の仕様論点

ADR-0003 の実測で確認された `registrationDate > 2026-11-30` かつ `latest='1'`（計309件）は、**データ基準日時点ではまだ登録効力が発生していない「新規登録予定行」** である。現行ロジックでは `cancelDate` / `expireDate` が空のため `status = 'registered'` となる一方、`was_registered_on_reference_date`（`referenceDate = data_as_of`）は `false` となり、将来失効と同様の矛盾が生じ得る。

### 検討すべき選択肢（人間判断ポイント）

| 案 | 変更内容 | メリット | デメリット・注意点 |
|---|---|---|---|
| **案A: `InvoiceIssuerStatus` に新状態を追加**（例: `'pending_registration'` / `'not_yet_registered'`） | インターフェース型を拡張し、`registrationDate > dataAsOf` かつ過去有効期間なしの場合に新状態を返す | 基準日時点での効力未発生が明示され、誤認リスクが最小 | 既存クライアント・UI・凍結仕様（`corp-check-interface-v1.md` v1.9）への破壊的変更となるため版上げが必要 |
| **案B: 既存型を維持しつつ `status` を基準日整合させる** | `periods` に基準日時点で有効な期間がなければ `'not_found'` にせず（レコードは実在するため）、別案を検討 | 既存型の列挙値を増やさない | `'not_found'`（未登録・該当なし）と混同する恐れがあり不適切。`'registered'` のままでは `was_registered_on_reference_date=false` と矛盾が残る |
| **案C: 既存型維持 + 警告注記／メタデータ追加** | `status` の互換性を一時維持したまま、非破壊フィールド（例: `warnings: ['FUTURE_REGISTRATION_DATE']` 等）を追加し、次期メジャー版で案Aへ移行 | 現行 v1.9 契約を壊さずに即時注意喚起が可能 | 機械判定で `status` のみ参照する利用者は矛盾を踏み続ける可能性がある |

### 判定に必要な人間判断
1. `corp-check-interface-v1.md`（v1.9 凍結仕様）の改訂可否（案Aの破壊的変更を許容するか、案Cで段階移行するか）。
2. 残り4分割法人CSV・個人CSVの件数集計を追加実施する必要があるか（実在性は既に2ファイル309件で確定）。
3. `JP-ISSUER-07` を本修正PRに同梱するか、別PR（および `takumi-loop` 規則追加PR）として切り分けるか。
   - **推奨**: 影響範囲を小さく保つため、まず本書の `JP-ISSUER-03-FUTURE-EXPIRE` 修正PRを単独で起票し、`JP-ISSUER-07` は仕様判断後に別PR化する。
