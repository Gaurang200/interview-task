import { Logo } from './logo';
import { NavLinks } from './nav-links';

export function Sidebar() {
  return (
    <aside className="hidden w-64 shrink-0 flex-col gap-6 border-r border-slate-200 bg-white p-4 lg:flex">
      <div className="px-2 pt-1">
        <Logo />
      </div>
      <NavLinks />
    </aside>
  );
}
