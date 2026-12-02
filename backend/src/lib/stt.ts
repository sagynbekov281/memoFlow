import { config } from '../config';
import { HttpError } from './http';

export function sttConfigured() {
  return Boolean(config.STT_API_KEY);
}

/** Распознавание речи через OpenAI-совместимый API (/audio/transcriptions). */
export async function transcribe(buffer: Buffer, filename: string, mimetype: string, language: string): Promise<string> {
  if (!config.STT_API_KEY) throw new HttpError(503, 'Распознавание речи не настроено на сервере (STT_API_KEY)', 'STT_DISABLED');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimetype || 'audio/m4a' }), filename || 'audio.m4a');
  form.append('model', config.STT_MODEL);
  form.append('language', language);
  form.append('response_format', 'json');
  form.append('temperature', '0');

  const res = await fetch(`${config.STT_BASE_URL.replace(/\/$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.STT_API_KEY}` },
    body: form,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('STT error', res.status, body.slice(0, 300));
    throw new HttpError(502, 'Не удалось распознать речь. Попробуйте ещё раз.', 'STT_FAILED');
  }
  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}
