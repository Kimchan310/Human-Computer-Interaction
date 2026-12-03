import json
import re
from pathlib import Path
from ..llm import schema_errors

SCHEMA = {'type': 'object', 'additionalProperties': False, 'properties': {'summary': {'type': 'string'}}, 'required': ['summary']}
DESCRIPTIONS = {
    'REVIEW': '경험과 개인적인 소감을 전달하는',
    'VIVID': '구체적인 감각과 상황 묘사로 경험을 전달하는',
    'PERSONAL': '자신의 취향과 관점으로 내용을 풀어낸',
    'NARRATIVE': '경험의 과정을 이야기로 풀어낸',
    'EMOTIONAL': '경험에서 느낀 감정과 인상을 전달하는',
    'PRACTICAL': '경험을 바탕으로 정보와 팁을 전달하는',
    'COMPARATIVE': '대상 간 비교를 통해 특징을 전달하는',
    'INFORMATIONAL': '대상의 특징과 정보를 소개하는',
}
PREFIXES = {
    'HIGH': '비교한 글에서 상대적으로 드문 내용을 담고, ',
    'MEDIUM': '비교한 글과 공통된 내용에 고유한 세부 내용을 더하고, ',
    'LOW': '비교한 글과 공통된 내용을 담고, ',
}


def fallback(differentiation, experience):
    prefix = PREFIXES[differentiation['level']] if differentiation['status'] == 'success' else ''
    return '완성된 글은 ' + prefix + DESCRIPTIONS[experience['primary_type']] + ' 글이에요.'


def acceptable(text, comparison, level=None):
    if not isinstance(text, str) or not 15 <= len(text) <= 220:
        return False
    if not text.startswith('완성된 글은 ') or not text.endswith('글이에요.') or len(re.findall(r'[.!?。？！]', text)) != 1:
        return False
    if re.search(r'\n|\d|HIGH|MEDIUM|LOW|점수|등급|순위|부족|평범|낮[다은]|우수|훌륭|최고|완벽|뛰어|아쉽|빈약|형편|좋은 글|나쁜 글|잘 쓴|못 쓴|매력|탁월|훨씬|개선|수정|보완|추천|권장|하세요|해보|해 보|어떨|유일|독창|인터넷|공감|만족|감동|유익|유용', text):
        return False
    if comparison:
        if level == 'LOW' and re.search(r'드문|드물|희소|고유|쉽게 찾|접하기 어려', text):
            return False
        if level == 'HIGH' and not re.search(r'드문|드물', text):
            return False
        if level in ('LOW', 'MEDIUM') and '공통' not in text:
            return False
        return '비교한 글' in text
    return not re.search(r'비교한 글|다른 후기|다른 글|드문|드물|희소|차별|고유|공통|흔한|흔하|쉽게 찾|접하기 어려', text)


def generate(text, title, article_type, differentiation, experience, complete_json):
    prompt = (Path(__file__).resolve().parents[2] / 'prompts' / 'analysis_summary.md').read_text()
    data = {'article_type': article_type, 'title': title, 'article': text,
            'differentiation': differentiation, 'experiential_analysis': experience}
    try:
        result = complete_json('analysis_summary', prompt, json.dumps(data, ensure_ascii=False), SCHEMA)
        if schema_errors(result, SCHEMA) or not acceptable(result['summary'], differentiation['status'] == 'success', differentiation.get('level')):
            raise ValueError('Summary policy')
        return result['summary'], 'llm'
    except Exception:
        # 추가 재생성 호출 없이 확인된 유형과 수준만으로 중립 문장을 만든다.
        return fallback(differentiation, experience), 'grounded_template'
