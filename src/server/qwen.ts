import type { QwenBody } from "./hints";

/**
 * Qwen の公式 API（Alibaba Cloud Model Studio、OpenAI 互換の chat completions）のシンガポールの入口。
 * https://help.aliyun.com/en/model-studio/qwen-api-via-openai-chat-completions によれば、ワークスペースごとの
 * https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1 が勧められ、この旧い入口もそのまま使える。
 * ワークスペースの入口を使うときは QWEN_BASE_URL に置く。
 *
 * Cloudflare AI Gateway は Alibaba / Qwen を振り分け先に持たない
 * （https://developers.cloudflare.com/ai-gateway/usage/chat-completion/ ）ので、void/ai の ai.provider は使わず直接呼ぶ。
 */
export const QWEN_DEFAULT_BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";

export interface QwenOptions {
  /** QWEN_API_KEY。無ければ呼ぶたびに失敗する（Workers AI の無料枠の中だけで動かす運用）。 */
  apiKey: string | undefined;
  baseUrl?: string | undefined;
  fetch?: typeof fetch;
}

/** generateHints の qwen に渡す関数を作る。2xx 以外は例外にする。 */
export function createQwen(opts: QwenOptions): (body: QwenBody) => Promise<unknown> {
  const doFetch = opts.fetch ?? fetch;
  const base = (opts.baseUrl || QWEN_DEFAULT_BASE_URL).replace(/\/+$/, "");
  return async (body) => {
    if (!opts.apiKey) throw new Error("QWEN_API_KEY is not set");
    const res = await doFetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error(`qwen api ${res.status}`), { status: res.status });
    const json: unknown = await res.json();
    return json;
  };
}
