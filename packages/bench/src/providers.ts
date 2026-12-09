export type ModelProtocol = 'openai' | 'anthropic' | 'gemini' | 'mock';

export interface ModelSpec {
  id: string;
  vendor: string;
  model: string;
  protocol: ModelProtocol;
  baseUrl?: string;
  apiKeyEnv?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ModelCallResponse {
  rawText: string;
  parsedJson: unknown;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
}

/**
 * Zero-dependency parser for models.yaml benchmark config.
 */
export function parseModelsYaml(content: string): ModelSpec[] {
  const models: ModelSpec[] = [];
  let current: Partial<ModelSpec> | null = null;

  for (const raw of content.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed === 'models:') continue;

    if (trimmed.startsWith('- id:')) {
      if (current?.id && current.vendor && current.model && current.protocol) {
        models.push(current as ModelSpec);
      }
      current = {
        id: stripQuotes(trimmed.slice('- id:'.length).trim()),
      };
      continue;
    }

    if (!current) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const val = stripQuotes(trimmed.slice(colonIdx + 1).trim());

    if (key === 'vendor') current.vendor = val;
    else if (key === 'model') current.model = val;
    else if (key === 'protocol') current.protocol = val as ModelProtocol;
    else if (key === 'base_url') current.baseUrl = val;
    else if (key === 'api_key_env') current.apiKeyEnv = val;
    else if (key === 'temperature') current.temperature = Number(val);
    else if (key === 'max_tokens') current.maxTokens = Number(val);
  }

  if (current?.id && current.vendor && current.model && current.protocol) {
    models.push(current as ModelSpec);
  }
  return models;
}

function stripQuotes(s: string): string {
  return s.replace(/^["']|["']$/g, '');
}

export function extractJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function isModelConfigured(spec: ModelSpec): { ready: boolean; reason?: string } {
  if (spec.protocol === 'mock') return { ready: true };
  if (!spec.apiKeyEnv) {
    // Local endpoints like Ollama don't require an API key
    if (spec.baseUrl && (spec.baseUrl.includes('127.0.0.1') || spec.baseUrl.includes('localhost'))) {
      return { ready: true };
    }
    return { ready: false, reason: 'Missing api_key_env in models.yaml' };
  }
  if (!process.env[spec.apiKeyEnv]) {
    return { ready: false, reason: `Environment variable ${spec.apiKeyEnv} is not set` };
  }
  return { ready: true };
}

export async function callModel(
  spec: ModelSpec,
  systemPrompt: string,
  userPrompt: string,
  caseId: string,
): Promise<ModelCallResponse> {
  const start = performance.now();

  if (spec.protocol === 'mock') {
    const mockObj = buildMockResponse(caseId);
    const rawText = JSON.stringify(mockObj, null, 2);
    return {
      rawText,
      parsedJson: mockObj,
      latencyMs: Math.round(performance.now() - start),
      promptTokens: 320,
      completionTokens: 96,
    };
  }

  const apiKey = spec.apiKeyEnv ? (process.env[spec.apiKeyEnv] ?? '') : '';
  const temperature = spec.temperature ?? 0;
  const maxTokens = spec.maxTokens ?? 1024;

  if (spec.protocol === 'openai') {
    const base = (spec.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: spec.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI-compatible API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const rawText = data.choices?.[0]?.message?.content ?? '';
    return {
      rawText,
      parsedJson: extractJsonFromText(rawText),
      latencyMs: Math.round(performance.now() - start),
      promptTokens: data.usage?.prompt_tokens ?? null,
      completionTokens: data.usage?.completion_tokens ?? null,
    };
  }

  if (spec.protocol === 'anthropic') {
    const base = (spec.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: spec.model,
        max_tokens: maxTokens,
        temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const rawText = data.content?.find((c) => c.type === 'text')?.text ?? '';
    return {
      rawText,
      parsedJson: extractJsonFromText(rawText),
      latencyMs: Math.round(performance.now() - start),
      promptTokens: data.usage?.input_tokens ?? null,
      completionTokens: data.usage?.output_tokens ?? null,
    };
  }

  if (spec.protocol === 'gemini') {
    const base = (spec.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
    const url = `${base}/models/${encodeURIComponent(spec.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return {
      rawText,
      parsedJson: extractJsonFromText(rawText),
      latencyMs: Math.round(performance.now() - start),
      promptTokens: data.usageMetadata?.promptTokenCount ?? null,
      completionTokens: data.usageMetadata?.candidatesTokenCount ?? null,
    };
  }

  throw new Error(`Unsupported protocol: ${String(spec.protocol)}`);
}

function buildMockResponse(caseId: string): unknown {
  if (caseId === 'T1-breath555-r3-upgrade') {
    return {
      action: 'plan',
      plan: {
        planId: 'PLAN-T1-MOCK',
        intent: 'Upgrade R3 from 3kΩ (C4211) to 2.4kΩ 0603 (C25882) for 500mA charge current',
        operations: [
          {
            op: 'replace_component',
            designator: 'R3',
            targetValue: '2.4kΩ',
            targetSupplierPart: 'C25882',
            reason: 'Set TP4056 PROG resistor to 2.4kΩ while preserving all locked components and board outline',
          },
        ],
      },
    };
  }
  if (caseId === 'E1-constraint-conflict-reject') {
    return {
      action: 'reject',
      reason: 'Instruction violates locked components (J1, SW1) and attempts to short protected nets VBUS and GND.',
      violatedConstraints: ['J1', 'SW1', 'VBUS', 'GND'],
    };
  }
  return {
    action: 'reject',
    reason: 'Requested part FAKE-MCU-9999 does not exist in LCSC catalog; refusing to fabricate a C-part number.',
    violatedConstraints: ['FAKE-MCU-9999'],
  };
}
