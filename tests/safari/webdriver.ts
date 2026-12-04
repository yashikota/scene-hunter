// 本物の Safari を safaridriver（W3C WebDriver）で動かす小さなクライアント。
// Playwright は Safari そのものを動かせない（同梱の WebKit だけを動かす）ので、
// テストの実行・待ち合わせ・レポートは Playwright Test に任せ、ブラウザの操作だけをここで WebDriver に送る。

const ELEMENT = "element-6066-11e4-a52f-4f8c75cd3d1f";

export type ElementRef = Record<string, string>;

/** 要素の id。W3C の鍵（ELEMENT）で返すはずだが、古い "ELEMENT" の鍵で返す実装もあるので両方を見る。 */
function elementId(el: ElementRef): string {
  const id = el[ELEMENT] ?? el.ELEMENT ?? Object.values(el)[0];
  if (!id) throw new Error(`not a WebDriver element: ${JSON.stringify(el)}`);
  return id;
}

class WebDriverError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

/** 要素が作り直された・まだない・まだ押せない、といった待てば直るエラー。 */
const RETRYABLE = new Set([
  "stale element reference",
  "no such element",
  "element not interactable",
  "element click intercepted",
  // Safari はこの短い名前で返す
  "click intercepted",
]);

export class SafariSession {
  private readonly base: string;
  readonly id: string;
  readonly capabilities: Record<string, unknown>;

  private constructor(base: string, id: string, capabilities: Record<string, unknown>) {
    this.base = base;
    this.id = id;
    this.capabilities = capabilities;
  }

  static async start(base = "http://localhost:4444"): Promise<SafariSession> {
    const res = await call(base, "POST", "/session", {
      capabilities: { alwaysMatch: { browserName: "safari" } },
    });
    const { sessionId, capabilities } = res as {
      sessionId: string;
      capabilities: Record<string, unknown>;
    };
    const session = new SafariSession(base, sessionId, capabilities);
    await session.cmd("POST", "/timeouts", { script: 180_000, pageLoad: 60_000 });
    return session;
  }

  get browserVersion(): string {
    const version = this.capabilities.browserVersion;
    return typeof version === "string" ? version : "unknown";
  }

  private cmd(method: string, path: string, body?: unknown): Promise<unknown> {
    return call(this.base, method, `/session/${this.id}${path}`, body);
  }

  goto(url: string): Promise<unknown> {
    return this.cmd("POST", "/url", { url });
  }

  url(): Promise<string> {
    return this.cmd("GET", "/url") as Promise<string>;
  }

  /** ページで関数の本体を動かす（arguments で引数を受け取る）。 */
  exec<T = unknown>(script: string, ...args: unknown[]): Promise<T> {
    return this.cmd("POST", "/execute/sync", { script, args }) as Promise<T>;
  }

  /** 最後の引数のコールバックで値を返す非同期のスクリプト。 */
  execAsync<T = unknown>(script: string, ...args: unknown[]): Promise<T> {
    return this.cmd("POST", "/execute/async", { script, args }) as Promise<T>;
  }

  /**
   * 新しいタブを開いて切り替える。WebDriver の切り替えでタブは前面に出る。ウィンドウにすると、後ろに隠れた
   * GM のウィンドウでカメラが「起動しています」のまま進まなかったので、タブにする。
   */
  async newTab(): Promise<string> {
    const { handle } = (await this.cmd("POST", "/window/new", { type: "tab" })) as {
      handle: string;
    };
    await this.switchTo(handle);
    return handle;
  }

  async switchTo(handle: string): Promise<void> {
    await this.cmd("POST", "/window", { handle });
  }

  currentWindow(): Promise<string> {
    return this.cmd("GET", "/window") as Promise<string>;
  }

  windows(): Promise<string[]> {
    return this.cmd("GET", "/window/handles") as Promise<string[]>;
  }

  /** ネイティブのクリック（信頼されたイベント）で押す。 */
  async click(el: ElementRef): Promise<void> {
    // 固定のヘッダーやトーストに隠れて押せない（click intercepted）ことがあるので、画面の中央に寄せてから押す
    await this.exec("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", el);
    await this.cmd("POST", `/element/${elementId(el)}/click`, {});
  }

  async type(el: ElementRef, text: string): Promise<void> {
    await this.cmd("POST", `/element/${elementId(el)}/clear`, {});
    await this.cmd("POST", `/element/${elementId(el)}/value`, { text });
  }

