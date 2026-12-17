'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { currentHref, currentPlace, type Menu } from '../server/brand/navigation';
import { rowLink } from './components';

/** One drawing per menu, by what the menu is for; 24 × 24, drawn as lines. */
const ICONS = {
  home: 'M3 11 12 4l9 7v9h-6v-6H9v6H3z',
  content: 'M4 4h10v16H4zM17 6h3v12h-3',
  reviews: 'm12 3 2.7 5.8 6.3.8-4.6 4.3 1.2 6.300L12 17l-5.6 3.2 1.2-6.300L3 9.600l6.3-.8z',
  results: 'M4 20V11h4v9M10 20V4h4v16M16 20v-6h4v6',
  booking: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  pipeline: 'M4 20V8h7v12M11 20V4h9v16M3 20h18M14.5 8h2M14.5 12h2',
  ads: 'M4 10v4h4l8 5V5l-8 5zM19 9.500a4 4 0 0 1 0 5',
  brand: 'M4 4h12l4 4v12H4zM8 11h8M8 15h6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5',
  approve: 'M4 12.5 9.5 18 20 7',
  files: 'M12 4v10M7.5 10 12 14.5 16.5 10M4 19h16',
} as const;

type IconName = keyof typeof ICONS;

interface DockItem {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
  readonly current: boolean;
  readonly waiting?: { readonly count: number; readonly label: string };
}

/**
 * The menu as a dock at the foot of the window (ADR 0057). On a phone only the open menu keeps
 * its word; every link keeps its name for screen readers.
 */
function Dock({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly DockItem[];
}): ReactNode {
  return (
    <nav
      aria-label={label}
      className="dock fixed bottom-4 left-1/2 z-20 flex w-max max-w-[calc(100vw-20px)] -translate-x-1/2 gap-0.5 overflow-x-auto rounded-[22px] border border-line bg-film p-1.5 shadow-[0_16px_50px_#0009] [scrollbar-width:none] max-sm:bottom-2.5 max-sm:w-[calc(100vw-20px)] max-sm:justify-between"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.current ? 'page' : undefined}
          className={`relative flex min-h-11 min-w-9 shrink-0 items-center justify-center gap-x-1.5 gap-y-0.5 rounded-2xl px-1.5 py-2 text-xs max-sm:grow whitespace-nowrap focus-visible:-outline-offset-3 sm:flex-col sm:px-3.5 ${
            item.current ? 'bg-ink font-semibold text-paper' : 'text-muted hover:text-ink'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-[22px] shrink-0 fill-none stroke-current stroke-[1.6] [stroke-linecap:round] [stroke-linejoin:round]"
          >
            <path d={ICONS[item.icon]} />
          </svg>
          <span className={item.current ? '' : 'max-sm:sr-only'}>{item.label}</span>
          {item.waiting === undefined || item.waiting.count === 0 ? null : (
            <span
              className={`min-w-[19px] rounded-full bg-warn px-1 text-center text-xs leading-[19px] font-semibold text-on-accent sm:absolute sm:top-0.5 sm:left-1/2 sm:ml-2.5 ${
                // On a phone the open menu has its name beside the drawing: the count follows it.
                item.current ? '' : 'max-sm:absolute max-sm:top-0.5 max-sm:right-0.5'
              }`}
              aria-label={`${item.waiting.label} ${String(item.waiting.count)}`}
            >
              {item.waiting.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** A brand at the head of its pages: its name, and a quiet link beside it. */
export function BrandMark({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-4">
      <h1 className="text-lg font-semibold break-words">{name}</h1>
      <div className="text-sm text-muted max-sm:hidden">{children}</div>
    </div>
  );
}

const isIcon = (id: string): id is IconName => Object.hasOwn(ICONS, id);

/** The brand's menus (ADR 0056), on every page of the brand. */
export function BrandMenu({
  menus,
  waiting,
}: {
  readonly menus: readonly Menu[];
  /** Pieces waiting for the team, counted on the content menu. */
  readonly waiting: number;
}): ReactNode {
  const place = currentPlace(menus, usePathname());
  return (
    <Dock
      label="เมนูของแบรนด์"
      items={menus.map((menu) => ({
        href: menu.href,
        label: menu.label,
        icon: isIcon(menu.id) ? menu.id : 'brand',
        current: place?.menu.id === menu.id,
        ...(menu.id === 'content' && { waiting: { count: waiting, label: 'รอเราตรวจ' } }),
      }))}
    />
  );
}

/**
 * The pages inside the open menu; nothing when there is only one, or when the menu's own pages
 * carry their links (content: one row of steps, ADR 0057).
 */
export function BrandPages({ menus }: { readonly menus: readonly Menu[] }): ReactNode {
  const place = currentPlace(menus, usePathname());
  if (place === undefined || place.menu.pages.length < 2 || place.menu.id === 'content')
    return null;
  return (
    <nav
      aria-label={`หน้าใน${place.menu.label}`}
      className="mb-5 flex gap-[22px] overflow-x-auto [scrollbar-width:none]"
    >
      {place.menu.pages.map((page) => {
        const current = place.page?.href === page.href;
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={current ? 'page' : undefined}
            className={rowLink(current)}
          >
            {page.label}
          </Link>
        );
      })}
    </nav>
  );
}

const PORTAL_ICONS: Readonly<Record<string, IconName>> = {
  '/approvals': 'approve',
  '/approved': 'files',
  '/bookings': 'booking',
  '/reports': 'results',
};

/** The client portal's sections, with what waits for the client counted on its own one. */
export function PortalTabs({
  items,
  home,
  waiting,
}: {
  readonly items: readonly { readonly href: string; readonly label: string }[];
  readonly home: string;
  readonly waiting: { readonly href: string; readonly count: number };
}): ReactNode {
  const here = currentHref(
    items.map((item) => item.href),
    home,
    usePathname(),
  );
  return (
    <Dock
      label="ส่วนของพอร์ทัล"
      items={items.map((item) => ({
        ...item,
        icon: PORTAL_ICONS[item.href.slice(home.length)] ?? 'home',
        current: item.href === here,
        ...(item.href === waiting.href && {
          waiting: { count: waiting.count, label: 'รออนุมัติ' },
        }),
      }))}
    />
  );
}
