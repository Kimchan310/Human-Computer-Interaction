"""기존 기능 회귀 테스트용 공개 문체 캐시. 신규 진입 테스트는 실제 API 파이프라인을 별도 검증."""
import uuid
from server import demo, storage
from server.entry import store
from server.style_profile import extract_profile


def enter(client):
    store.init_db()
    bid = 'test-' + uuid.uuid4().hex
    generation = store.claim(bid)
    features, examples = extract_profile(demo.sample_posts(), demo.fake_complete_json)
    store.complete(bid, generation, {'features': features, 'examples': examples, 'post_count': 3})
    return client.post('/api/entry/start', json={'blog_id': bid, 'request_id': str(uuid.uuid4())})