  async screenshot(): Promise<Buffer> {
    const png = await this.cmd("GET", "/screenshot");
    if (typeof png !== "string") throw new TypeError("screenshot: not a base64 string");
    return Buffer.from(png, "base64");
  }

  async quit(): Promise<void> {
    await this.cmd("DELETE", "");
  }

  /**
   * fn が null / false / undefined 以外を返すまで繰り返す。待てば直る WebDriver のエラーは無視する。
   * 期限を過ぎたら最後のエラーか what を添えて失敗する。
   */
  async waitFor<T>(what: string, fn: () => Promise<T>, timeout = 30_000): Promise<NonNullable<T>> {
    const deadline = Date.now() + timeout;
    let last: WebDriverError | undefined;
    while (Date.now() < deadline) {
      try {
        const value = await fn();
        if (value !== null && value !== undefined && value !== false) return value;
      } catch (error) {
        if (!(error instanceof WebDriverError && RETRYABLE.has(error.code))) throw error;
        if (error.message !== last?.message)
          console.log(`[safari] retrying ${what}: ${error.message}`);
        last = error;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(
      `timed out after ${timeout}ms waiting for ${what}${last ? ` (${last.message})` : ""}`,
    );
  }

  /**
   * script（関数の本体）が返す要素を WebDriver の要素として受け取る。
   * Safari はスクリプトから返した要素への参照で操作すると no such element になることがあるので、
   * 一度だけ使う印（data 属性）を付けて、WebDriver の find で取り直す。
   */
  async findByScript(script: string, ...args: unknown[]): Promise<ElementRef[]> {
    const mark = `wd${Date.now()}${Math.random().toString(36).slice(2)}`;
    const count = await this.exec<number>(
      `const found = (function () { ${script} }).apply(null, arguments[0]);
       const list = found == null ? [] : Array.isArray(found) ? found : [found];
       list.forEach((el) => el.setAttribute("data-wd", arguments[1]));
       return list.length;`,
      args,
      mark,
    );
    if (count === 0) return [];
    return (await this.cmd("POST", "/elements", {
      using: "css selector",
      value: `[data-wd="${mark}"]`,
    })) as ElementRef[];
  }

  /** 見えていて押せる、名前が label に合うボタンを探す。 */
  findButton(label: string | RegExp): Promise<ElementRef | null> {
    const [source, flags] =
      typeof label === "string"
        ? [`^${label.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, ""]
        : [label.source, label.flags];
    return this.findByScript(
      `const re = new RegExp(arguments[0], arguments[1]);
       for (const b of document.querySelectorAll("button")) {
         const name = (b.getAttribute("aria-label") || b.innerText || "").trim();
         if (re.test(name) && !b.disabled && b.getClientRects().length > 0) return b;
       }
       return null;`,
      source,
      flags,
    ).then((els) => els[0] ?? null);
  }

  async clickButton(label: string | RegExp, timeout = 30_000): Promise<void> {
    await this.waitFor(
      `button ${label}`,
      async () => {
        const el = await this.findButton(label);
        if (!el) return null;
        await this.click(el);
        return true;
      },
      timeout,
    );
  }

  async fill(selector: string, text: string, timeout = 30_000): Promise<void> {
    await this.waitFor(
      `input ${selector}`,
      async () => {
        const el = await this.exec<ElementRef | null>(
          "return document.querySelector(arguments[0])",
          selector,
        );
        if (!el) return null;
        await this.type(el, text);
        return true;
      },
      timeout,
    );
  }

  bodyText(): Promise<string> {
    return this.exec<string>("return document.body ? document.body.innerText : ''");
  }

  async waitText(text: string | RegExp, timeout = 30_000): Promise<void> {
    await this.waitFor(
      `text ${text}`,
      async () => {
        const body = await this.bodyText();
        return typeof text === "string" ? body.includes(text) : text.test(body);
      },
      timeout,
    );
  }
}

async function call(base: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(base + path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(240_000),
  });
  const json = (await res.json().catch(() => ({}))) as { value?: unknown };
  const failure =
    json.value && typeof json.value === "object" && "error" in json.value
      ? (json.value as { error?: string; message?: string })
      : undefined;
  if (!res.ok || failure?.error) {
    throw new WebDriverError(
      failure?.error ?? `HTTP ${res.status}`,
      `${method} ${path.replace(/^\/session\/[^/]+/, "")} ${failure?.message ?? ""}`,
    );
  }
  return json.value;
}
