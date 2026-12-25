import Link from 'next/link';

/** The three pages of the gym. */
export default function Tabs({ on }: { on: 'today' | 'program' | 'past' }) {
  const tab = (k: typeof on, href: string, name: string) => <Link href={href} prefetch={false} aria-current={k === on ? 'page' : undefined}>{name}</Link>;
  return (
    <nav className="gym-tabs" aria-label="Gym">
      {tab('today', '/gym', 'Today')}
      {tab('program', '/gym/program', 'Program')}
      {tab('past', '/gym/log', 'Past workouts')}
    </nav>
  );
}
