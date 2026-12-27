import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  runInlineXmlVerification,
  runSyntheticVerification,
} from '../../core/engine/verifier.js';

const UI_HTML_PATH = join(process.cwd(), 'server', 'ui', 'result.html');

interface HarnessElement {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  value: string;
  disabled: boolean;
  attributes: Record<string, string>;
  children: HarnessElement[];
  options: HarnessElement[];
  parent: HarnessElement | null;
  listeners: Record<string, Array<(ev: unknown) => void>>;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  appendChild(child: HarnessElement): HarnessElement;
  prepend(child: HarnessElement): void;
  remove(): void;
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  dispatchEvent(ev: { type: string; preventDefault?: () => void }): void;
  getBoundingClientRect(): { width: number; height: number };
  innerHTML: string;
}

function createHarness(initialPrefersDark = false) {
  const byId = new Map<string, HarnessElement>();
  const postedMessages: Array<Record<string, unknown>> = [];
  const windowListeners: Record<string, Array<(ev: unknown) => void>> = {};

  function registerIdRecursive(node: HarnessElement) {
    if (node.id) byId.set(node.id, node);
    for (const c of node.children) registerIdRecursive(c);
  }

  function unregisterIdRecursive(node: HarnessElement) {
    if (node.id && byId.get(node.id) === node) byId.delete(node.id);
    for (const c of node.children) unregisterIdRecursive(c);
  }

  function makeElement(tagName: string, id = ''): HarnessElement {
    let innerHtmlVal = '';
    const node: HarnessElement = {
      tagName: tagName.toUpperCase(),
      id,
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      attributes: {},
      children: [],
      options: [],
      parent: null,
      listeners: {},
      setAttribute(name: string, value: string) {
        this.attributes[name] = value;
        if (name === 'id') {
          if (this.id && byId.get(this.id) === this) byId.delete(this.id);
          this.id = value;
          byId.set(value, this);
        } else if (name === 'class') {
          this.className = value;
        } else if (name === 'value') {
          this.value = value;
        }
      },
      getAttribute(name: string) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name)
          ? (this.attributes[name] ?? null)
          : null;
      },
      removeAttribute(name: string) {
        delete this.attributes[name];
      },
      appendChild(child: HarnessElement) {
        child.parent = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
          this.options.push(child);
          if (this.options.length === 1 && !this.value) {
            this.value = child.value;
          }
        }
        registerIdRecursive(child);
        return child;
      },
      prepend(child: HarnessElement) {
        child.parent = this;
        this.children.unshift(child);
        registerIdRecursive(child);
      },
      remove() {
        if (this.parent) {
          this.parent.children = this.parent.children.filter((c) => c !== this);
          if (this.parent.tagName === 'SELECT') {
            this.parent.options = this.parent.options.filter((c) => c !== this);
          }
          this.parent = null;
        }
        unregisterIdRecursive(this);
      },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = this.listeners[type] ?? [];
        list.push(fn);
        this.listeners[type] = list;
      },
      dispatchEvent(ev: { type: string; preventDefault?: () => void }) {
        const list = this.listeners[ev.type] ?? [];
        for (const fn of list) fn.call(this, ev);
      },
      getBoundingClientRect() {
        return { width: 640, height: 420 };
      },
      get innerHTML() {
        return innerHtmlVal;
      },
      set innerHTML(val: string) {
        innerHtmlVal = val;
        if (val === '') {
          for (const c of [...this.children]) unregisterIdRecursive(c);
          this.children = [];
          this.options = [];
        }
      },
    };
    if (id) byId.set(id, node);
    return node;
  }

  function collectText(node: HarnessElement): string {
    const parts: string[] = [];
    if (node.textContent) parts.push(node.textContent);
    for (const c of node.children) parts.push(collectText(c));
    return parts.join('\n');
  }

  function findAll(node: HarnessElement, pred: (el: HarnessElement) => boolean): HarnessElement[] {
    const found: HarnessElement[] = [];
    if (pred(node)) found.push(node);
    for (const c of node.children) {
      found.push(...findAll(c, pred));
    }
    return found;
  }

  const documentElement = makeElement('html');
  const shellEl = makeElement('main');
  shellEl.className = 'shell';
  const dataModeEl = makeElement('span', 'data-mode');
  const statusBadgeEl = makeElement('span', 'status-badge');
  const themeToggleEl = makeElement('button', 'theme-toggle');
  const caseSelectEl = makeElement('select', 'case-select');
  caseSelectEl.appendChild(Object.assign(makeElement('option'), { value: 'inv01-gecs-with-geps-fail', textContent: '読み込み中...' }));
  const btnRerunEl = makeElement('button', 'btn-rerun');
  btnRerunEl.textContent = '再検証';
  const btnFixEl = makeElement('button', 'btn-fix');
  btnFixEl.textContent = '修正例を比較';
  btnFixEl.disabled = true;
  const metaRunIdEl = makeElement('div', 'meta-run-id');
  const metaAsOfEl = makeElement('div', 'meta-as-of');
  const metaRuleVerEl = makeElement('div', 'meta-rule-ver');
  const metaLlmExitEl = makeElement('div', 'meta-llm-exit');
  const contentEl = makeElement('div', 'content');

  shellEl.appendChild(dataModeEl);
  shellEl.appendChild(statusBadgeEl);
  shellEl.appendChild(themeToggleEl);
  shellEl.appendChild(caseSelectEl);
  shellEl.appendChild(btnRerunEl);
  shellEl.appendChild(btnFixEl);
  shellEl.appendChild(metaRunIdEl);
  shellEl.appendChild(metaAsOfEl);
  shellEl.appendChild(metaRuleVerEl);
  shellEl.appendChild(metaLlmExitEl);
  shellEl.appendChild(contentEl);
  documentElement.appendChild(shellEl);

  const documentMock = {
    documentElement,
    getElementById(id: string) {
      return byId.get(id) ?? null;
    },
    createElement(tag: string) {
      return makeElement(tag);
    },
    createTextNode(text: string) {
      const t = makeElement('#text');
      t.textContent = text;
      return t;
    },
    querySelector(sel: string) {
      if (sel === '.shell') return shellEl;
      return null;
    },
  };

  const windowMock: Record<string, unknown> = {
    parent: {
      postMessage(msg: Record<string, unknown>) {
        postedMessages.push(msg);
      },
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = windowListeners[type] ?? [];
      list.push(fn);
      windowListeners[type] = list;
    },
    matchMedia() {
      return { matches: initialPrefersDark };
    },
  };

  const html = readFileSync(UI_HTML_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  if (!scriptMatch?.[1]) {
    throw new Error('Could not extract inline <script> from server/ui/result.html');
  }

  const context = vm.createContext({
    window: windowMock,
    document: documentMock,
    console,
  });
  vm.runInContext(scriptMatch[1], context, { filename: 'server/ui/result.html' });

  function postFromHost(data: unknown) {
    const list = windowListeners.message ?? [];
    for (const fn of list) fn({ data });
  }

  function postWindowEvent(type: string, ev: unknown = { type }) {
    const list = windowListeners[type] ?? [];
    for (const fn of list) fn(ev);
  }

  return {
    documentElement,
    byId,
    postedMessages,
    postFromHost,
    postWindowEvent,
    collectAllText: () => collectText(shellEl),
    findAll: (pred: (el: HarnessElement) => boolean) => findAll(shellEl, pred),
    getElement: (id: string) => {
      const found = byId.get(id);
      if (!found) throw new Error(`Element #${id} not found`);
      return found;
    },
  };
}

