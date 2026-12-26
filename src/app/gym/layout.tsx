import type { Metadata, Viewport } from 'next';
import { Barlow, Barlow_Semi_Condensed } from 'next/font/google';
import '../training.css';
import SiteHeader from '@/components/SiteHeader';
import { DARK, LIGHT } from '@/lib/tokens.generated';

/* The gym's own type since 2026-12-26: Barlow is drawn from road signs, made to be read at a glance from a distance, and its narrow
 * cut keeps "142.5" big on a phone. */
const text = Barlow({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-barlow', display: 'swap' });
const figures = Barlow_Semi_Condensed({ subsets: ['latin'], weight: ['700'], variable: '--font-figures', display: 'swap' });

/* The strip of the browser above the page takes the gym's own ground. */
export const viewport: Viewport = {
  /* The phone's keyboard shrinks the page instead of lying over it: the search showed its answers under the keys. */
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: LIGHT['--gym-ground'] },
    { media: '(prefers-color-scheme: dark)', color: DARK['--gym-ground'] },
  ],
};

export const metadata: Metadata = {
  /* THE OBJECT FORM, NOT A PLAIN STRING, and the difference is only visible on the CHILD routes.
   * A bare `title: 'Gym'` here satisfies the root template for this page and TERMINATES it for
   * everything under this segment, so /gym/log rendered with no site name on it while every
   * other page on the site reads "X . Silvio Neyra". Same fix, and same reason, as the comment in
   * src/app/kitchen/layout.tsx. */
  title: { default: 'Gym', template: '%s · Silvio Neyra' },
  description: 'My lifting log, filled in between sets.',
  robots: { index: false, follow: false },
};


export default function GymLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`training ${text.variable} ${figures.variable}`}>
      {children}
      {/* Last, not first: the top of the phone is for the workout. */}
      <SiteHeader />
    </div>
  );
}
