import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: '留声 · Bili Audio', description: '把喜欢的现场，留进自己的音乐库。' };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
