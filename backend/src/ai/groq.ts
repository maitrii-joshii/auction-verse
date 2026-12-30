/**
 * Minimal Groq client (OpenAI-compatible chat completions, §7.5, K7).
 *
 * The API key is optional: without it `available` is false and callers use their deterministic
 * fallbacks. Every call is bounded by `AI_TIMEOUT_MS`, and any error (timeout, 429, 5xx, malformed
 * body) resolves to `null` so an AI failure can never affect bidding or the seller flow.
 */

export type GroqContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | GroqContentPart[];
}

export interface GroqOptions {
  apiKey: string | undefined;
  baseUrl: string;
  timeoutMs: number;
}

export interface CompleteOptions {
  /** Ask for a JSON object (response_format=json_object) when the model supports it. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
}

export class GroqClient {
  constructor(private readonly opts: GroqOptions) {}

  get available(): boolean {
    return typeof this.opts.apiKey === 'string' && this.opts.apiKey.trim() !== '';
  }

  /** Returns the assistant text, or null when the key is missing or the call failed/timed out. */
  async complete(
    model: string,
    messages: GroqMessage[],
    options: CompleteOptions = {},
  ): Promise<string | null> {
    if (!this.available) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.opts.timeoutMs);
    try {
      const send = (useJson: boolean): Promise<Response> =>
        fetch(`${this.opts.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.opts.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: options.temperature ?? 0.2,
            max_tokens: options.maxTokens ?? 400,
            ...(useJson ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: controller.signal,
        });

      let res = await send(options.json === true);
      // Not every vision model supports JSON mode; retry once without it and let the parser
      // validate the answer (structured-output parsing is the real guarantee).
      if (!res.ok && options.json === true) res = await send(false);
      if (!res.ok) return null;
      const body = (await res.json()) as ChatCompletionResponse;
      const content = body.choices?.[0]?.message?.content;
      return typeof content === 'string' && content.trim() !== '' ? content : null;
    } catch {
      // Missing key, timeout, network error, rate limit, invalid JSON: callers fall back.
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
}
