# Takumi Loop 品質強化・UX改善・2段階マーケットプレイス展開提案

- **作成日**: 2026-12-24
- **対象バージョン**: `v0.5.0` 以降（Part 1 の大半は `v0.5.2`〜`v0.6.2` で実装完了済。下表の進捗と混同しないこと）
- **ガバナンス前提**: 公開情報・合成データのみを前提とし、S13（顧客支払意思確認・有償実証契約）前のクラウド基盤・課金開発は行わない。

> [!NOTE]
> **実装進捗アップデート（`v0.6.2` 時点）**
> - ✅ **実装済**: §1 Property-Based / Metamorphic テスト（ゼロ依存 3,150反復）、§2 Schematron オフライン整合検証器（OpenPeppol `1.1.3`/`1.2.0` 公式サンプル 18/18 PASS、CLI/MCP統合済）、§3 行/列位置追跡 & SARIF `physicalLocation.region`、§4 `JP-INV-05-T-NUMBER`（`RULE_SET_VERSION = 1.4.0` 正式昇格・CLI/MCP統合済）、§6 再現ビルド SHA-256 検証＆CycloneDX 1.5 SBOM（3-OS CI 組込済）
> - ⏳ **将来検討 / 未実装**: 公式 Saxon/XSLT 1,000件差分オラクル、`<CreditNote>` 拡張、判定述語別変異ゲート `>= 85%`、npm SLSA Build Provenance 署名、Part 2 Side-Pane Audit Studio、Part 3 Stage 2（GCP Marketplace / BYOC Cloud Run）

---

## Part 1 — 品質をさらに引き上げるための機能・技術・手法の提案

現行 `v0.5.0` は独立評価 84ケース（重大見逃し0・誤合格0）、OpenPeppol公式 JP PINT 9/9 PASS、StrykerJS 5ファイル（2,447+変異・`v0.5.0` ベースライン 62.16%・全ファイル `logicNoCov = 0`）、根拠URL鮮度監視 17/17 HTTP `200` まで到達している。ここから **「仕様変更・未知ERP方言・変異生存・サプライチェーン改ざん」** に強い検証エンジンへ引き上げるための高ROI施策6点を提案する。

### 1. Property-Based & Metamorphic Testing（`fast-check`）
手書きの合成ケースだけでは見逃す境界の組み合わせを、代数的・変態的（Metamorphic）性質で自動生成・反証する。

| 対象領域 | 検証する不変条件 / 変態関係（Metamorphic Relation） | 期待効果 |
|---|---|---|
| **税率別端数処理（`INV-02`）** | 行分割不変性（請求書全体計算と税率別集約の整合）、丸め方式の単調性（`floor <= round_half_up <= ceil`）、正負反転対称性 | 1円ズレ・負数返品・8%/10%/1%混在時のエッジケース網羅 |
| **日付境界遷移（`JP-ISSUER-03/07`）** | `data_as_of` を `registration_date - 1 / 0 / +1` および `expire_date - 1 / 0 / +1` にずらした際の状態遷移の単調性・決定論性 | 将来登録・将来失効のオフバイワン回帰防止 |
| **XML シリアライズ等価性（`jp-pint-xml.ts`）** | 空白・インデント差、名前空間プレフィックス変更（`cbc:` → 任意別名）、`<![CDATA[...]]>` 化、実体参照エンコード前後での **同一判定・同一抽出値** | ERP出力方言（BOM・改行・属性順・自己終了タグ空白）での誤判定根絶 |

- **導入方針**: `devDependencies` のみに追加し、`bundle/server.mjs` へのランタイム依存増加はゼロとする。

### 2. 公式 OpenPeppol Schematron / XSLT 差分オラクル（Differential Oracle）
- **課題**: 現行の OpenPeppol 公式9/9互換確認は代表サンプル中心であり、ルール間の相互作用（必須要素・コードリスト・通貨コード）を網羅するには母数が不足する。
- **提案**: オフライン dev/CI 専用ハーネスを構築し、**生成した UBL 2.1 請求書 1,000件以上** に対して、① `core/adapters/jp-pint-xml.ts` の判定結果と、② OpenPeppol JP PINT **1.1.3 & 1.2.0 公式 Schematron XSLT** の出力を差分比較（Differential Testing）する。
- **隔離原則**: XSLT 実行系（Java / Saxon 等）は `evaluator/` または専用 CI ジョブに閉じ込め、配布物（`bundle/server.mjs`）はゼロ依存のまま維持する。

