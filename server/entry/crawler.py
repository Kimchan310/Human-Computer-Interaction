"""진입 전용 엄격한 수집 어댑터. 기존 문체 분석/크롤러는 변경하지 않는다."""
import json
import re
import time

from ..style_profile import POSTS_FOR_PROFILE, light_clean, strip_markers

INVALID = '존재하지 않는 블로그 ID입니다. 블로그 ID를 확인한 후 다시 입력해 주세요.'
INSUFFICIENT = '문체를 분석할 수 있는 블로그 글이 부족합니다. 원하는 기본 문체 프로필을 선택해 주세요.'


class EntryError(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def normalize_blog_id(value):
    value = value.strip().lower()
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{1,49}', value):
        raise EntryError('invalid', INVALID)
    return value


def identify_blog(html):
    # 명확한 네이버 오류 문구만 미존재로 판정. 차단/알 수 없는 HTML은 재시도 오류다.
    if any(x in html for x in ('접근하고자하는 블로그 아이디가 없습니다.', '존재하지 않는 블로그입니다.',
                               '존재하지 않는 블로그 입니다.')):
        raise EntryError('invalid', INVALID)
    match = re.search(r"var\s+blogId\s*=\s*['\"]([a-zA-Z0-9_-]+)['\"]", html)
    if not match or 'mainFrame' not in html:
        raise EntryError('crawl_error', '블로그 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.')
    return normalize_blog_id(match.group(1))


class ListUnavailable(EntryError):
    """목록 API가 postList 없이 resultCode 'E'를 준 경우. 공개 글이 0개인 블로그도 이렇게 응답한다."""


def parse_post_list(text):
    try:
        data = json.loads(text.replace("\\'", "'"))
        if isinstance(data, dict) and data.get('resultCode') == 'E' and 'postList' not in data:
            raise ListUnavailable('crawl_error', '게시글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')
        posts = data['postList']
        if not isinstance(posts, list) or any(not isinstance(p, dict) or not str(p.get('logNo', '')).isdigit() for p in posts):
            raise ValueError('unexpected posts')
        return list(dict.fromkeys(str(p['logNo']) for p in posts))
    except (ValueError, KeyError, TypeError):
        raise EntryError('crawl_error', '게시글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')


def parse_rss_log_nos(content):
    import xml.etree.ElementTree as ET
    try:
        root = ET.fromstring(content)
    except ET.ParseError:
        raise EntryError('crawl_error', '게시글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')
    if root.find('channel') is None:
        raise EntryError('crawl_error', '게시글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')
    numbers = []
    for item in root.iter('item'):
        link = item.findtext('link') or item.findtext('guid') or ''
        m = re.search(r'blog\.naver\.com/[\w-]+/(\d+)', link) or re.search(r'logNo=(\d+)', link)
        if m:
            numbers.append(m.group(1))
    return list(dict.fromkeys(numbers))


def fetch_public_posts(blog_id):
    import requests
    from db.crawler.collect_urls import HEADERS
    from db.crawler.crawl_posts import parse_post
    from bs4 import BeautifulSoup
    try:
        with requests.Session() as session:
            res = session.get(f'https://blog.naver.com/{blog_id}', headers=HEADERS, timeout=15)
            if res.status_code in (200, 404, 410):
                canonical_id = identify_blog(res.text)
            else:
                res.raise_for_status()
                canonical_id = identify_blog(res.text)
            res = session.get('https://blog.naver.com/PostTitleListAsync.naver',
                              params={'blogId': canonical_id, 'currentPage': 1, 'countPerPage': 30},
                              headers=HEADERS, timeout=15)
            res.raise_for_status()
            try:
                numbers = parse_post_list(res.text)
            except ListUnavailable:
                # 공개 글이 없는 블로그도 'E'를 준다. RSS로 실제 공개 글 수를 확인한다
                # (RSS가 0개면 글 부족, 있으면 그 글들을 쓰고, RSS도 실패하면 재시도 오류).
                rss = session.get(f'https://rss.blog.naver.com/{canonical_id}.xml', headers=HEADERS, timeout=15)
                rss.raise_for_status()
                numbers = parse_rss_log_nos(rss.content)
            numbers = numbers[:POSTS_FOR_PROFILE]
            posts = []
            for number in numbers:
                url = f'https://blog.naver.com/{canonical_id}/{number}'
                # 어느 한 글이라도 수집에 실패하면 '글 부족'으로 오인하지 않는다.
                res = session.get('https://blog.naver.com/PostView.naver',
                                  params={'blogId': canonical_id, 'logNo': number}, headers=HEADERS, timeout=15)
                res.raise_for_status()
                soup = BeautifulSoup(res.text, 'html.parser')
                if not soup.select_one('.se-main-container, #postViewArea, .se_component_wrap'):
                    raise EntryError('crawl_error', '게시글 본문을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.')
                log_no, data = number, parse_post(res.text, url, canonical_id, markers=True)
                body = light_clean(data['body'], data['title'])
                posts.append({'log_no': log_no, 'title': data['title'], 'body': body,
                              'url': data['url'], 'published_at': data.get('published_at')})
                time.sleep(0.3)
            return posts
    except EntryError:
        raise
    except requests.RequestException:
        raise EntryError('network_error', '네이버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.')
    except Exception:
        raise EntryError('crawl_error', '게시글을 수집하지 못했어요. 잠시 후 다시 시도해 주세요.')


def sufficient_posts(posts):
    # 운영 전 조정 가능한 보수적인 최소 기준: 텍스트 100자 이상인 글 2개, 총 500자.
    usable = [p for p in posts if len(strip_markers(p['body']).strip()) >= 100]
    if len(usable) < 2 or sum(len(strip_markers(p['body'])) for p in usable) < 500:
        raise EntryError('insufficient', INSUFFICIENT)
    return usable
