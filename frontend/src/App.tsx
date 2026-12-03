/** 화면 주소 (SPEC 10장) */
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { TopBar } from './components/TopBar';
import { useAuth } from './lib/auth';
import { EntryPage } from './features/entry/EntryPage';
import { DonePage } from './pages/done/DonePage';
import { HomePage } from './pages/home/HomePage';
import { MemoPage } from './pages/memo/MemoPage';
import { Placeholder } from './pages/Placeholder';
import { PostsPage } from './pages/posts/PostsPage';
import { ProfilePage } from './pages/profile/ProfilePage';
import { NewWrite } from './pages/write/NewWrite';
import { StartPage } from './pages/write/StartPage';
import { WritePage } from './pages/write/WritePage';
import { t } from './i18n';

/** 로그인 후 화면: 상단 바 + 내용. 앱 전체는 100vh로 고정하고 칸 안쪽만 스크롤한다 (SPEC 1장). */
function RequireAuth() {
  const { user, ready, entry } = useAuth();
  const location = useLocation();
  if (!ready) return null;
  if (!user || entry?.status !== 'ready') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <div style={{ height: '100vh', minHeight: 680, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <TopBar />
      <Outlet />
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<EntryPage />} />
      <Route path="/signup" element={<Navigate to="/login" replace />} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/write" element={<StartPage />} />
        <Route path="/write/new" element={<NewWrite />} />
        <Route path="/write/:id" element={<WritePage />} />
        <Route path="/posts" element={<PostsPage />} />
        <Route path="/posts/:id" element={<DonePage />} />
        <Route path="/memo" element={<MemoPage />} />
        {/* 인사이트는 시안이 아직 없다 (SPEC 8장) */}
        <Route path="/insight" element={<Placeholder title={t('인사이트')} />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
