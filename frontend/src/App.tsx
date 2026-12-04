/** 화면 주소 (DESIGN.md 6장) */
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Sidebar } from './components/Sidebar';
import { useAuth } from './lib/auth';
import { EntryPage } from './features/entry/EntryPage';
import { DonePage } from './pages/done/DonePage';
import { HomePage } from './pages/home/HomePage';
import { MemoPage } from './pages/memo/MemoPage';
import { PostsPage } from './pages/posts/PostsPage';
import { ProfilePage } from './pages/profile/ProfilePage';
import { NewWrite } from './pages/write/NewWrite';
import { StartPage } from './pages/write/StartPage';
import { WritePage } from './pages/write/WritePage';
import styles from './App.module.css';

/** 로그인 후 화면: 왼쪽 사이드바 + 내용. 앱 전체는 화면 높이로 고정하고 내용 칸 안쪽만 스크롤한다. */
function RequireAuth() {
  const { user, ready, entry } = useAuth();
  const location = useLocation();
  if (!ready) return null;
  if (!user || entry?.status !== 'ready') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <div className={styles.shell}>
      <Sidebar />
      <div className={styles.content}>
        <Outlet />
      </div>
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
        {/* 분석은 홈 아래 대시보드로 옮겼다 (DESIGN.md 5-2) */}
        <Route path="/insight" element={<Navigate to="/#insight" replace />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
