"""
사진 설명 (캡셔닝): 사진 몇 장씩 Claude에 보내 구조화된 설명(JSON)을 받는다. 사진마다 한 번만 한다.

- 모델: ANTHROPIC_API_KEY가 있으면 PHOTO_CAPTION_MODEL (기본 claude-haiku-5-5),
  없으면 VibeHub 게이트웨이의 fast 등급 (기본 deepseek-v4-flash). claude.py 참고
- 설명은 글 내용과 상관없이 객관적으로 쓴다. 글과의 관련성은 배치 단계(4단계)가 판단한다.
- 메뉴명 통일: 한 번에 BATCH장씩 보내고, 앞 묶음에서 나온 메뉴 이름과 대화에 나온 말을 다음 묶음에 알려 준다.
  같은 메뉴를 사진마다 다른 이름으로 적지 않게 하려는 것.
- 사진은 긴 변 768px로 줄여 보낸다 (사진 1장 약 600토큰).
"""

from __future__ import annotations

import base64
import io
import json
import os
from pathlib import Path
from typing import Callable, Optional

from PIL import Image

from .claude import ClaudeError as CaptionError
from .claude import call_json, enabled  # noqa: F401  (photo_service가 photo_caption.enabled로 씀)

BATCH = 8
SEND_SIZE = 768

TYPES = ["외관", "내부", "메뉴판", "음식", "음료", "사람", "영수증", "풍경", "기타"]
SHOTS = ["전체", "클로즈업", "단면", "위에서", "기타"]
QUALITY = ["좋음", "흐림", "어두움", "잘림", "기타 문제"]

SCHEMA = {
    "type": "object",
    "properties": {
        "photos": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "index": {"type": "integer"},
                "type": {"type": "string", "enum": TYPES},
                "menu": {"type": "string"},
                "shot": {"type": "string", "enum": SHOTS},
                "detail": {"type": "string"},
                "text_in_photo": {"type": "string"},
                "quality": {"type": "string", "enum": QUALITY},
                "privacy": {"type": "boolean"},
            },
            "required": ["index", "type", "menu", "shot", "detail", "text_in_photo", "quality", "privacy"],
            "additionalProperties": False,
        }},
        "menu_names": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["photos", "menu_names"],
    "additionalProperties": False,
}

SYSTEM = """맛집·여행 블로그에 올릴 사진을 하나씩 객관적으로 설명한다. 이 설명은 나중에 사진을 글 속 알맞은 자리에 넣는 데 쓴다.
사진마다 <photo index="N"> 번호가 붙어 있다. 모든 사진에 대해 하나씩 답한다.

- type: 사진 종류. 가게 바깥·간판은 외관, 실내·좌석은 내부, 메뉴판·가격표는 메뉴판, 접시에 담긴 요리는 음식, 커피·술 등은 음료.
- menu: 음식·음료 사진이면 메뉴 이름, 아니면 빈 문자열. <known_menus>에 같은 메뉴가 있으면 반드시 그 이름을 그대로 쓴다.
  메뉴판이나 대화에서 확인되지 않으면 보이는 대로 짧고 일반적인 이름(예: "크림 파스타")을 쓴다. 지어내지 않는다.
- shot: 찍은 방식.
- detail: 사진에 보이는 것을 한 문장으로 (예: "트러플 크림 파스타 위에 파르메산 치즈가 듬뿍 올라감"). 맛·느낌은 추측하지 않는다.
- text_in_photo: 사진 속 글자(간판, 메뉴판 메뉴·가격 등). 없으면 빈 문자열. 메뉴판은 "메뉴 가격" 줄을 최대 15줄까지.
- quality: 사진 자체의 문제. 문제가 없으면 좋음.
- privacy: 사람 얼굴이 또렷하게 보이거나, 영수증의 카드번호·이름, 차량 번호판 등 개인정보가 보이면 true.
- menu_names: 이 사진들과 <known_menus>에서 확인한 메뉴 이름 전체 (중복 없이)."""


def _encoded(path: Path) -> str:
    with Image.open(path) as img:
        img = img.convert("RGB")
        img.thumbnail((SEND_SIZE, SEND_SIZE), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=85)
    return base64.standard_b64encode(buf.getvalue()).decode()


def call_claude(system: str, content: list) -> dict:
    """실제 API 호출. 테스트·데모에서는 caption_photos의 call 인자로 바꿔 끼운다."""
    return call_json(os.getenv("PHOTO_CAPTION_MODEL", "claude-haiku-5-5"), system, content, SCHEMA, effort="low",
                     step="photo_caption")


def caption_photos(photos: list[dict], path_of: Callable[[dict], Path], context: str = "",
                   known_menus: Optional[list[str]] = None, call: Callable = call_claude) -> tuple[dict, list[str]]:
    """photos: [{"id", ...}] → ({photo_id: caption}, 메뉴 이름 목록). 실패한 묶음은 건너뛴다(그 사진은 설명 없음)."""
    menus = list(dict.fromkeys(known_menus or []))
    captions: dict[str, dict] = {}
    for start in range(0, len(photos), BATCH):
        batch = photos[start:start + BATCH]
        content: list = [{"type": "text", "text":
                          f"<conversation>\n{context.strip() or '(아직 없음)'}\n</conversation>\n"
                          f"<known_menus>{json.dumps(menus, ensure_ascii=False)}</known_menus>"}]
        for i, p in enumerate(batch):
            content.append({"type": "text", "text": f'<photo index="{i}">'})
            content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                                         "data": _encoded(path_of(p))}})
        try:
            out = call(SYSTEM, content)
        except (CaptionError, json.JSONDecodeError) as e:
            print(f"[photo_caption] 묶음 {start // BATCH + 1} 실패: {e}")
            continue
        for item in out.get("photos", []):
            i = item.get("index")
            if isinstance(i, int) and 0 <= i < len(batch):
                captions[batch[i]["id"]] = {k: v for k, v in item.items() if k != "index"}
        menus = list(dict.fromkeys(menus + [m.strip() for m in out.get("menu_names", []) if m.strip()]))
    return captions, menus
