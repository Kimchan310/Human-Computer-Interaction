import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { useLang } from './i18n';
import { AuthProvider } from './lib/auth';
import './styles/global.css';

/** 언어가 바뀌면 여기서부터 다시 그려서 모든 화면 글자가 바뀐다 */
function Root() {
  useLang();
  return (
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
