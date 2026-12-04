"""웹팀 전달 문서의 장소(where)·음식(what) 분류 계약."""
WHERE = ('음식점', '카페', '베이커리', '편의점', '마트·창고형 매장', '백화점·팝업·푸드코트',
         '전통시장', '온라인·배달', '해외', '불명확', '기타')
WHAT = ('식사', '디저트·간식', '음료', '주류', '식재료·반찬·밀키트', '건강식품', '불명확', '기타')
SCHEMA = {
    'type': 'object', 'additionalProperties': False,
    'properties': {'where': {'type': 'string', 'enum': list(WHERE)},
                   'what': {'type': 'array', 'items': {'type': 'string', 'enum': list(WHAT)}, 'minItems': 1}},
    'required': ['where', 'what'],
}


def public_value(value):
    if not isinstance(value, dict) or value.get('where') not in WHERE:
        return None
    what = value.get('what')
    if not isinstance(what, list) or not what or any(item not in WHAT for item in what):
        return None
    what = list(dict.fromkeys(what))
    # 확인 가능한 음식 유형이 있으면 불명확을 함께 표시하지 않는다.
    if len(what) > 1:
        what = [item for item in what if item != '불명확']
    return {'where': value['where'], 'what': what}
