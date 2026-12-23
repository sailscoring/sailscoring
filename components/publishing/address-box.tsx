'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { CheckIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { displayUrl } from './publish-format';

/** Copies a URL, and says so for a moment. `label` names what it is the link
 *  to, where the button is one of several. */
export function CopyLinkButton({
  url,
  label,
  primary = false,
}: {
  url: string;
  label?: string;
  primary?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button
      size="sm"
      variant={primary ? 'default' : 'outline'}
      // Wide enough for either word, so nothing beside it moves.
      className="min-w-24"
      aria-label={label ? `Copy link to ${label}` : undefined}
      onClick={() => {
        void navigator.clipboard.writeText(url);
        setCopied(true);
      }}
    >
      <span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
    </Button>
  );
}

/** A URL that breaks at its slashes, so it wraps on a phone rather than
 *  being cut short. */
export function BreakingUrl({ url }: { url: string }) {
  return displayUrl(url)
    .split('/')
    .map((part, i) => (
      <span key={i}>
        {i > 0 && (
          <>
            /<wbr />
          </>
        )}
        {part}
      </span>
    ));
}

/**
 * The URL to give out: a link with Copy link and Open page once it is live,
 * and before that the URL it will be, with `action`. Straight after a publish
 * it carries `title`, saying what went out, as a status for screen readers
 * unless `announce` is false: the caller then says it.
 */
export function AddressBox({
  url,
  live,
  title,
  announce = true,
  action,
}: {
  url: string;
  live: boolean;
  title?: string;
  announce?: boolean;
  action?: ReactNode;
}) {
  return (
    <div
      className={`rounded-md border px-3 py-2.5 ${
        title
          ? 'border-green-600/40 bg-green-50 dark:border-green-500/40 dark:bg-green-950/40'
          : 'border-transparent bg-muted'
      }`}
      data-testid="publication-address"
    >
      {title && (
        <p
          className="mb-1.5 flex items-center gap-2 font-medium"
          role={announce ? 'status' : undefined}
          data-testid="just-published"
        >
          <CheckIcon className="h-4 w-4 shrink-0 text-green-700 dark:text-green-400" aria-hidden="true" />
          {title}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {live ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 flex-[1_1_16rem] text-sm text-primary underline decoration-primary/40 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-primary"
          >
            <BreakingUrl url={url} />
          </a>
        ) : (
          <span className="min-w-0 flex-[1_1_16rem] text-sm [overflow-wrap:anywhere]">
            <BreakingUrl url={url} />
          </span>
        )}
        <div className="flex flex-wrap gap-2">
          {live ? (
            <>
              <CopyLinkButton url={url} primary={!!title} />
              <Button size="sm" variant="outline" asChild>
                <a href={url} target="_blank" rel="noreferrer">
                  Open page
                </a>
              </Button>
            </>
          ) : (
            action
          )}
        </div>
      </div>
    </div>
  );
}
