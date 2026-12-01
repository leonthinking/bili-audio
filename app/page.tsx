import Studio from './studio';
export const dynamic = 'force-dynamic';
export default function Page() {
  return <Studio requiresPassword={!!process.env.APP_PASSWORD || !!process.env.VERCEL} />;
}
