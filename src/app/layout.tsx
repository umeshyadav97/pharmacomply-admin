import './globals.css';
import type { Metadata } from 'next';
import { WorkspaceProvider } from '@/components/auth-provider';
import { ToastProvider } from '@/components/toast-provider';

export const metadata: Metadata = {
  title: 'PharmaComply Admin Portal',
  description: 'Role-based local-first pharmacy management workspace',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>
          <WorkspaceProvider>{children}</WorkspaceProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
