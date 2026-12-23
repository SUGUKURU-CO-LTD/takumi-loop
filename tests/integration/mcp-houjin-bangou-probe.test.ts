import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateFutureExpiration } from '../../core/adapters/jp-issuer.js';

const REPO_DIR = join(process.cwd(), '.isolated', 'mcp-houjin-bangou');

const PRIORITY_FILES = {
  invoiceRepo: join(REPO_DIR, 'src', 'repository', 'invoice-repository.ts'),
  lookupTool: join(REPO_DIR, 'src', 'tools', 'lookup-invoice-issuer.ts'),
  verifyTool: join(REPO_DIR, 'src', 'tools', 'verify-counterparty.ts'),
  invoiceRepoTest: join(REPO_DIR, 'tests', 'unit', 'invoice-repository.test.ts'),
  lookupToolTest: join(REPO_DIR, 'tests', 'unit', 'lookup-invoice-issuer.test.ts'),
  ciWorkflow: join(REPO_DIR, '.github', 'workflows', 'ci.yml'),
};

const hasAllPriorityFiles = Object.values(PRIORITY_FILES).every((p) => existsSync(p));

describe('Read-only probe of isolated SUGUKURU-CO-LTD/mcp-houjin-bangou (6 priority files)', () => {
  it.skipIf(!hasAllPriorityFiles)(
    '1. invoice-repository.ts: status derivation ignores data_as_of comparison',
    () => {
      const repoSrc = readFileSync(PRIORITY_FILES.invoiceRepo, 'utf8');
      expect(repoSrc).toContain(
        "const hasCancel = Boolean(latestRow.cancelDate && latestRow.cancelDate.trim() !== '');",
      );
      expect(repoSrc).toContain(
        "const hasExpire = Boolean(latestRow.expireDate && latestRow.expireDate.trim() !== '');",
      );
      expect(repoSrc).toContain("status = 'expired'");
      expect(repoSrc).toContain("if (latestRow.process === '99')");
      expect(repoSrc).toContain('referenceDate >= period.registration_date');
      expect(repoSrc).toContain('referenceDate < period.cancellation_date');
      expect(repoSrc).toContain('referenceDate < period.expiration_date');

      // Synthetic stress check: NTA CSV future-date supply condition is unconfirmed -> MUST be REVIEW
      const evalRes = evaluateFutureExpiration({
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
            cancel_date: null,
            expire_date: '2026-12-31',
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'expired',
          was_registered_on_reference_date: true,
        },
      });
      expect(evalRes.status).toBe('REVIEW');

      // With NTA 2026-11-30 zenken CSV empirical confirmation (j_all: 32, h_all_001: 998 latest='1' future expireDate rows),
      // confirmed input flags the status='expired' vs was_registered_on_reference_date=true contradiction as FAIL.
      const confirmedFail = evaluateFutureExpiration({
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
            cancel_date: null,
            expire_date: '2027-04-01',
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'expired',
          was_registered_on_reference_date: true,
        },
      });
      expect(confirmedFail.status).toBe('FAIL');

      const confirmedPass = evaluateFutureExpiration({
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
            cancel_date: null,
            expire_date: '2027-04-01',
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
        },
      });
      expect(confirmedPass.status).toBe('PASS');
    },
  );

  it.skipIf(!hasAllPriorityFiles)(
    '2. lookup-invoice-issuer.ts: validates calendar dates, DATA_UNAVAILABLE, privacy gate, and snapshot caveat',
    () => {
      const lookupSrc = readFileSync(PRIORITY_FILES.lookupTool, 'utf8');
      expect(lookupSrc).toContain('isValidCalendarDate(reference_date)');
      expect(lookupSrc).toContain("createErrorResponse(\n          'DATA_UNAVAILABLE'");
      expect(lookupSrc).toContain('const safeCountry: InvoiceCountryCategory | null =');
      expect(lookupSrc).toContain('if (reference_date > val.data_as_of)');
      expect(lookupSrc).toContain("resourceUri: 'ui://corporate-card/mcp-app.html'");
      expect(lookupSrc).toContain('buildInvoiceCardA2ui(structuredContent');
    },
  );

  it.skipIf(!hasAllPriorityFiles)(
    '3. verify-counterparty.ts: separates status vs was_registered_on_reference_date and masks individual PII',
    () => {
      const verifySrc = readFileSync(PRIORITY_FILES.verifyTool, 'utf8');
      expect(verifySrc).toContain('activeInvoice?.was_registered_on_reference_date === false');
      expect(verifySrc).toContain("activeInvoice?.status === 'expired'");
      expect(verifySrc).toContain("activeInvoice?.status === 'cancelled'");
      expect(verifySrc).toContain('reference_date_after_data_as_of: refAfterInvoiceAsOf');
      expect(verifySrc).toContain("explicitInvoiceResult?.business_type === 'individual'");
    },
  );

  it.skipIf(!hasAllPriorityFiles)(
    '4. tests/unit/invoice-repository.test.ts: covers boundaries & re-registration but omits future expireDate vs data_as_of',
    () => {
      const testSrc = readFileSync(PRIORITY_FILES.invoiceRepoTest, 'utf8');
      expect(testSrc).toContain('DATA_UNAVAILABLE');
      expect(testSrc).toContain('not_found');
      expect(testSrc).toContain('process="99"');
      expect(testSrc).toContain('再登録（取消後に同一登録番号で再登録）');
      expect(testSrc).toContain('厳格 R5 ゲート');
      // Documented coverage gap: no assertion comparing expireDate against data_as_of
      expect(testSrc).not.toContain('2026-12-31');
      expect(testSrc).not.toContain('future');
    },
  );

  it.skipIf(!hasAllPriorityFiles)(
    '5. tests/unit/lookup-invoice-issuer.test.ts: covers input checks, caveat, privacy, and UI metadata',
    () => {
      const testSrc = readFileSync(PRIORITY_FILES.lookupToolTest, 'utf8');
      expect(testSrc).toContain('実在しないカレンダー日付');
      expect(testSrc).toContain('基準日がデータ基準日より後の場合');
      expect(testSrc).toContain('個人事業者 (individual)');
      expect(testSrc).toContain('ui://corporate-card/mcp-app.html');
      expect(testSrc).toContain('DATA_UNAVAILABLE');
    },
  );

  it.skipIf(!hasAllPriorityFiles)(
    '6. .github/workflows/ci.yml: runs Postgres 16 service, standard checks, prompt-injection guard, and audits',
    () => {
      const ciSrc = readFileSync(PRIORITY_FILES.ciWorkflow, 'utf8');
      expect(ciSrc).toContain('postgres:16-alpine');
      expect(ciSrc).toContain('pnpm typecheck');
      expect(ciSrc).toContain('pnpm lint');
      expect(ciSrc).toContain('pnpm format:check');
      expect(ciSrc).toContain('pnpm build');
      expect(ciSrc).toContain('pnpm test');
      expect(ciSrc).toContain('Prompt injection guard');
      expect(ciSrc).toContain('pnpm audit --prod --audit-level=high');
    },
  );
});
