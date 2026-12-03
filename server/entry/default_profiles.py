"""협업 데이터 연결 지점. 실제 문체 데이터는 담당 작업자가 추가한다.
[{"id": str, "name": str, "description": str,
  "profile": {"features": {"summary": str, "voice": dict, "layout": dict},
              "examples": [{"excerpt": str, "title": str}]}}]
UI 메타데이터와 글쓰기용 profile을 분리한다. 이 목록은 분석 캐시에 저장하지 않는다.
"""
from typing import Any, TypedDict


class StyleData(TypedDict):
    features: dict[str, Any]  # 기존 {summary, voice, layout} 구조
    examples: list[dict[str, str]]  # excerpt 필수, title 선택


class DefaultProfile(TypedDict):
    id: str
    name: str
    description: str
    profile: StyleData


DEFAULT_PROFILES: list[DefaultProfile] = []
