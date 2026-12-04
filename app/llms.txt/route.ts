import { renderLlmsTxt } from '@/lib/llms-txt';

// Built once, at build time: the content depends only on the configured
// public origin, so serving it never runs a function.
export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(renderLlmsTxt(process.env.NEXT_PUBLIC_APP_URL ?? ''), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}
