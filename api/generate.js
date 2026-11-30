
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Méthode non autorisée"
    });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();

  if (!apiKey) {
    return res.status(500).json({
      error: "Clé GEMINI_API_KEY absente dans Vercel."
    });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body || "{}")
      : (req.body || {});

    const prompt = String(body.prompt || "").trim();
    const systemInstruction = String(
      body.systemInstruction || ""
    ).trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Le contenu de la mission est vide."
      });
    }

    const model = "gemini-3.8-flash";

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: systemInstruction
            ? {
                parts: [{ text: systemInstruction }]
              }
            : undefined,

          contents: [
            {
              role: "user",
              parts: [{ text: prompt }]
            }
          ],

          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 8192
          }
        })
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || "Erreur API Gemini",
        code: data?.error?.status || "GEMINI_ERROR"
      });
    }

    const result = (
      data?.candidates?.[0]?.content?.parts || []
    )
      .map(part => part?.text || "")
      .filter(Boolean)
      .join("\n")
      .trim();

    if (!result) {
      return res.status(502).json({
        error: "Gemini n'a retourné aucun texte.",
        reason: data?.candidates?.[0]?.finishReason || "UNKNOWN"
      });
    }

    return res.status(200).json({
      result: result
    });

  } catch (err) {
    return res.status(500).json({
      error: err?.message || "Erreur interne du serveur IA."
    });
  }
}
