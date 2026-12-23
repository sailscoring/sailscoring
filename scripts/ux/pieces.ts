/**
 * The app's controls as strings of HTML, for mock-ups (`pnpm ux-mockup`).
 * They take their colours from the page they are drawn on, so a mock-up looks
 * like the app without any of it being built. Anything a round needs that
 * isn't here goes in its own `mock.ts` until a second round needs it.
 */

const BUTTON =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap h-8 px-3';
const VARIANTS = {
  outline: 'border bg-background shadow-xs',
  primary: 'bg-primary text-primary-foreground',
  disabled: 'bg-primary text-primary-foreground opacity-50',
  danger: 'bg-destructive text-white',
};

export const button = (label: string, variant: keyof typeof VARIANTS = 'outline') =>
  `<span class="${BUTTON} ${VARIANTS[variant]}">${label}</span>`;

export const link = (text: string) => `<span class="mk-link">${text}</span>`;

export const muted = (text: string) => `<p class="mk-muted">${text}</p>`;

export const checkbox = (label: string, checked = false) =>
  `<label class="mk-choice"><input type="checkbox" class="h-4 w-4" ${checked ? 'checked' : ''}>${label}</label>`;

export const radio = (label: string, checked = false) =>
  `<label class="mk-choice"><input type="radio" class="h-4 w-4" ${checked ? 'checked' : ''}>${label}</label>`;

/** Choices under one another, or side by side in columns. */
export const choices = (items: string[], columns = 1) =>
  `<div class="mk-choices" style="grid-template-columns:repeat(${columns},minmax(0,1fr))">${items.join('')}</div>`;

export const input = (value: string, placeholder = '') =>
  `<input class="mk-input" value="${value}" placeholder="${placeholder}">`;

export const field = (label: string, control: string) =>
  `<div class="mk-field"><div class="mk-label">${label}</div>${control}</div>`;

/** A card as the app's tabs are made of, its action beside its title. */
export const card = (title: string, body: string, action = '') =>
  `<section class="bg-card border rounded-lg mk-card"><div class="mk-head"><h2>${title}</h2>${action}</div>${body}</section>`;

/** A row of a list: any pieces, the first taking the space. */
export const row = (...pieces: string[]) =>
  `<div class="mk-row">${pieces.map((p) => `<div>${p}</div>`).join('')}</div>`;

/** An open menu, to sit beside the button that opened it. */
export const menu = (items: string[], danger?: string) =>
  `<span class="mk-menu">${items.map((i) => `<span>${i}</span>`).join('')}${
    danger ? `<hr><span class="text-destructive">${danger}</span>` : ''
  }</span>`;

/** For a screen's `over`: the dialog and what it dims. */
export const dialog = (title: string, body: string, buttons: string) =>
  `<div class="mk-dim"></div><div class="mk-dialog"><span class="mk-close">×</span><h2>${title}</h2>${body}<div class="mk-foot">${buttons}</div></div>`;

export const PIECES_CSS = `
.mk-link{color:var(--primary);text-decoration:underline;text-underline-offset:3px;text-decoration-color:color-mix(in oklab,var(--primary) 40%,transparent);font-size:.875rem;overflow-wrap:anywhere}
.mk-muted{color:var(--muted-foreground);font-size:.8125rem}
.mk-choice{display:flex;gap:.5rem;align-items:center;min-width:0}
.mk-choices{display:grid;gap:.5rem 1rem;font-size:.875rem}
.mk-input{width:100%;height:2.25rem;border:1px solid var(--input);border-radius:.4rem;padding:0 .7rem;font-size:.875rem;background:var(--background)}
.mk-field{margin:.9rem 0}.mk-label{font-size:.875rem;font-weight:500;margin-bottom:.35rem}
.mk-card{padding:1.25rem;min-width:0;max-width:48rem;margin-bottom:1.25rem}.mk-card h2{font-weight:500}
.mk-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:.75rem;margin-bottom:.75rem}
.mk-row{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem .75rem;min-height:2.9rem;border-bottom:1px solid var(--border);font-size:.875rem}
.mk-row>div{position:relative}.mk-row>div:first-child{flex:1;min-width:8rem;font-weight:500}
.mk-menu{position:absolute;right:0;top:2.2rem;z-index:5;width:11rem;display:block;background:var(--card);border:1px solid var(--border);border-radius:.5rem;box-shadow:0 6px 20px #0002;padding:.35rem;font-weight:400}
.mk-menu span{display:block;padding:.4rem .6rem}.mk-menu hr{margin:.25rem 0;border-color:var(--border)}
.mk-dim{position:fixed;inset:0;background:#0008;z-index:60}
.mk-dialog{position:fixed;z-index:61;left:50%;top:50%;transform:translate(-50%,-50%);width:min(32rem,calc(100% - 2rem));max-height:calc(100dvh - 2rem);overflow:auto;background:var(--background);border:1px solid var(--border);border-radius:.6rem;padding:1.5rem;box-shadow:0 10px 30px #0003;font-size:.875rem}
.mk-dialog h2{font-size:1.125rem;font-weight:600}.mk-close{position:absolute;right:1rem;top:.6rem;font-size:1.4rem;color:var(--muted-foreground)}
.mk-foot{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;align-items:center;margin-top:1.25rem}
@media(max-width:640px){.mk-input{font-size:1rem}.mk-foot{flex-direction:column-reverse;align-items:stretch}}
`;
