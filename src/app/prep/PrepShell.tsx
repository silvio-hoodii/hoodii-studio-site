'use client';

import dynamic from 'next/dynamic';
import type { ComponentProps } from 'react';
import type PrepClientType from './PrepClient';

/* The tool renders on the phone only. Unsaved answers are kept in the browser's storage, and a
 * server render cannot see them, so rendering there first would show empty boxes and then disagree
 * with the phone. The data still comes from the server (page.tsx) behind the sign-in. */
const PrepClient = dynamic(() => import('./PrepClient'), { ssr: false, loading: () => <main className="prep-main" /> });

export default function PrepShell(props: ComponentProps<typeof PrepClientType>) {
  return <PrepClient {...props} />;
}
