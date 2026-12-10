import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Self-heal if an older cached Service Worker intercepts Firebase reserved paths (/__)
if (typeof window !== 'undefined' && window.location.pathname.startsWith('/__/')) {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations().then(async (regs) => {
      await Promise.all(regs.map((r) => r.unregister()));
      window.location.reload();
    });
  }
} else {
  registerSW({ immediate: true });

  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