describe('MCP Apps inline UI runtime execution (server/ui/result.html)', () => {
  it('completes ui/initialize handshake (2026-01-26, appCapabilities) -> theme -> ui/notifications/initialized', () => {
    const h = createHarness();
    expect(h.postedMessages.length).toBe(1);
    const initMsg = h.postedMessages[0]!;
    expect(initMsg.jsonrpc).toBe('2.0');
    expect(initMsg.method).toBe('ui/initialize');
    const initParams = initMsg.params as {
      protocolVersion: string;
      appCapabilities: Record<string, unknown>;
      appInfo: { name: string; version: string };
    };
    expect(initParams.protocolVersion).toBe('2026-01-26');
    expect(initParams.appCapabilities).toEqual({});
    expect(initParams.appInfo.version).toBe('0.6.2');

    h.postFromHost({
      jsonrpc: '2.0',
      id: initMsg.id,
      result: { hostContext: { theme: 'dark' } },
    });

    expect(h.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(h.postedMessages.some((m) => m.method === 'ui/notifications/initialized')).toBe(true);
  });

  it('renders all 13 required fields from real FAIL output and blocks unsafe XSS / non-https URLs', () => {
    const h = createHarness();
    const failReport = runSyntheticVerification(['inv01-gecs-with-geps-fail'], undefined, {
      run_id: 'run-ui-test-001',
    });

    // Inject malicious payload text + javascript: URL into a cloned copy to prove escaping & URL gate
    const tamperedReport = structuredClone(failReport);
    tamperedReport.results[0]!.reason += ' <img src=x onerror=alert(1)>';
    tamperedReport.results[0]!.citation.source_url = 'javascript:alert(1)';

    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });

    const allText = h.collectAllText();
    expect(h.getElement('status-badge').textContent).toBe('FAIL（仕様違反）'); // 1. Verification Status
    expect(allText).toContain(failReport.results[0]!.target_label); // 2. 検証対象
    expect(allText).toContain('JP-INV-01-GECS'); // 3. 規則ID
    expect(allText).toContain(failReport.results[0]!.expected_summary); // 4. 期待値
    expect(allText).toContain(failReport.results[0]!.actual_summary); // 5. 実際の値
    expect(allText).toContain('理由:'); // 6. 不一致の理由
    expect(allText).toContain('公式根拠'); // 7. 公式根拠
    expect(h.getElement('meta-as-of').textContent).toBe(failReport.data_as_of); // 8. データ基準日
    expect(h.getElement('meta-rule-ver').textContent).toBe(`v${failReport.rule_set_version}`); // 9. 規則バージョン
    expect(h.getElement('meta-run-id').textContent).toBe('run-ui-test-001'); // 10. 実行ID
    expect(allText).toContain('修正例との比較'); // 11. 修正例との比較
    expect(h.getElement('btn-rerun').textContent).toBe('再検証'); // 12. 再検証ボタン
    expect(allText).toContain('未検証の範囲'); // 13. 未検証の範囲

    // Valid https citation link dispatches ui/open-link and calls preventDefault()
    const validLinks = h.findAll((el) => el.tagName === 'A');
    expect(validLinks.length).toBeGreaterThanOrEqual(1);
    let prevented = false;
    validLinks[0]!.dispatchEvent({
      type: 'click',
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    const openLinkMsg = h.postedMessages.find((m) => m.method === 'ui/open-link');
    expect(openLinkMsg).toBeDefined();
    expect((openLinkMsg?.params as { url: string }).url).toMatch(/^https:\/\//);

    // Unsafe javascript: URL must NOT produce href attribute or ui/open-link message
    const countBefore = h.postedMessages.filter((m) => m.method === 'ui/open-link').length;
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: tamperedReport },
    });
    expect(h.findAll((el) => el.tagName === 'IMG').length).toBe(0);
    const unsafeLinks = h.findAll((el) => el.tagName === 'A');
    expect(unsafeLinks[0]?.getAttribute('href')).toBeNull();
    let blockedPrevented = false;
    unsafeLinks[0]?.dispatchEvent({
      type: 'click',
      preventDefault: () => {
        blockedPrevented = true;
      },
    });
    expect(blockedPrevented).toBe(true);
    expect(h.postedMessages.filter((m) => m.method === 'ui/open-link').length).toBe(countBefore);
  });

  it('transitions FAIL -> PASS via interactive 修正例を比較 and 再検証 tools/call roundtrips', () => {
    const h = createHarness();
    const failReport = runSyntheticVerification(['inv01-gecs-with-geps-fail']);
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    expect(h.getElement('status-badge').textContent).toBe('FAIL（仕様違反）');
    expect(h.getElement('btn-fix').disabled).toBe(false);

    // Click "修正例を比較"
    h.getElement('btn-fix').dispatchEvent({ type: 'click' });
    expect(h.getElement('btn-rerun').disabled).toBe(true);
    expect(h.getElement('btn-fix').disabled).toBe(true);

    const fixCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(fixCall).toBeDefined();
    expect(fixCall.params).toEqual({
      name: 'takumi_verify_case',
      arguments: {
        case_id: 'inv01-gecs-fixed-pass',
      },
    });

    const passReport = runSyntheticVerification(['inv01-gecs-fixed-pass']);
    h.postFromHost({
      jsonrpc: '2.0',
      id: fixCall.id,
      result: { structuredContent: passReport },
    });

    expect(h.getElement('status-badge').textContent).toBe('PASS（合格）');
    expect(h.getElement('btn-rerun').disabled).toBe(false);
    expect(h.collectAllText()).toContain('FAIL → PASS');
    expect(h.collectAllText()).toContain('解消');
    expect(h.collectAllText()).toContain('元の比較元（inv01-gecs-with-geps-fail）を再検証');
    expect(h.collectAllText()).not.toContain('PASS → FAIL');

    // Click "再検証"
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const rerunCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(rerunCall.id).not.toBe(fixCall.id);
    expect((rerunCall.params as { name: string; arguments: { case_id: string } }).arguments.case_id).toBe(
      'inv01-gecs-fixed-pass',
    );
  });

  it('handles host-context-changed theme updates, tool-cancelled, and RPC error recovery', () => {
    const h = createHarness();
    const failReport = runSyntheticVerification(['inv01-gecs-with-geps-fail']);
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });

    // Dynamic theme switching
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'light' },
    });
    expect(h.documentElement.getAttribute('data-theme')).toBe('light');

    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'dark' },
    });
    expect(h.documentElement.getAttribute('data-theme')).toBe('dark');

    // Nested hostContext.theme format (SEP-1865)
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { hostContext: { theme: 'light' } },
    });
    expect(h.documentElement.getAttribute('data-theme')).toBe('light');

    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { hostContext: { theme: 'dark' } },
    });
    expect(h.documentElement.getAttribute('data-theme')).toBe('dark');

    // Start a call and cancel it; late response for cancelled call must be ignored
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const cancelledCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(h.getElement('btn-rerun').disabled).toBe(true);
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-cancelled',
      params: { reason: 'user aborted' },
    });
    expect(h.getElement('btn-rerun').disabled).toBe(false);
    expect(h.getElement('takumi-notice').getAttribute('role')).toBe('alert');
    expect(h.getElement('takumi-notice').textContent).toContain('user aborted');

    const passReport = runSyntheticVerification(['inv01-gecs-fixed-pass']);
    h.postFromHost({
      jsonrpc: '2.0',
      id: cancelledCall.id,
      result: { structuredContent: passReport },
    });
    // Must NOT have overwritten the FAIL badge with the cancelled late response
    expect(h.getElement('status-badge').textContent).toBe('FAIL（仕様違反）');

    // Verify select options refresh even when available_cases length equals initial placeholder length (1)
    const singleCaseReport = structuredClone(failReport);
    singleCaseReport.available_cases = [
      {
        case_id: 'inv01-gecs-with-geps-fail',
        label: '単一ケース更新済みラベル',
        profile: 'jp-invoice',
        description: 'test',
        is_fix_example: false,
      },
    ];
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: singleCaseReport },
    });
    expect(h.getElement('case-select').options[0]?.textContent).toBe('単一ケース更新済みラベル');

    // Verify forward comparison updates summary & clears resolved when fresh server status differs
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    h.getElement('btn-fix').dispatchEvent({ type: 'click' });
    const mismatchCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    const driftedFixReport = structuredClone(passReport);
    driftedFixReport.overall_status = 'REVIEW';
    driftedFixReport.results[0]!.status = 'REVIEW';
    h.postFromHost({
      jsonrpc: '2.0',
      id: mismatchCall.id,
      result: { structuredContent: driftedFixReport },
    });
    expect(h.collectAllText()).toContain('FAIL → REVIEW');
    expect(h.collectAllText()).toContain('再検証結果に基づき更新');
    expect(h.collectAllText()).not.toContain('解消した差分: 1件');

    // Start a call and receive JSON-RPC error
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const errCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    h.postFromHost({
      jsonrpc: '2.0',
      id: errCall.id,
      error: { message: 'server boom' },
    });
    expect(h.getElement('btn-rerun').disabled).toBe(false);
    expect(h.getElement('takumi-notice').textContent).toContain('server boom');

    // Receive tool-result with isError: true
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { isError: true },
    });
    expect(h.getElement('btn-rerun').disabled).toBe(false);
    expect(h.getElement('takumi-notice').textContent).toContain('エラー');
  });

  it('keeps badges unwrapped, stacks select on narrow screens, and notifies size-changed on resize', () => {
    const html = readFileSync(UI_HTML_PATH, 'utf8');
    expect(html).toContain('white-space: nowrap;');
    expect(html).toContain('flex-shrink: 0;');
    expect(html).toContain('flex-wrap: wrap;');
    expect(html).toContain('.controls select { flex: 1 1 100%; width: 100%; }');

    const h = createHarness(false);
    const initMsg = h.postedMessages.find((m) => m.method === 'ui/initialize')!;
    h.postFromHost({
      jsonrpc: '2.0',
      id: initMsg.id,
      result: { protocolVersion: '2026-01-26', hostContext: { theme: 'light' } },
    });

    const beforeCount = h.postedMessages.filter(
      (m) => m.method === 'ui/notifications/size-changed',
    ).length;
    h.postWindowEvent('resize');
    const afterCount = h.postedMessages.filter(
      (m) => m.method === 'ui/notifications/size-changed',
    ).length;
    expect(afterCount).toBe(beforeCount + 1);
  });

  it('renders inline XML FAIL and XXE ERROR reports cleanly without suggested fix button crashes', () => {
    const xmlDir = join(process.cwd(), 'examples', 'jp-invoice', 'xml');
    const failReport = runInlineXmlVerification({
      xml: readFileSync(join(xmlDir, 'gecs-with-geps-fail.xml'), 'utf8'),
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });
    const errReport = runInlineXmlVerification({
      xml: readFileSync(join(xmlDir, 'xxe-doctype-error.xml'), 'utf8'),
      buyer_designated_destination: 'GEPS',
    });

    const h = createHarness(false);
    const initMsg = h.postedMessages.find((m) => m.method === 'ui/initialize')!;
    h.postFromHost({
      jsonrpc: '2.0',
      id: initMsg.id,
      result: { protocolVersion: '2026-01-26', hostContext: { theme: 'light' } },
    });

    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    expect(h.getElement('status-badge').textContent).toContain('FAIL');
    const failText = h.collectAllText();
    expect(failReport.results[0]?.citation.source_url).toContain('gecs.mlit.go.jp');
    expect(failText).toContain('JP-INV-01-GECS');
    expect(failText).toContain('IBT-010');
    expect(failText).toContain('国土交通省 電子契約システム');
    expect(failText).toContain('[原典を開く]');
    expect(failText).toContain('未検証の範囲');
    expect(h.getElement('btn-fix').disabled).toBe(true);

    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: errReport },
    });
    expect(h.getElement('status-badge').textContent).toContain('ERROR');
    const errText = h.collectAllText();
    expect(errText).toContain('XML_XXE_FORBIDDEN');
    expect(errText).toContain('JP-INV-01-PINT');
    expect(h.getElement('btn-fix').disabled).toBe(true);
  });

  it('responds to ping and ui/resource-teardown (clearing pending requests)', () => {
    const h = createHarness(false);
    const initMsg = h.postedMessages.find((m) => m.method === 'ui/initialize')!;
    h.postFromHost({
      jsonrpc: '2.0',
      id: initMsg.id,
      result: { protocolVersion: '2026-01-26', hostContext: { theme: 'light' } },
    });

    // Respond to ping
    h.postFromHost({ jsonrpc: '2.0', id: 901, method: 'ping', params: {} });
    expect(h.postedMessages).toContainEqual({ jsonrpc: '2.0', id: 901, result: {} });

    // Start an in-flight tools/call
    const failReport = runSyntheticVerification(['inv01-gecs-with-geps-fail']);
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const inFlightCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(h.getElement('btn-rerun').disabled).toBe(true);

    // Teardown responds with {} and clears pending request tracking
    h.postFromHost({ jsonrpc: '2.0', id: 902, method: 'ui/resource-teardown', params: {} });
    expect(h.postedMessages).toContainEqual({ jsonrpc: '2.0', id: 902, result: {} });

    // Teardown without id does not post a bogus response
    const countAfterTeardown = h.postedMessages.length;
    h.postFromHost({ jsonrpc: '2.0', method: 'ui/resource-teardown', params: {} });
    expect(h.postedMessages.length).toBe(countAfterTeardown);

    // Late response for torn-down call must be ignored
    const passReport = runSyntheticVerification(['inv01-gecs-fixed-pass']);
    h.postFromHost({
      jsonrpc: '2.0',
      id: inFlightCall.id,
      result: { structuredContent: passReport },
    });
    expect(h.getElement('status-badge').textContent).toBe('FAIL（仕様違反）');
  });

  it('reruns inline-xml via takumi_verify_xml when tool-input is present and shows safe notice otherwise', () => {
    const xmlDir = join(process.cwd(), 'examples', 'jp-invoice', 'xml');
    const failXml = readFileSync(join(xmlDir, 'gecs-with-geps-fail.xml'), 'utf8');
    const failReport = runInlineXmlVerification({
      xml: failXml,
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });

    const h = createHarness(false);
    const initMsg = h.postedMessages.find((m) => m.method === 'ui/initialize')!;
    h.postFromHost({
      jsonrpc: '2.0',
      id: initMsg.id,
      result: { protocolVersion: '2026-01-26', hostContext: { theme: 'light' } },
    });

    // Render inline-xml report WITHOUT prior tool-input
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    const select = h.getElement('case-select');
    expect(select.value).toBe('inline-xml');
    expect(select.options[0]?.value).toBe('inline-xml');
    expect(select.options[0]?.textContent).toContain('インラインXML検証結果');

    // Selecting 'inline-xml' in change event must be ignored
    const toolCallsBefore = h.postedMessages.filter((m) => m.method === 'tools/call').length;
    select.dispatchEvent({ type: 'change' });
    expect(h.postedMessages.filter((m) => m.method === 'tools/call').length).toBe(toolCallsBefore);

    // Clicking rerun without tool-input must show safe notice and NEVER call takumi_verify_case('inline-xml')
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    expect(h.postedMessages.filter((m) => m.method === 'tools/call').length).toBe(toolCallsBefore);
    expect(h.getElement('takumi-notice').textContent).toContain('takumi_verify_xml');

    // Deliver ui/notifications/tool-input with valid VerifyXmlInput fields + extra unexpected key
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: {
        arguments: {
          xml: failXml,
          buyer_designated_destination: 'GECS',
          expected_id: '123456789',
          spec_version: '1.2.0',
          rounding_mode: 'round_half_up',
          data_as_of: '2026-10-01',
          unexpected_extra_field: 'should-not-be-copied',
        },
      },
    });

    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const rerunCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(rerunCall.params).toEqual({
      name: 'takumi_verify_xml',
      arguments: {
        xml: failXml,
        buyer_designated_destination: 'GECS',
        expected_id: '123456789',
        spec_version: '1.2.0',
        rounding_mode: 'round_half_up',
        data_as_of: '2026-10-01',
      },
    });
    expect(h.getElement('btn-rerun').disabled).toBe(true);

    // Resolve the inline XML rerun
    const passXml = readFileSync(join(xmlDir, 'geps-valid.xml'), 'utf8');
    const passReport = runInlineXmlVerification({
      xml: passXml,
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    h.postFromHost({
      jsonrpc: '2.0',
      id: rerunCall.id,
      result: { structuredContent: passReport },
    });
    expect(h.getElement('status-badge').textContent).toContain('PASS');
    expect(h.getElement('btn-rerun').disabled).toBe(false);

    // Switching dropdown to a synthetic case clears lastInlineXmlArgs and calls takumi_verify_case
    select.value = 'inv01-gecs-with-geps-fail';
    select.dispatchEvent({ type: 'change' });
    const synthCall = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(synthCall.params).toEqual({
      name: 'takumi_verify_case',
      arguments: { case_id: 'inv01-gecs-with-geps-fail' },
    });

    // If an inline-xml report renders again without fresh tool-input, rerun falls back to notice
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    const callsBeforeFallback = h.postedMessages.filter((m) => m.method === 'tools/call').length;
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    expect(h.postedMessages.filter((m) => m.method === 'tools/call').length).toBe(
      callsBeforeFallback,
    );
    expect(h.getElement('takumi-notice').textContent).toContain('takumi_verify_xml');

    // tool-input with case_id also resets lastInlineXmlArgs
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: { arguments: { xml: failXml, buyer_designated_destination: 'GECS' } },
    });
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: { arguments: { case_id: 'inv01-gecs-fixed-pass' } },
    });
    const callsBeforeResetFallback = h.postedMessages.filter((m) => m.method === 'tools/call').length;
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    expect(h.postedMessages.filter((m) => m.method === 'tools/call').length).toBe(
      callsBeforeResetFallback,
    );
  });

  it('capability-gates the 結果をチャットに添付 (ui/update-model-context) button', () => {
    const failReport = runSyntheticVerification(['inv01-gecs-with-geps-fail']);

    // Without updateModelContext capability: button must NOT be rendered
    const hWithout = createHarness(false);
    const initWithout = hWithout.postedMessages.find((m) => m.method === 'ui/initialize')!;
    hWithout.postFromHost({
      jsonrpc: '2.0',
      id: initWithout.id,
      result: {
        protocolVersion: '2026-01-26',
        hostContext: { theme: 'light' },
        hostCapabilities: {},
      },
    });
    hWithout.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });
    expect(hWithout.byId.get('btn-attach-context')).toBeUndefined();
    expect(hWithout.collectAllText()).not.toContain('結果をチャットに添付');

    // With updateModelContext capability: button renders and sends ui/update-model-context
    const hWith = createHarness(false);
    const initWith = hWith.postedMessages.find((m) => m.method === 'ui/initialize')!;
    hWith.postFromHost({
      jsonrpc: '2.0',
      id: initWith.id,
      result: {
        protocolVersion: '2026-01-26',
        hostContext: { theme: 'dark' },
        hostCapabilities: { updateModelContext: { text: {} } },
      },
    });
    hWith.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: failReport },
    });

    const attachBtn = hWith.getElement('btn-attach-context');
    expect(attachBtn.textContent).toBe('結果をチャットに添付');

    attachBtn.dispatchEvent({ type: 'click' });
    const ctxReq = [...hWith.postedMessages]
      .reverse()
      .find((m) => m.method === 'ui/update-model-context')!;
    expect(ctxReq).toBeDefined();
    const ctxParams = ctxReq.params as {
      content: Array<{
        type: string;
        text: string;
        _meta: { 'com.google.antigravity/ui': { label: string } };
      }>;
    };
    expect(ctxParams.content.length).toBe(1);
    const block = ctxParams.content[0]!;
    expect(block.type).toBe('text');
    expect(block.text).toContain('FAIL');
    expect(block.text).toContain('JP-INV-01-GECS');
    expect(block.text).toContain(failReport.results[0]!.expected_summary);
    expect(block.text).toContain(failReport.results[0]!.actual_summary);
    expect(block.text).toContain('https://');
    expect(block.text).toContain('未検証の範囲');
    expect(block._meta['com.google.antigravity/ui'].label).toBe(
      'Takumi Loop: JP-INV-01-GECS [FAIL]',
    );

    // Confirmation notice on success
    hWith.postFromHost({ jsonrpc: '2.0', id: ctxReq.id, result: {} });
    expect(hWith.getElement('takumi-notice').textContent).toContain('添付');

    // Error notice on failure
    attachBtn.dispatchEvent({ type: 'click' });
    const ctxReqErr = [...hWith.postedMessages]
      .reverse()
      .find((m) => m.method === 'ui/update-model-context')!;
    hWith.postFromHost({
      jsonrpc: '2.0',
      id: ctxReqErr.id,
      error: { message: 'context denied' },
    });
    expect(hWith.getElement('takumi-notice').textContent).toContain('context denied');
  });

  it('preserves v0.6.1 inline XML options (issuer_entity_type, check_t_number, schematron) on rerun', () => {
    const h = createHarness();
    const xmlPayload = '<Invoice><cbc:ID>1</cbc:ID></Invoice>';
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: {
        arguments: {
          xml: xmlPayload,
          buyer_designated_destination: 'GEPS',
          issuer_entity_type: 'corporation',
          check_t_number: true,
          schematron: true,
        },
      },
    });
    const report = runSyntheticVerification(['inv01-gecs-fixed-pass']);
    h.postFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        structuredContent: {
          ...report,
          target_commit_sha: 'inline-xml',
          results: report.results.map((r) => ({ ...r, case_id: 'inline-xml' })),
        },
      },
    });
    const selectEl = h.getElement('case-select');
    selectEl.value = 'inline-xml';
    h.getElement('btn-rerun').dispatchEvent({ type: 'click' });
    const rerunReq = [...h.postedMessages].reverse().find((m) => m.method === 'tools/call')!;
    expect(rerunReq).toBeDefined();
    const params = rerunReq.params as { name: string; arguments: Record<string, unknown> };
    expect(params.name).toBe('takumi_verify_xml');
    expect(params.arguments).toMatchObject({
      xml: xmlPayload,
      buyer_designated_destination: 'GEPS',
      issuer_entity_type: 'corporation',
      check_t_number: true,
      schematron: true,
    });
  });
});