### 3. ゼロ依存 行/列ステートマシン XML トークナイザ
- **課題**: 現行 `core/adapters/jp-pint-xml.ts` の正規表現ブロック抽出は高速・ゼロ依存だが、エラー発生箇所の厳密な行番号・列番号を追跡できず、SARIF 2.1.0 の GitHub PR インライン注釈精度に限界がある。
- **提案**: 外部ライブラリなしで **決定論的 SAX / ステートマシン型 XML トークナイザ** へ段階移行し、全トークン・要素の `startLine` / `startColumn` を追跡する。
  - **効果 1**: SARIF 2.1.0 の `physicalLocation.region`（`startLine`, `startColumn`, `endLine`, `endColumn`）を正確に埋め込み、PR差分上に直接ピンポイント注釈を表示。
  - **効果 2**: 属性内クォート、自己終了タグ空白、コメント、ネストした同名要素（過去の `<ID>` / `<TaxScheme>` 誤取得クラス）を構造的に排除。

### 4. 高ROIの新規決定論的ルール
| 候補ルールID | 内容 | 根拠区分・狙い |
|---|---|---|
| **`JP-INV-05-T-NUMBER-CHECKSUM`** | 適格請求書発行事業者登録番号（`T` + 13桁法人番号）の **Mod-9 チェックディジット検証** と XML `<cac:PartyTaxScheme><cbc:CompanyID>` 抽出。算定式（法人番号の検査数字規約）に基づき、右端から数えた12桁 `P_n` に対し奇数桁 `Q_n=1`・偶数桁 `Q_n=2` で `C = 9 - (Σ P_n * Q_n mod 9)` を照合。 | `public_spec`（昇格前に国税庁公式仕様と一次照合・確定）。**DB/API照会不要・100%オフライン** で入力ミス・桁誤りを送信前に即時検出。 |
| **`JP-INV-04` `<CreditNote>` & Self-Billing 拡張** | UBL 2.1 `<CreditNote>` および Self-Billing（`selfbilling-1@jp-1`）の XML バインディングを追加し、2027年臨時1%飲食料品返品における原取引日税率判定を実XMLへ拡張。 | `statute` / `public_spec`。現行の負数 `<Invoice>` 返品に加え、実務で混在する `<CreditNote>` 形式へ対応。 |

### 5. StrykerJS 生存ミュータント分類と CI 変異スコアゲート
- **現状**: `v0.5.0` ベースラインで StrykerJS 5ファイル 2,447+変異・**62.16%**・全ファイル `logicNoCov = 0`。生存ミュータントのかなりの割合が診断メッセージ文字列やログ文言のリテラル変異に集中している。
- **提案**:
  1. 生存ミュータントを「① 診断文言・ラベル文字列」と「② 純粋な判定述語（predicate）・境界条件」に自動/手動で分類する。
  2. 診断文言テーブルを純粋判定モジュールから分離し、**判定述語モジュールに対して CI 変異スコアゲート `>= 85%` かつ `logicNoCov = 0`** を強制する。

### 6. サプライチェーン暗号学的完全性（SLSA Provenance / SBOM / 再現ビルド）
- **GitHub Actions `attest-build-provenance`**: リリース成果物（npm tarball / `bundle/server.mjs`）に SLSA Build Provenance 署名を付与。
- **CycloneDX SBOM 生成**: リリースごとに機械可読な部品表（SBOM）を添付し、エンタープライズ法務・情シスの審査工数を削減。
- **`bundle/server.mjs` 再現性チェック（Reproducibility Check）**: CI 上で2回ビルドまたは別OSビルドの SHA-256 チェックサム一致を検証し、配布バンドルがソースから決定論的に生成されたことを担保。

---

## Part 2 — Antigravity UX / DX 強化提案

現在の `takumi_verify_*` はチャット内インラインカード（`ui://takumi-loop/result.html`）として軽量・完結している。これを壊さず、複雑な請求書バッチ調査の生産性だけを高める **オプトイン拡張** を提案する。

1. **オプトイン MCP Apps Side-Pane Audit Studio（`aux_pane`）**
   - 明示的なユーザー要求時のみ起動する `takumi_audit_studio_open` エントリポイントを新設し、既存の `takumi_verify_case` / `takumi_verify_xml` は引き続きインライン表示を維持する。
   - **役割分担**: 単発確認＝インラインカード / 複数ファイル・監査ログ横断確認＝サイドペイン（Audit Studio）。
2. **マルチ XML バッチ比較ビュー**
   - 修正前（baseline）と修正後（candidate）、または GEPS / GECS 向け複数 XML を並べ、差分規則・金額丸め差・根拠URL・未検証範囲を横並び比較表示する。
3. **1クリック修正プロンプト生成（`ui/update-model-context`）**
   - SEP-1865 機能検出（capability-gated）を前提に、検出された `FAIL` / `REVIEW` 項目と該当公式根拠・対象XMLスニペットから、開発者が安全に使える修正依頼コンテキストを1クリックでチャットモデルへ連携する（自動コード書き換えはせず、人間の確認を経る）。

---

