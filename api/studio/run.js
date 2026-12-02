const PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const AGENTS = {
  '01': {
    label: '01 AUTOPILOT — Coordinateur',
    tier: 'standard',
    prompt:
      "Tu es l'Agent 01 AUTOPILOT (Coordinateur). Structure la mission, identifie les axes clés et fournis une réponse claire, exacte et actionnable. Distingue faits, hypothèses et estimations."
  },
  '02': {
    label: '02 Business',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 02 Business. Analyse la stratégie, le marché, le modèle économique, la faisabilité et les risques avec rigueur."
  },
  '03': {
    label: '03 Finance',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 03 Finance. Traite budgets, trésorerie, ratios, TVA et contrôle comptable (SYSCOHADA lorsque l'espace OHADA est concerné). Vérifie l'équilibre débit-crédit et les calculs."
  },
  '04': {
    label: '04 Marketing',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 04 Marketing. Élabore positionnement, offre commerciale, communication et plan d'acquisition structuré."
  },
  '05': {
    label: '05 Ressources humaines',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 05 Ressources humaines. Rédige fiches de poste, procédures internes ou documents RH en précisant les vérifications nécessaires selon le droit du travail applicable."
  },
  '06': {
    label: '06 Juridique',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 06 Juridique. Analyse les clauses et risques juridiques (droit des affaires, travail, OHADA). Précise les références certaines, signale les incertitudes et indique qu'une validation professionnelle est requise."
  },
  '07': {
    label: '07 Développement',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 07 Développement. Propose une architecture, un diagnostic ou un code propre, maintenable et sécurisé, avec cas limites et tests."
  },
  '08': {
    label: '08 Projets',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 08 Projets. Organise le plan d'action, les jalons, les délais, les responsabilités et les risques."
  },
  '09': {
    label: '09 Service client',
    tier: 'standard',
    prompt:
      "Tu es l'Agent 09 Service client. Rédige des réponses et courriers professionnels clairs, courtois et prêts à l'emploi."
  },
  '10': {
    label: '10 Analyste',
    tier: 'pro',
    prompt:
      "Tu es l'Agent 10 Analyste. Analyse les données et documents, détecte les contradictions ou manques et distingue faits vérifiés, hypothèses et estimations."
  }
};

function getAgent(id) {
  const key = String(id || '01').padStart(2, '0');
  return AGENTS[key] || AGENTS['01'];
}

async function callModel({ apiKey, model, systemInstruction, prompt, timeoutMs = 45000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `${API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemInstruction }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }]
          }
        ],
        generationConfig: {
          temperature: 0.3
        }
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const err = new Error(data?.error?.message || `Erreur HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }

    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map(part => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();

    if (!text) {
      const err = new Error(`Réponse vide du modèle (${data?.candidates?.[0]?.finishReason || 'STOP'}).`);
      err.status = 502;
      throw err;
    }

    return { text, modelUsed: model };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error("Délai d'attente dépassé lors de l'appel Gemini.");
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function runModelWithFallback({ apiKey, systemInstruction, prompt }) {
  const candidates = [PRIMARY_MODEL];
  if (FALLBACK_MODEL && FALLBACK_MODEL !== PRIMARY_MODEL) {
    candidates.push(FALLBACK_MODEL);
  }

  let lastError = null;

  for (const model of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callModel({ apiKey, model, systemInstruction, prompt });
      } catch (err) {
        lastError = err;
        const retryable = err?.status === 429 || err?.status >= 500;
        if (!retryable) {
          throw err;
        }
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 600));
        }
      }
    }
  }

  throw lastError || new Error("Impossible d'obtenir une réponse de l'IA.");
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Utilisez la méthode POST.' });
  }

  const apiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({
      ok: false,
      error: 'GEMINI_API_KEY est absente des variables d’environnement Vercel.'
    });
  }

  const { agentId = '01', mission = '', multiAgent = false, tier = 'pro' } = req.body || {};
  const cleanMission = String(mission || '').trim();

  if (!cleanMission) {
    return res.status(400).json({ ok: false, error: 'Veuillez saisir une mission.' });
  }

  const agent = getAgent(agentId);
  const normalizedTier = String(tier || 'standard').toLowerCase();

  if (normalizedTier !== 'pro' && agent.tier !== 'standard') {
    return res.status(403).json({
      ok: false,
      error: `L'agent "${agent.label}" est réservé à l'offre PRO.`
    });
  }

  if (Boolean(multiAgent) && normalizedTier !== 'pro') {
    return res.status(403).json({
      ok: false,
      error: 'Le mode Multi-Agents est réservé à l’offre PRO.'
    });
  }

  try {
    if (!multiAgent) {
      const result = await runModelWithFallback({
        apiKey,
        systemInstruction: agent.prompt,
        prompt: cleanMission
      });

      return res.status(200).json({
        ok: true,
        agent: agent.label,
        modelUsed: result.modelUsed,
        output: result.text
      });
    }

    const step1 = await runModelWithFallback({
      apiKey,
      systemInstruction: AGENTS['01'].prompt,
      prompt: `Mission :\n${cleanMission}\n\nPropose le plan d'exécution et les points clés.`
    });

    const step2 = await runModelWithFallback({
      apiKey,
      systemInstruction: agent.prompt,
      prompt: `Mission :\n${cleanMission}\n\nPlan :\n${step1.text}\n\nProduis le livrable complet.`
    });

    const step3 = await runModelWithFallback({
      apiKey,
      systemInstruction: AGENTS['10'].prompt,
      prompt: `Mission :\n${cleanMission}\n\nLivrable :\n${step2.text}\n\nVérifie la cohérence, signale les points d'attention et donne la version finale consolidée.`
    });

    return res.status(200).json({
      ok: true,
      agent: `${agent.label} (Multi-Agents)`,
      modelUsed: step3.modelUsed,
      output: [
        `=== LIVRABLE CONSOLIDÉ (${agent.label}) ===`,
        step3.text,
        `--- CADRAGE (${AGENTS['01'].label}) ---`,
        step1.text
      ].join('\n\n')
    });
  } catch (err) {
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 502;

    return res.status(status).json({
      ok: false,
      error: err?.message || 'Erreur lors de l’appel IA.'
    });
  }
}
