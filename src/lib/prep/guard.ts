import 'server-only';
import { isAuthed } from '@/lib/auth-server';

/* The second lock on /prep. src/proxy.ts is the first; this one means a matcher typo or a route
 * added outside the matcher still serves nothing private. The cookie check itself lives once, in
 * src/lib/auth.ts, reached through auth-server.ts. */
export const signedIn = isAuthed;