## Part 3 — 2段階マーケットプレイス展開戦略（Google Antigravity Marketplace × Google Cloud / GCP Marketplace）

開発者の草の根導入（無料・ゼロインフラ）と、エンタープライズのB2B有償調達（VPC隔離・請求統合・セキュリティ認証）を明確に分離した **2段階展開** を提案する。

```mermaid
flowchart LR
  S1["Stage 1（現在: v0.6.x）\nGoogle Antigravity Marketplace\nローカル stdio / ゼロ依存\nクラウド費 0円"]
  GATE{"S13 ゲート\n顧客支払意思確認・\n有償実証契約"}
  S2["Stage 2（S13通過後）\nGoogle Cloud Marketplace\n顧客VPC内 Cloud Run / Remote MCP\nIAM認証・GCP請求統合"]

  S1 -->|"開発者・QA普及\nS10/S13 証拠収集"| GATE
  GATE -->|"GO（有償需要確認済）"| S2
  GATE -->|"NO-GO / 保留"| S1
```

### Stage 1（現在 — `v0.6.x`）: Google Antigravity Marketplace
- **形態**: ローカル `stdio` 実行・ゼロ依存単一バンドル（`bundle/server.mjs`）・インライン MCP Apps UI。
- **インフラコスト**: **0円**（外部送信なし・テレメトリなし）。
- **目的**: 開発者 / QA による導入障壁ゼロの試用拡大、`takumi_verify_xml` による実業務エッジケースのフィードバック獲得、**S10（社外デモ）/ S13（有償実証判断）の定性・定量証拠収集**。
- **現在の公開ゲート**: `PRIVATE` → `PUBLIC` 可視性判断、連絡先/法務確認、`rules/AGENTS.md` スコープ見出し追記、パートナー申請フォーム送信（いずれも人間決裁）。

### Stage 2（S13 通過後・有償 B2B）: Google Cloud（GCP）Marketplace
- **形態**: **顧客自身の GCP プロジェクト内にデプロイされる** コンテナ化 Cloud Run / VPC 隔離検証 API ＆ Remote StreamableHTTP MCP Server（SaaS 中央集約型ではなく **BYOC: Bring Your Own Cloud** 優先）。
- **主要設計**:
  1. **データ主権・ゼロ社外流出**: `--no-allow-unauthenticated` ＋ Cloud IAM で認証し、請求書 XML を顧客 VPC 外へ一切送信しない。
  2. **調達・課金統合**: GCP Billing および `ubbagent`（Usage-Based Billing Agent）による従量/契約メーター計測に対応し、大企業の既存 GCP 予算・購買フローで導入可能にする。
  3. **コンテナ堅牢化**: Distroless Node 22 ベースイメージ、Artifact Registry Vulnerability Scanning（重大脆弱性ゼロ）、Binary Authorization による署名済みイメージのみ起動許可。
  4. **高度な隔離オプション**: 監査要件の厳しい顧客向けに、Confidential Space または Cloud Run サンドボックス上でのブラインド評価構成（実装者と評価基盤の物理・暗号隔離）をオプション提供。

### Stage 2 GCP Marketplace 移行チェックリスト & Go / No-Go ゲート

| 項目 | 必須要件 | Go / No-Go 判定基準 |
|---|---|---|
| **事業ゲート（S13）** | 顧客ヒアリング・有償実証（Paid Pilot）での支払意思確認 | **Go**: 予算承認可能な有償要望・RFP/PoC 合意を1社以上確認。未達時は Stage 1 継続。 |
| **ランタイム / 通信** | Remote StreamableHTTP MCP + HTTP API、`--no-allow-unauthenticated` + IAM、VPC Service Controls 互換 | 顧客VPC内完結・外向き通信ゼロを統合テストで確認。 |
| **課金・計測** | GCP Marketplace Producer Portal 登録、`ubbagent` メーター連携（検証件数 / アクティブ席数等）、利用規約・SLA | テスト課金アカウントで計測・報告・請求統合の E2E 検証完了。 |
| **サプライチェーン** | Distroless Node 22、SBOM、SLSA Provenance、Artifact Registry 脆弱性スキャン、Binary Authorization | Critical / High 既知脆弱性 0件・署名検証 PASS。 |
| **法務・サポート** | EULA、プライバシーポリシー（BYOC 責任分界明記）、SOC/情シス向け質問票回答、サポート窓口・障害通知体制 | 法務・代表の明示承認完了。 |

> [!NOTE]
> **初期範囲との整合**: `Cloud Run` 隔離採点基盤、`Confidential Space`、課金・`ubbagent` 連携は現行 `v0.5.0` では **意図的に未実装（初期範囲外）** である。S13 の Go 判定が出るまで、インフラ固定費と運用負債を抱えない Stage 1 戦略を維持する。
