from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from . import service


class RecommendRequest(BaseModel):
    regenerate: bool = False


class TitleRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    body_key: str


def router(current_user, load, save, lock, analysis_key, settings, profile_for, complete_json):
    routes = APIRouter()
    def context(s):
        record = s.final_analysis or {}
        try: valid = record.get('key') == analysis_key(s, settings())
        except Exception: return 'unavailable', None
        status = record.get('status') if valid else 'not_analyzed'
        return status, record.get('classification') if valid and status == 'ready' else None

    @routes.get('/api/sessions/{sid}/titles')
    def get(sid: str, user=Depends(current_user)):
        s = load(user, sid); status, _ = context(s); key = service.body_key(s.article)
        return {'body_key': key, 'recommended_titles': service.cached(user['id'], sid, key).get('recommended_titles', []),
                'analysis_status': status, 'confirmed_title': s.article.title}

    @routes.post('/api/sessions/{sid}/titles')
    def generate(sid: str, req: RecommendRequest, user=Depends(current_user)):
        with lock('titles:' + sid):
            s = load(user, sid); status, classification = context(s)
            if status not in ('ready', 'unavailable'):
                raise HTTPException(409, '최종 평가가 끝난 뒤 제목을 추천할 수 있어요. 직접 입력은 가능해요.')
            if not s.article.plain_text().strip(): raise HTTPException(400, '본문을 먼저 작성해 주세요.')
            key = service.body_key(s.article)
            previous = service.cached(user['id'], sid, key)
            try:
                result = service.recommend(s.article, classification, profile_for(user['id'], ready_only=True),
                                           previous, req.regenerate, complete_json,
                                           persist=lambda value: service.save(user['id'], sid, key, value))
            except Exception:
                raise HTTPException(502, '제목을 추천하지 못했어요. 다시 시도하거나 직접 작성해 주세요.')
            with lock(sid):
                latest = load(user, sid)
                if service.body_key(latest.article) != key:
                    raise HTTPException(409, '본문이 변경됐어요. 제목을 다시 추천해 주세요.')
                service.save(user['id'], sid, key, result)
            return {'body_key': key, 'recommended_titles': result['recommended_titles']}

    @routes.put('/api/sessions/{sid}/title')
    def confirm(sid: str, req: TitleRequest, user=Depends(current_user)):
        title = req.title.strip()
        if not title or '\n' in title or '\r' in title: raise HTTPException(400, '제목을 한 줄로 입력해 주세요.')
        with lock(sid):
            s = load(user, sid)
            if service.body_key(s.article) != req.body_key:
                raise HTTPException(409, '본문이 변경됐어요. 화면을 새로 불러와 주세요.')
            # 제목 변경만으로 평가 캐시/실행 중인 평가가 무효화되지 않게 원래 분석 제목을 보존한다.
            context = s.title_analysis_context
            if not context or context.get('body') != s.article.plain_text():
                s.title_analysis_context = {'body': s.article.plain_text(), 'title': s.article.title}
            s.article.title = title
            s.article.title_locked = True
            save(user, s)
        return {'state': s.public_view()}
    return routes
