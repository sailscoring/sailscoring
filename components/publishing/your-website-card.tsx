'use client';

import Link from 'next/link';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Publication } from './use-publication';

/**
 * Where the series' pages go on the club's own site when they are published:
 * which of the workspace's FTP servers, and each page's path there. Shown to
 * those who can see the servers (`ftp-upload`, and owners and admins, since
 * the rows carry credentials).
 */
export function YourWebsiteCard({ pub }: { pub: Publication }) {
  const { has, canFtp, ftp, hasBlocks, pages, labelOfPage } = pub;
  if (!has('ftp-upload') || !canFtp) return null;
  return (
    <section className="bg-card border rounded-lg p-5 space-y-3" data-testid="your-website">
      <h2 className="font-medium">Your website</h2>
      {ftp.servers !== undefined && ftp.servers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No FTP servers configured.{' '}
          <Link href="/workspace" className="underline">
            Add one in Workspace Settings.
          </Link>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Publishing a page also uploads it to your website, at the path given here. A page
            with no path stays off your website.
            {hasBlocks && ' Each sub-series’ page goes to the path with the sub-series’ name added (results.html → results-winter.html).'}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="ftp-server">Server</Label>
            <Select value={ftp.serverId} onValueChange={ftp.pickServer}>
              <SelectTrigger id="ftp-server" className="w-full">
                <SelectValue placeholder="Select a server…" />
              </SelectTrigger>
              <SelectContent>
                {ftp.servers?.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.ftps ? 'ftps' : 'ftp'}://{s.host}:{s.port}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {ftp.servers && (
            <div className="space-y-2">
              {pages.map((page) => {
                const label = labelOfPage(page);
                return (
                  <div key={page.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="w-full text-sm sm:w-40 sm:shrink-0">{label}</span>
                    <Input
                      value={ftp.paths[page.key] ?? ''}
                      onChange={(e) => ftp.setPath(page.key, e.target.value)}
                      onBlur={ftp.flush}
                      placeholder="Not uploaded"
                      aria-label={`${label} path`}
                      className="h-8 min-w-0 flex-1 basis-40 text-sm"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
