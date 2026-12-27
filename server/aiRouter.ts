import express, { type Request, type Response, type Router } from 'express';
import { GoogleGenAI } from '@google/genai';

const AI_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

function getAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!cachedClient || cachedKey !== key) {
    cachedKey = key;
    cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

interface IncomingToolSpec {
  name: string;
  description?: string;
  permission?: string;
  inputSchema?: Record<string, unknown>;
}

interface PlanProposal {
  tool: string;
  args: Record<string, unknown>;
  reason: string;
}

interface PlanResponse {
  reply: string;
  actions: PlanProposal[];
}

export function createAiRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/status', (_req: Request, res: Response) => {
    const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
    res.json({
      configured,
      model: AI_MODEL,
      provider: 'Google Gemini Interactions API',
    });
  });

  router.post('/plan', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a nas variáveis de ambiente (Secrets) do ambiente para usar a IA real.',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      sceneSummary?: Record<string, unknown>;
      objects?: Array<Record<string, unknown>>;
      tools?: IncomingToolSpec[];
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Informe um comando ou pergunta para a IA.' });
      return;
    }
    if (prompt.length > 4000) {
      res.status(400).json({ error: 'Prompt muito longo (máximo de 4000 caracteres).' });
      return;
    }

    const tools = Array.isArray(body.tools) ? body.tools.slice(0, 40) : [];
    const allowedToolNames = new Set(tools.map((t) => String(t.name)));
    const objects = Array.isArray(body.objects) ? body.objects.slice(0, 60) : [];
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

    const toolsText = tools
      .map((t) => `- ${t.name} [${t.permission ?? 'scene:read'}]: ${t.description ?? ''} | schema=${JSON.stringify(t.inputSchema ?? {})}`)
      .join('\n');

    const historyText = history.length
      ? `\nHistórico recente:\n${history.map((h) => `${h.role === 'user' ? 'Usuário' : 'IA'}: ${String(h.text).slice(0, 500)}`).join('\n')}`
      : '';

    const systemInstruction = [
      'Você é o assistente técnico oficial integrado ao MCP da ORVIA ENGINE.',
      'Responda sempre em português claro, objetivo e profissional.',
      'Quando o usuário pedir uma alteração ou consulta na cena, proponha SOMENTE ferramentas que existam exatamente na lista de ferramentas MCP fornecidas.',
      'Use argumentos JSON válidos dentro de "argsJson" (string JSON representando o objeto de argumentos da ferramenta).',
      'Se o pedido for apenas uma dúvida conceitual ou não exigir alteração na cena, retorne "actions" como array vazio.',
      'Nunca invente ferramentas, objetos inexistentes ou dados fictícios.',
    ].join(' ');

    const userInput = [
      `Resumo da cena atual: ${JSON.stringify(body.sceneSummary ?? {})}`,
      `Objetos atuais (${objects.length}): ${JSON.stringify(objects)}`,
      `Ferramentas MCP disponíveis:\n${toolsText || '(nenhuma)'}`,
      historyText,
      `Solicitação do usuário: ${prompt}`,
    ].filter(Boolean).join('\n\n');

    try {
      const interaction = await ai.interactions.create({
        model: AI_MODEL,
        input: userInput,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: {
                type: 'string',
                description: 'Resposta clara e direta em português ao usuário.',
              },
              actions: {
                type: 'array',
                description: 'Lista opcional de chamadas de ferramentas MCP recomendadas para aprovação do usuário.',
                items: {
                  type: 'object',
                  properties: {
                    tool: { type: 'string', description: 'Nome exato da ferramenta MCP.' },
                    argsJson: { type: 'string', description: 'Objeto JSON serializado com os argumentos.' },
                    reason: { type: 'string', description: 'Explicação curta do que a ação fará.' },
                  },
                  required: ['tool', 'argsJson', 'reason'],
                },
              },
            },
            required: ['reply', 'actions'],
          },
        },
      });

      const rawText = interaction.output_text?.trim() || '{}';
      let parsed: { reply?: string; actions?: Array<{ tool?: string; argsJson?: string; args?: Record<string, unknown>; reason?: string }> };
      try {
        parsed = JSON.parse(rawText);
      } catch {
        res.json({ reply: rawText, actions: [] } satisfies PlanResponse);
        return;
      }

      const actions: PlanProposal[] = [];
      if (Array.isArray(parsed.actions)) {
        for (const a of parsed.actions.slice(0, 12)) {
          const toolName = String(a?.tool ?? '').trim();
          if (!toolName || !allowedToolNames.has(toolName)) continue;
          let parsedArgs: Record<string, unknown> = {};
          if (typeof a?.argsJson === 'string' && a.argsJson.trim()) {
            try {
              const obj = JSON.parse(a.argsJson);
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsedArgs = obj as Record<string, unknown>;
              }
            } catch {
              parsedArgs = {};
            }
          } else if (a?.args && typeof a.args === 'object' && !Array.isArray(a.args)) {
            parsedArgs = a.args;
          }
          actions.push({
            tool: toolName,
            args: parsedArgs,
            reason: String(a?.reason ?? 'Executar ação na cena').trim(),
          });
        }
      }

      res.json({
        reply: typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : 'Plano gerado com base no estado atual da cena.',
        actions,
      } satisfies PlanResponse);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha ao consultar a IA.';
      const status = /401|403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)
        ? 403
        : /429|RESOURCE_EXHAUSTED/i.test(msg)
          ? 429
          : 502;
      res.status(status).json({ error: msg });
    }
  });

  return router;
}
