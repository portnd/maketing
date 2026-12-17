'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { currentHref, currentPlace, type Menu } from '../server/brand/navigation';

/** The brand's menus (ADR 0056): down the side on a computer, along the top on a phone. */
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
    <nav aria-label="เมนูของแบรนด์" className="flex flex-wrap gap-1 lg:flex-col">
      {menus.map((menu) => {
        const current = place?.menu.id === menu.id;
        return (
          <Link
            key={menu.id}
            href={menu.href}
            aria-current={current ? 'page' : undefined}
            className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-[15px] font-medium whitespace-nowrap ${
              current ? 'bg-slate-900 text-white' : 'text-slate-800 hover:bg-slate-200/70'
            }`}
          >
            {menu.label}
            {menu.id === 'content' && waiting > 0 ? (
              <span
                className="ml-auto rounded-full bg-accent px-2 text-xs leading-5 text-white"
                aria-label={`รอเราตรวจ ${String(waiting)}`}
              >
                {waiting}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** The pages inside the open menu; nothing when there is only one. */
export function BrandPages({ menus }: { readonly menus: readonly Menu[] }): ReactNode {
  const place = currentPlace(menus, usePathname());
  if (place === undefined || place.menu.pages.length < 2) return null;
  return (
    <nav
      aria-label={`หน้าใน${place.menu.label}`}
      className="mb-7 flex gap-1 overflow-x-auto border-b border-slate-200"
    >
      {place.menu.pages.map((page) => {
        const current = place.page?.href === page.href;
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={current ? 'page' : undefined}
            className={`-mb-px flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm whitespace-nowrap ${
              current
                ? 'border-slate-900 font-semibold text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {page.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The client portal's sections, with what waits for the client counted on its own tab. */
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
    <nav
      aria-label="ส่วนของพอร์ทัล"
      className="mb-7 flex gap-1 overflow-x-auto border-b border-slate-200"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.href === here ? 'page' : undefined}
          className={`-mb-px flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-[15px] whitespace-nowrap ${
            item.href === here
              ? 'border-slate-900 font-semibold text-slate-900'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          {item.label}
          {item.href === waiting.href && waiting.count > 0 ? (
            <span className="rounded-full bg-accent px-2 text-xs leading-5 text-white">
              {waiting.count}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
