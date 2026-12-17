import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * Small building blocks in the shadcn/ui style (ADR 0027 §1): plain elements with Tailwind
 * classes, written into the repository and grown as pages need them.
 */

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2 text-base font-semibold ' +
  'transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

const BUTTON_VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-strong',
  secondary: 'border border-ink/45 text-ink hover:border-ink hover:bg-raised',
  danger: 'bg-bad text-paper hover:opacity-90',
  ghost: 'text-ink hover:bg-raised',
};

export function buttonClass(variant: ButtonVariant = 'primary'): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]}`;
}

/** One word in a row of links: the open one is bright, the rest wait. */
export const rowLink = (current: boolean): string =>
  `flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap focus-visible:-outline-offset-3 ${
    current ? 'font-semibold text-ink' : 'text-muted hover:text-ink'
  }`;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
}

export function Button({ variant = 'primary', className, type, ...rest }: ButtonProps): ReactNode {
  return (
    <button
      type={type ?? 'button'}
      className={`${buttonClass(variant)} ${className ?? ''}`}
      {...rest}
    />
  );
}

export const INPUT_CLASS =
  'block min-h-11 w-full rounded-xl border border-ink/45 bg-panel px-3 py-2 text-base text-ink ' +
  'placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 ' +
  'focus:ring-accent/40 aria-[invalid=true]:border-bad';

export function Card({
  children,
  title,
}: {
  readonly children: ReactNode;
  readonly title?: string;
}): ReactNode {
  return (
    <section className="rounded-2xl border border-line bg-panel p-5">
      {title === undefined ? null : (
        <h2 className="mb-4 text-xl leading-snug font-semibold text-ink">{title}</h2>
      )}
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
}): ReactNode {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-3xl font-semibold text-ink">{title}</h1>
        {description === undefined ? null : <p className="mt-1 text-muted">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** The space around a page that has no brand menu beside it. */
export function PageFrame({ children }: { readonly children: ReactNode }): ReactNode {
  return <div className="mx-auto max-w-[1240px] px-4 py-8 sm:px-8">{children}</div>;
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Readonly<Record<Tone, string>> = {
  neutral: 'bg-panel text-ink',
  success: 'bg-ok-soft text-ok',
  warning: 'bg-warn-soft text-warn',
  danger: 'bg-bad-soft text-bad',
  info: 'bg-accent-soft text-accent',
};

export function Badge({
  tone = 'neutral',
  children,
}: {
  readonly tone?: Tone;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 text-xs leading-6 font-semibold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function EmptyState({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p className="rounded-xl border border-dashed border-ink/35 p-6 text-center text-muted">
      {children}
    </p>
  );
}

/** A labelled form control with its error, wired for screen readers. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly error: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint === undefined ? null : <p className="text-xs text-muted">{hint}</p>}
      {error === undefined ? null : (
        <p id={`${id}-error`} className="text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

type DescribedBy =
  | { readonly 'aria-invalid': false }
  | { readonly 'aria-invalid': true; readonly 'aria-describedby': string };

/** Props that link a control to its {@link Field} error. */
export function describedBy(id: string, error: string | undefined): DescribedBy {
  return error === undefined
    ? { 'aria-invalid': false }
    : { 'aria-invalid': true, 'aria-describedby': `${id}-error` };
}
