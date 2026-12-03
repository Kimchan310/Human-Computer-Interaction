import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App } from './App';
import { useLang } from './i18n';
import { AuthProvider } from './lib/auth';
import './styles/global.css';

/** 언어가 바뀌면 여기서부터 다시 그려서 모든 화면 글자가 바뀐다 */
function Shell() {
  useLang();
  return (
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

// 데이터 라우터: 글쓰기 화면에서 [임시저장] 안 하고 나갈 때 묻는 기능(useBlocker)에 필요하다. 화면 경로는 App의 <Routes>가 정한다.
const router = createBrowserRouter([{ path: '*', element: <Shell /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
