import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Bust stale service workers and browser CacheStorage on boot so phones always load fresh code
if (typeof window !== 'undefined') {
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((reg) => {
            reg.unregister().catch(() => undefined);
          });
        })
        .catch(() => undefined);
    }
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) => {
          keys.forEach((key) => {
            caches.delete(key).catch(() => undefined);
          });
        })
        .catch(() => undefined);
    }
  } catch {
    // ignore cache cleanup errors in restricted environments
  }
}

createRoot(document.getElementById('root')!).render(<App />);
